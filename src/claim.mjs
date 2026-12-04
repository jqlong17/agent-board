/**
 * OS-level atomic task claiming (`O_CREAT | O_EXCL`) to eliminate TOCTOU duplicate claims
 * when multiple AI agents poll BOARD.md concurrently.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseBoard } from './board.mjs';
import { appendEvent } from './events.mjs';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function acquireLock(lockPath, { timeoutMs = 5000, staleMs = 30000 } = {}) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;

  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now() }) + '\n');
      fs.closeSync(fd);
      return () => {
        try {
          fs.unlinkSync(lockPath);
        } catch {}
      };
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > staleMs) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`claim lock timeout after ${timeoutMs}ms: ${lockPath}`);
      }
      await sleep(25 + Math.floor(Math.random() * 50));
    }
  }
}

function getCheckedOutBranches(cwd) {
  try {
    const out = execFileSync('git', ['worktree', 'list'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const set = new Set();
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/\[([^\]]+)\]\s*$/);
      if (m) set.add(m[1]);
    }
    return set;
  } catch {
    return new Set();
  }
}

/** `depends:FIX-09` or `depends:FIX-09,FIX-11` inside the note cell. */
export function parseDepends(note) {
  const matched = String(note ?? '').match(
    /depends:\s*([A-Za-z][A-Za-z0-9-]*(?:\s*,\s*[A-Za-z][A-Za-z0-9-]*)*)/i
  );
  if (!matched) return [];
  return matched[1].split(',').map((id) => id.trim()).filter(Boolean);
}

/** Prerequisite ids that are missing or not yet DONE. */
export function unmetDependencies(row, rows) {
  const byId = new Map(rows.map((item) => [item.id, item]));
  return parseDepends(row.note).filter((id) => byId.get(id)?.status !== 'DONE');
}

function updateBoardRowToClaimed(markdown, taskId, agentCell) {
  const lines = markdown.split(/\r?\n/);
  let updated = false;
  const next = lines.map((line) => {
    if (updated || !line.trim().startsWith('|')) return line;
    const rawCells = line.split('|');
    if (rawCells.length < 10) return line;
    const idClean = rawCells[1].trim().replace(/^`+|`+$/g, '');
    const statusClean = rawCells[2].trim().replace(/^`+|`+$/g, '');
    if (idClean !== taskId || statusClean !== 'READY') return line;
    rawCells[2] = ' `CLAIMED` ';
    rawCells[6] = ` ${agentCell} `;
    updated = true;
    return rawCells.join('|');
  });
  return { updated, markdown: next.join('\n') };
}

/**
 * Atomically claim the next available READY task (or a specific taskId).
 */
export async function claimNextTask({
  cwd,
  boardPath = 'spec/tasks/BOARD.md',
  agent,
  session = null,
  taskId = null,
  eventsPath = '.agent-board/events.jsonl',
  lockDir = '.agent-board'
}) {
  const absBoard = path.resolve(cwd, boardPath);
  if (!fs.existsSync(absBoard)) {
    throw new Error(`board not found: ${absBoard}`);
  }
  const absLockDir = path.resolve(cwd, lockDir);
  const absEvents = path.resolve(cwd, eventsPath);
  const release = await acquireLock(path.join(absLockDir, 'claim.lock'));

  try {
    const md = fs.readFileSync(absBoard, 'utf8');
    const parsed = parseBoard(md);
    const activeBranches = getCheckedOutBranches(cwd);
    const leasesDir = path.join(absLockDir, 'locks');
    fs.mkdirSync(leasesDir, { recursive: true });

    if (taskId) {
      const targetRow = parsed.rows.find((r) => r.id === taskId);
      const leaseFile = path.join(leasesDir, `${taskId}.lock`);
      let ownedBy = null;
      if (fs.existsSync(leaseFile)) {
        try { ownedBy = JSON.parse(fs.readFileSync(leaseFile, 'utf8')); } catch {}
      }
      if ((targetRow && targetRow.status !== 'READY') || ownedBy) {
        return {
          ok: false,
          reason: 'TASK_NOT_AVAILABLE',
          taskId,
          ownedBy: ownedBy ?? { agent: targetRow?.agent ?? 'unknown' }
        };
      }
    }

    const candidates = parsed.rows.filter((r) => {
      if (r.status !== 'READY') return false;
      if (taskId && r.id !== taskId) return false;
      if (r.branch && activeBranches.has(r.branch)) return false;
      const leaseFile = path.join(leasesDir, `${r.id}.lock`);
      if (fs.existsSync(leaseFile)) return false;
      return true;
    });

    const claimable = candidates.filter((row) => unmetDependencies(row, parsed.rows).length === 0);
    if (claimable.length === 0) {
      const waiting = candidates.find((row) => unmetDependencies(row, parsed.rows).length > 0);
      if (waiting) {
        return {
          ok: false,
          reason: 'WAITING_ON',
          taskId: waiting.id,
          waitingOn: unmetDependencies(waiting, parsed.rows)
        };
      }
      return { ok: false, reason: taskId ? 'TASK_NOT_AVAILABLE' : 'NO_READY_TASKS' };
    }

    const picked = claimable[0];
    const agentLabel = session ? `${agent} (${session})` : agent;
    const { updated, markdown } = updateBoardRowToClaimed(md, picked.id, agentLabel);
    if (!updated) {
      return { ok: false, reason: 'BOARD_UPDATE_FAILED' };
    }

    const tmpBoard = `${absBoard}.tmp.${process.pid}`;
    fs.writeFileSync(tmpBoard, markdown, 'utf8');
    fs.renameSync(tmpBoard, absBoard);

    const leaseFile = path.join(leasesDir, `${picked.id}.lock`);
    fs.writeFileSync(
      leaseFile,
      JSON.stringify({ taskId: picked.id, agent, session, pid: process.pid, claimedAt: Date.now() }) + '\n',
      'utf8'
    );
    appendEvent(absEvents, { taskId: picked.id, event: 'claimed', agent: agentLabel });

    return {
      ok: true,
      task: {
        id: picked.id,
        branch: picked.branch,
        card: picked.card,
        allowedFiles: picked.allowedFiles,
        note: picked.note,
        agent: agentLabel,
        session
      }
    };
  } finally {
    release();
  }
}

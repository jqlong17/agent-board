/**
 * Dependency-aware ready queue + wave planning for agent-board.
 *
 * Prior art (coordination primitive, not agent runtime):
 * - BudEcosystem/taskgraph — SQLite DAG, ready = deps done, atomic claim
 * - rcmendes/orbit — Markdown board, ready is derived, blockers evaluated on read
 * - iamnbutler/spool — prerequisites gate ready; completion never auto-completes dependents
 * - keyangtian/mcp-task-board — blockedBy unreachable until done
 * - obra/superpowers — prefer sequential when files/interfaces collide (preflight scan)
 *
 * agent-board keeps Markdown BOARD.md as source of truth; this module only derives
 * claimable / blocked / waves — never invents a second task store.
 *
 * Live leases (`.agent-board/locks/<TASK>.lock`) are a parallel signal: if BOARD was
 * rewritten back to READY but a lease remains, UI/KPI still treat the task as running.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathsOverlap } from './conflict.mjs';

/**
 * Walk parents of `fromDir` for a `.agent-board` directory; return its `locks` path.
 * @param {string} fromDir
 */
export function resolveLocksDir(fromDir) {
  let dir = path.resolve(fromDir);
  for (let i = 0; i < 10; i++) {
    const marker = path.join(dir, '.agent-board');
    if (fs.existsSync(marker)) return path.join(marker, 'locks');
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.join(path.resolve(fromDir), '.agent-board', 'locks');
}

/**
 * @param {string} lockDir absolute or cwd-relative path to `.agent-board/locks`
 * @returns {Map<string, { taskId: string, agent?: string, session?: string, pid?: number, claimedAt?: number }>}
 */
export function loadLeases(lockDir) {
  /** @type {Map<string, { taskId: string, agent?: string, session?: string, pid?: number, claimedAt?: number }>} */
  const map = new Map();
  if (!lockDir || !fs.existsSync(lockDir)) return map;
  let names = [];
  try {
    names = fs.readdirSync(lockDir);
  } catch {
    return map;
  }
  for (const name of names) {
    if (!name.endsWith('.lock')) continue;
    const id = name.slice(0, -'.lock'.length);
    try {
      const raw = fs.readFileSync(path.join(lockDir, name), 'utf8');
      const data = JSON.parse(raw);
      map.set(id, {
        taskId: data.taskId ?? id,
        agent: data.agent,
        session: data.session,
        pid: data.pid,
        claimedAt: typeof data.claimedAt === 'number' ? data.claimedAt : undefined
      });
    } catch {
      map.set(id, { taskId: id });
    }
  }
  return map;
}

/**
 * Overlay lease ownership onto board rows for display / ready classification.
 * Does not mutate BOARD.md — derived view only.
 * @param {{ id: string, status: string, agent?: string, note?: string, allowedFiles?: string[] }[]} rows
 * @param {Map<string, { agent?: string, session?: string, claimedAt?: number }>} leases
 */
export function withLeaseOverlay(rows, leases) {
  if (!leases?.size) {
    return rows.map((r) => ({ ...r, boardStatus: r.status, lease: null }));
  }
  return rows.map((row) => {
    const lease = leases.get(row.id) ?? null;
    if (!lease) return { ...row, boardStatus: row.status, lease: null };
    // Active lease wins over a stale READY cell (common after BOARD rewrite / merge).
    if (row.status === 'READY' || row.status === 'CLAIMED') {
      const agentLabel =
        lease.session ? `${lease.agent ?? 'agent'} (${lease.session})` : (lease.agent ?? row.agent);
      return {
        ...row,
        boardStatus: row.status,
        status: 'CLAIMED',
        agent: agentLabel || row.agent,
        lease
      };
    }
    return { ...row, boardStatus: row.status, lease };
  });
}

/**
 * Parse `depends:A,B` / `depends:A+B` / `depends:A|B` from a BOARD note cell.
 * Separators: comma, plus, pipe, Chinese comma. Stops at CJK prose after tokens.
 * @param {string} note
 * @returns {string[]}
 */
export function parseDepends(note) {
  const matched = String(note ?? '').match(
    /depends:\s*([A-Za-z0-9][A-Za-z0-9_+|,，\s-]*)/i
  );
  if (!matched) return [];
  const raw = matched[1]
    // Truncate when Chinese prose begins (e.g. "depends:FIX-09 文件树")
    .replace(/[\u4e00-\u9fff].*$/u, '')
    .trim();
  if (!raw) return [];
  return raw
    .split(/[,+|，\s]+/)
    .map((id) => id.trim())
    // Task ids: FIX-09 / POCKET-10C / short 10A — must contain a digit or hyphen
    // so English prose tokens like "SC" / "list" are dropped.
    .filter((id) => /^[A-Za-z0-9][A-Za-z0-9-]*$/.test(id) && /[0-9-]/.test(id));
}

/**
 * Resolve a depends token to a BOARD task id.
 * Accepts exact id, or unique suffix (`10D` → `POCKET-10D` when unambiguous).
 * @param {string} token
 * @param {{ id: string }[]} rows
 */
export function resolveDepId(token, rows) {
  const t = String(token ?? '').trim();
  if (!t) return t;
  if (rows.some((r) => r.id === t)) return t;
  const suffix = rows.filter(
    (r) => r.id.endsWith(`-${t}`) || r.id.endsWith(t)
  );
  if (suffix.length === 1) return suffix[0].id;
  return t;
}

/**
 * Prerequisite ids that are missing from the board or not yet DONE.
 * @param {{ note?: string, id?: string }} row
 * @param {{ id: string, status: string }[]} rows
 */
export function unmetDependencies(row, rows) {
  const byId = new Map(rows.map((item) => [item.id, item]));
  return parseDepends(row.note)
    .map((tok) => resolveDepId(tok, rows))
    .filter((id) => byId.get(id)?.status !== 'DONE');
}

/**
 * Active rows that share Allowed Files with `row` (default: CLAIMED only).
 * Soft parallel READY peers are not treated as blockers here — Architect must
 * keep READY Allowed Files disjoint; claim skips CLAIMED overlaps at runtime.
 * @param {{ id: string, allowedFiles?: string[] }} row
 * @param {{ id: string, status: string, allowedFiles?: string[] }[]} rows
 * @param {string[]} [activeStatuses]
 */
export function fileOverlapBlockers(
  row,
  rows,
  activeStatuses = ['CLAIMED']
) {
  const active = new Set(activeStatuses);
  const mine = row.allowedFiles ?? [];
  if (!mine.length) return [];
  /** @type {string[]} */
  const blockers = [];
  for (const other of rows) {
    if (other.id === row.id) continue;
    if (!active.has(other.status)) continue;
    const theirs = other.allowedFiles ?? [];
    if (!theirs.length) continue;
    let hit = false;
    for (const a of mine) {
      for (const b of theirs) {
        if (pathsOverlap(a, b)) {
          hit = true;
          break;
        }
      }
      if (hit) break;
    }
    if (hit) blockers.push(other.id);
  }
  return blockers;
}

/**
 * Classify READY rows into claimable vs blocked (deps and/or file overlap).
 * Rows already overlaid as CLAIMED via lease are not claimable.
 * @param {{ id: string, status: string, note?: string, allowedFiles?: string[], lease?: object|null }[]} rows
 */
export function classifyReady(rows) {
  /** @type {{ id: string, waitingOn: string[], fileBlockers: string[] }[]} */
  const blocked = [];
  /** @type {string[]} */
  const claimable = [];
  for (const row of rows) {
    if (row.status !== 'READY') continue;
    if (row.lease) continue;
    const waitingOn = unmetDependencies(row, rows);
    const fileBlockers = fileOverlapBlockers(row, rows);
    if (waitingOn.length || fileBlockers.length) {
      blocked.push({ id: row.id, waitingOn, fileBlockers });
    } else {
      claimable.push(row.id);
    }
  }
  return { claimable, blocked };
}

/**
 * Topological waves over non-DONE tasks using depends edges only.
 * Wave 0 = no unmet deps among the open set (treating DONE as satisfied).
 * Cycles / unknown deps land in `stuck`.
 * @param {{ id: string, status: string, note?: string }[]} rows
 */
export function computeWaves(rows) {
  const open = rows.filter((r) => r.status !== 'DONE');
  const openIds = new Set(open.map((r) => r.id));
  const byId = new Map(rows.map((r) => [r.id, r]));

  /** @type {Map<string, string[]>} */
  const deps = new Map();
  for (const row of open) {
    const resolved = parseDepends(row.note)
      .map((tok) => resolveDepId(tok, rows))
      .filter((id) => openIds.has(id) || byId.get(id)?.status !== 'DONE');
    // Only edges to still-open tasks block waves; DONE deps are ignored.
    deps.set(
      row.id,
      resolved.filter((id) => openIds.has(id))
    );
  }

  /** @type {string[][]} */
  const waves = [];
  const placed = new Set();
  let guard = open.length + 2;
  while (placed.size < open.length && guard-- > 0) {
    const wave = open
      .map((r) => r.id)
      .filter((id) => {
        if (placed.has(id)) return false;
        const need = deps.get(id) ?? [];
        return need.every((d) => placed.has(d) || !openIds.has(d));
      });
    if (!wave.length) break;
    waves.push(wave);
    for (const id of wave) placed.add(id);
  }

  const stuck = open.map((r) => r.id).filter((id) => !placed.has(id));
  return { waves, stuck };
}

/**
 * Compact text for `agent-board ready` / check.
 * @param {{ rows: object[] }} parsed  (rows may already include lease overlay)
 */
export function formatReadySummary(parsed) {
  const rows = parsed.rows;
  const leased = rows.filter((r) => r.lease && r.status === 'CLAIMED').map((r) => r.id);
  const { claimable, blocked } = classifyReady(rows);
  const { waves, stuck } = computeWaves(rows);
  const lines = [
    `RUNNING ${leased.length ? leased.join(',') : '—'}`,
    `CLAIMABLE ${claimable.length ? claimable.join(',') : '—'}`,
    `BLOCKED ${blocked.length ? blocked.map((b) => {
      const bits = [];
      if (b.waitingOn.length) bits.push(`deps=${b.waitingOn.join('+')}`);
      if (b.fileBlockers.length) bits.push(`files=${b.fileBlockers.join('+')}`);
      return `${b.id}(${bits.join(';')})`;
    }).join(' ') : '—'}`
  ];
  for (let i = 0; i < waves.length; i++) {
    lines.push(`WAVE${i} ${waves[i].join(',')}`);
  }
  if (stuck.length) lines.push(`STUCK ${stuck.join(',')}`);
  return lines.join('\n');
}

/**
 * Enriches BOARD.md rows with card short titles, objectives, git/fs timestamps,
 * duration calculations, and today's KPI counts for the live dashboard.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseBoard } from './board.mjs';
import {
  loadLeases,
  unmetDependencies,
  withLeaseOverlay
} from './schedule.mjs';
import { loadTaskTimestamps } from './events.mjs';

const gitTsCache = new Map();

function localDateKey(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getGitCommitMs(repoRoot, sha) {
  if (!sha || !/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  if (gitTsCache.has(sha)) return gitTsCache.get(sha);
  try {
    const out = execFileSync('git', ['show', '-s', '--format=%at', sha], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    const sec = Number.parseInt(out, 10);
    const ms = Number.isFinite(sec) ? sec * 1000 : null;
    gitTsCache.set(sha, ms);
    return ms;
  } catch {
    gitTsCache.set(sha, null);
    return null;
  }
}

function getFileAddedMs(repoRoot, relPath) {
  const cacheKey = `add:${relPath}`;
  if (gitTsCache.has(cacheKey)) return gitTsCache.get(cacheKey);
  try {
    const out = execFileSync(
      'git',
      ['log', '--diff-filter=A', '--format=%at', '-n', '1', '--', relPath],
      { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    const sec = Number.parseInt(out, 10);
    const ms = Number.isFinite(sec) ? sec * 1000 : null;
    gitTsCache.set(cacheKey, ms);
    return ms;
  } catch {
    gitTsCache.set(cacheKey, null);
    return null;
  }
}

function parseCardLink(cardCell) {
  const m = String(cardCell ?? '').match(/\(([^)]+\.md)\)/);
  return m ? m[1] : null;
}

function readCardMeta(boardDir, cardFile) {
  if (!cardFile) return { shortName: '', objective: '', cardDate: null, cardMtimeMs: null };
  const full = path.resolve(boardDir, cardFile);
  if (!fs.existsSync(full)) {
    return { shortName: '', objective: '', cardDate: null, cardMtimeMs: null };
  }
  const text = fs.readFileSync(full, 'utf8');
  const stat = fs.statSync(full);
  const dateMatch = path.basename(cardFile).match(/^(\d{4}-\d{2}-\d{2})-/);
  const cardDate = dateMatch ? dateMatch[1] : null;

  let shortName = '';
  const h1 = text.match(/^#\s+(.+)$/m);
  if (h1) {
    shortName = h1[1]
      .replace(/^Worker\s+Task\s*:\s*/i, '')
      .replace(/^[A-Z0-9-]+\s*[·:\-–—]\s*/, '')
      .trim();
  }

  let objective = '';
  const objSection = text.match(/##\s*(?:\d+\.\s*)?(?:任务目标|目标与契约|目标|问题背景|问题与根因|Objective)[^\n]*\n([\s\S]*?)(\n##\s|$)/i);
  if (objSection) {
    const cleanLines = objSection[1]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 3 && !l.startsWith('```') && !l.startsWith('|'));
    const firstLine = cleanLines.find((l) => /^[-*\d.]/.test(l)) ?? cleanLines[0];
    if (firstLine) {
      objective = firstLine
        .replace(/^[-*]\s+/, '')
        .replace(/^\d+\.\s+/, '')
        .replace(/\*\*/g, '')
        .replace(/`/g, '')
        .trim();
    }
  }
  return { shortName, objective, cardDate, cardMtimeMs: stat.mtimeMs };
}

function parseShas(shaCell) {
  const matches = String(shaCell ?? '').match(/[0-9a-f]{7,40}/gi) ?? [];
  return { workerSha: matches[0] ?? null, mergeSha: matches[1] ?? matches[0] ?? null };
}

function parseAgentAndWorktree(agentCell) {
  const raw = String(agentCell ?? '').trim();
  if (!raw || raw === '—' || raw === '-') return { agent: '待认领', worktree: null };
  const parts = raw.split('·').map((s) => s.trim());
  const wt = parts[1]?.replace(/^`+|`+$/g, '') ?? null;
  return { agent: parts[0] || '待认领', worktree: wt };
}

function getWorktreeStartMs(repoRoot, wtRel) {
  if (!wtRel) return null;
  const full = path.resolve(repoRoot, wtRel);
  try {
    const stat = fs.statSync(full);
    return stat.birthtimeMs || stat.mtimeMs || null;
  } catch {
    return null;
  }
}

export function buildDashboardSnapshot({
  repoRoot,
  boardPath,
  nowMs = Date.now(),
  eventsPath = '.agent-board/events.jsonl'
}) {
  const absBoard = path.resolve(repoRoot, boardPath);
  const boardDir = path.dirname(absBoard);
  const md = fs.existsSync(absBoard) ? fs.readFileSync(absBoard, 'utf8') : '';
  const parsed = parseBoard(md);
  const leases = loadLeases(path.resolve(repoRoot, '.agent-board/locks'));
  const overlayRows = withLeaseOverlay(parsed.rows, leases);
  const todayKey = localDateKey(nowMs);
  const eventTs = loadTaskTimestamps(path.resolve(repoRoot, eventsPath));

  const tasks = overlayRows.map((row, index) => {
    const cardFile = parseCardLink(row.card);
    const meta = readCardMeta(boardDir, cardFile);
    const { workerSha, mergeSha } = parseShas(row.sha);
    const parsedAgent = parseAgentAndWorktree(row.agent);
    const agent = row.lease
      ? (row.agent || parsedAgent.agent)
      : parsedAgent.agent;
    const worktree = parsedAgent.worktree;
    const precise = eventTs.get(row.id);

    const cardRel = cardFile ? path.relative(repoRoot, path.resolve(boardDir, cardFile)) : null;
    const dispatchedMs = cardRel ? getFileAddedMs(repoRoot, cardRel) ?? meta.cardMtimeMs : null;
    const wtStartMs = getWorktreeStartMs(repoRoot, worktree);
    let completedMs =
      row.status === 'DONE' || row.status === 'IN_REVIEW'
        ? getGitCommitMs(repoRoot, workerSha) ?? getGitCommitMs(repoRoot, mergeSha)
        : null;
    if (precise?.completedAt != null) completedMs = precise.completedAt;

    let claimedAt = null;
    if (precise?.claimedAt != null) {
      claimedAt = precise.claimedAt;
    } else if (row.lease?.claimedAt != null) {
      claimedAt = row.lease.claimedAt;
    } else if (row.status === 'CLAIMED') {
      claimedAt = wtStartMs ?? dispatchedMs;
    } else if (row.status === 'IN_REVIEW' || row.status === 'DONE') {
      claimedAt = dispatchedMs;
      if (completedMs && claimedAt && claimedAt > completedMs) {
        claimedAt = completedMs;
      }
    }

    let durationMs = null;
    if (claimedAt && completedMs) {
      durationMs = Math.max(0, completedMs - claimedAt);
    } else if (row.status === 'CLAIMED' && claimedAt) {
      durationMs = Math.max(0, nowMs - claimedAt);
    }

    const shortName = meta.shortName || row.id;
    const objective = meta.objective || row.note || '—';
    // Waiting only for true READY (no active lease overlay).
    const waitingOn =
      row.status === 'READY' && !row.lease ? unmetDependencies(row, overlayRows) : [];

    return {
      order: index,
      id: row.id,
      shortName,
      objective,
      note: row.note,
      hasCard: Boolean(cardFile && meta.cardMtimeMs),
      agent,
      status: row.status,
      boardStatus: row.boardStatus ?? row.status,
      lease: Boolean(row.lease),
      waitingOn,
      branch: row.branch,
      allowedFiles: row.allowedFiles,
      claimedAt,
      completedAt: completedMs,
      durationMs,
      isToday:
        (completedMs && localDateKey(completedMs) === todayKey) ||
        (claimedAt && localDateKey(claimedAt) === todayKey) ||
        meta.cardDate === todayKey
    };
  });

  const runningToday = tasks.filter((t) => t.status === 'CLAIMED').length;
  const inReviewCount = tasks.filter((t) => t.status === 'IN_REVIEW').length;
  const readyCount = tasks.filter((t) => t.status === 'READY' && t.waitingOn.length === 0).length;
  const waitingCount = tasks.filter((t) => t.status === 'READY' && t.waitingOn.length > 0).length;
  const doneToday = tasks.filter((t) => t.status === 'DONE' && t.isToday).length;

  const statusRank = { CLAIMED: 0, IN_REVIEW: 1, READY: 2, DONE: 3 };
  tasks.sort((a, b) => {
    const r = (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9);
    if (r !== 0) return r;
    return b.order - a.order;
  });

  return {
    updatedAt: nowMs,
    today: todayKey,
    summary: {
      runningToday,
      inReviewCount,
      readyCount,
      waitingCount,
      doneToday,
      total: tasks.length
    },
    tasks
  };
}

export function readTaskDetail({ repoRoot, boardPath = 'spec/tasks/BOARD.md', taskId }) {
  const snap = buildDashboardSnapshot({ repoRoot, boardPath });
  const task = snap.tasks.find((t) => t.id === taskId);
  if (!task) return null;

  const absBoard = path.resolve(repoRoot, boardPath);
  const boardDir = path.dirname(absBoard);
  const parsed = parseBoard(fs.existsSync(absBoard) ? fs.readFileSync(absBoard, 'utf8') : '');
  const row = parsed.rows.find((r) => r.id === taskId);
  const cardFile = parseCardLink(row?.card);
  let markdown = '';
  let cardRelPath = null;
  if (cardFile) {
    const full = path.resolve(boardDir, cardFile);
    if (full.startsWith(boardDir + path.sep) && fs.existsSync(full)) {
      markdown = fs.readFileSync(full, 'utf8');
      cardRelPath = path.relative(repoRoot, full);
    }
  }
  return { task, cardRelPath, markdown };
}

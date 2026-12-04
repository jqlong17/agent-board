/**
 * Precise agent lifecycle events as JSONL (dispatched/claimed/submitted/merged).
 */
import fs from 'node:fs';
import path from 'node:path';

const EVENTS = new Set(['dispatched', 'claimed', 'submitted', 'merged']);

/**
 * @param {string} eventsPath
 * @param {{ taskId: string, event: string, agent?: string, ts?: number }} entry
 */
export function appendEvent(eventsPath, { taskId, event, agent, ts = Date.now() }) {
  if (!taskId || !EVENTS.has(event)) {
    throw new Error(`invalid event payload taskId=${taskId} event=${event}`);
  }
  const row = JSON.stringify({
    taskId: String(taskId),
    event,
    agent: agent == null ? undefined : String(agent),
    ts: Number(ts)
  });
  fs.mkdirSync(path.dirname(eventsPath), { recursive: true });
  fs.appendFileSync(eventsPath, `${row}\n`, 'utf8');
}

/**
 * @param {string} eventsPath
 * @returns {Map<string, { claimedAt?: number, completedAt?: number, agent?: string }>}
 */
export function loadTaskTimestamps(eventsPath) {
  /** @type {Map<string, { claimedAt?: number, completedAt?: number, agent?: string }>} */
  const out = new Map();
  if (!fs.existsSync(eventsPath)) return out;

  let text = '';
  try {
    text = fs.readFileSync(eventsPath, 'utf8');
  } catch {
    return out;
  }

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let row;
    try {
      row = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!row || typeof row.taskId !== 'string' || !EVENTS.has(row.event)) continue;
    const ts = Number(row.ts);
    if (!Number.isFinite(ts)) continue;

    const cur = out.get(row.taskId) ?? {};
    if (row.event === 'claimed') {
      if (cur.claimedAt === undefined || ts < cur.claimedAt) cur.claimedAt = ts;
      if (typeof row.agent === 'string' && row.agent) cur.agent = row.agent;
    }
    if (row.event === 'submitted' || row.event === 'merged') {
      if (cur.completedAt === undefined || ts > cur.completedAt) cur.completedAt = ts;
    }
    out.set(row.taskId, cur);
  }
  return out;
}

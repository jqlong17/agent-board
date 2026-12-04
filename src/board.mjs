/**
 * BOARD.md / FEEDBACK.md pure parsers for agent-board CLI core.
 */

const STATUSES = ['DONE', 'IN_REVIEW', 'CLAIMED', 'READY'];

function stripTicks(s) {
  return String(s ?? '')
    .trim()
    .replace(/^`+|`+$/g, '')
    .trim();
}

function splitCells(line, minCells = 1) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  const parts = trimmed.split('|').slice(1, -1).map((p) => p.trim());
  if (parts.length < minCells) return null;
  return parts;
}

function isSeparatorRow(cells) {
  return cells.every((c) => {
    const t = c.replace(/\s/g, '');
    return /^:?-{3,}:?$/.test(t) || t === '---';
  });
}

/** Split Allowed Files on commas that are outside `{...}` brace groups. */
function splitAllowedFiles(raw) {
  const parts = [];
  let buf = '';
  let depth = 0;
  for (const ch of String(raw)) {
    if (ch === '{') depth += 1;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      const piece = stripTicks(buf);
      if (piece) parts.push(piece);
      buf = '';
      continue;
    }
    buf += ch;
  }
  const last = stripTicks(buf);
  if (last) parts.push(last);
  return parts;
}

/**
 * @param {string} markdown
 * @returns {{ rows: object[], counts: Record<string, number> }}
 */
export function parseBoard(markdown) {
  const rows = [];
  for (const line of String(markdown).split(/\r?\n/)) {
    const cells = splitCells(line, 8);
    if (!cells) continue;
    if (isSeparatorRow(cells)) continue;
    if (/task\s*id/i.test(cells[0])) continue;

    const id = stripTicks(cells[0]);
    const status = stripTicks(cells[1]);
    if (!id || !STATUSES.includes(status)) continue;

    const allowedFiles = splitAllowedFiles(cells[4] ?? '');

    rows.push({
      id,
      status,
      branch: stripTicks(cells[2]),
      card: cells[3]?.trim() ?? '',
      allowedFiles,
      agent: cells[5]?.trim() ?? '',
      sha: stripTicks(cells[6]),
      note: cells[7]?.trim() ?? ''
    });
  }

  /** @type {Record<string, number>} */
  const counts = { DONE: 0, IN_REVIEW: 0, CLAIMED: 0, READY: 0 };
  for (const row of rows) counts[row.status] += 1;
  return { rows, counts };
}

export function filterByStatus(rows, status) {
  return rows.filter((r) => r.status === status);
}

/**
 * Compact 4–10 line summary (Token-saving).
 * @param {{ rows: object[], counts: Record<string, number> }} parsed
 */
export function formatBoardSummary(parsed) {
  const { counts, rows } = parsed;
  const lines = [
    `BOARD ${counts.DONE}D/${counts.READY}R/${counts.CLAIMED}C/${counts.IN_REVIEW}Y`,
    `total=${rows.length}`
  ];
  for (const status of ['READY', 'CLAIMED', 'IN_REVIEW']) {
    const ids = filterByStatus(rows, status).map((r) => r.id);
    lines.push(`${status}: ${ids.length ? ids.join(',') : '—'}`);
  }
  while (lines.length < 4) lines.push('—');
  return lines.slice(0, 10).join('\n');
}

/**
 * @param {string} markdown
 * @returns {object[]}
 */
export function parseOpenFeedback(markdown) {
  const out = [];
  for (const line of String(markdown).split(/\r?\n/)) {
    const cells = splitCells(line, 7);
    if (!cells) continue;
    if (isSeparatorRow(cells)) continue;
    if (/日期时间|datetime/i.test(cells[0])) continue;
    const statusCell = cells[6] ?? '';
    if (/RESOLVED/.test(statusCell)) continue;
    if (!/`OPEN`/.test(statusCell) && stripTicks(statusCell) !== 'OPEN') continue;
    out.push({
      datetime: cells[0]?.trim() ?? '',
      taskId: stripTicks(cells[1]),
      agent: cells[2]?.trim() ?? '',
      category: cells[3]?.trim() ?? '',
      problem: cells[4]?.trim() ?? '',
      suggestion: cells[5]?.trim() ?? '',
      status: statusCell.trim()
    });
  }
  return out;
}

/**
 * @param {string} markdown
 * @param {{ date?: string, datetime?: string, taskId: string, agent: string, category: string, problem: string, suggestion: string, status?: string }} entry
 */
export function appendFeedbackRow(markdown, entry) {
  const when = entry.date ?? entry.datetime ?? '';
  const status = entry.status ?? 'OPEN';
  const row = `| ${when} | \`${entry.taskId}\` | ${entry.agent} | ${entry.category} | ${entry.problem} | ${entry.suggestion} | \`${status}\` |`;
  const lines = String(markdown).split(/\r?\n/);
  let lastTableIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const cells = splitCells(lines[i], 7);
    if (
      cells &&
      !isSeparatorRow(cells) &&
      !/日期时间|datetime/i.test(cells[0] ?? '')
    ) {
      lastTableIdx = i;
    }
  }
  if (lastTableIdx >= 0) {
    lines.splice(lastTableIdx + 1, 0, row);
    return lines.join('\n');
  }
  return `${markdown.trimEnd()}\n${row}\n`;
}

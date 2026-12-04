/**
 * Allowed-Files path normalization + overlap / conflict detection.
 */

/**
 * @param {string} p
 */
export function normalizePath(p) {
  let s = String(p ?? '')
    .trim()
    .replace(/^`+|`+$/g, '')
    .trim()
    .replace(/\\/g, '/');
  while (s.startsWith('./')) s = s.slice(2);
  s = s.replace(/\/{2,}/g, '/');
  return s;
}

/**
 * Expand `{a,b}` brace groups (non-nested); recurses for multiple groups.
 * @param {string} pattern
 * @returns {string[]}
 */
export function expandBraces(pattern) {
  const m = pattern.match(/\{([^{}]+)\}/);
  if (!m) return [pattern];
  const [full, body] = m;
  const alts = body.split(',').map((a) => a.trim()).filter(Boolean);
  const out = [];
  for (const alt of alts) {
    const replaced =
      pattern.slice(0, m.index) + alt + pattern.slice(m.index + full.length);
    out.push(...expandBraces(replaced));
  }
  return out.length ? out : [pattern];
}

function expandAll(paths) {
  const out = [];
  for (const p of paths) {
    for (const e of expandBraces(normalizePath(p))) out.push(e);
  }
  return out;
}

function asPrefix(dir) {
  return dir.endsWith('/') ? dir : `${dir}/`;
}

/**
 * @param {string} a
 * @param {string} b
 */
export function pathsOverlap(a, b) {
  const as = expandAll([a]);
  const bs = expandAll([b]);
  for (const x of as) {
    for (const y of bs) {
      if (x === y) return true;
      const xp = asPrefix(x);
      const yp = asPrefix(y);
      if (y === x || y.startsWith(xp) || x === y || x.startsWith(yp)) return true;
    }
  }
  return false;
}

/**
 * @param {object[]} rows
 * @param {string[]} candidateFiles
 * @param {string[]} [activeStatuses]
 */
export function detectConflicts(
  rows,
  candidateFiles,
  activeStatuses = ['READY', 'CLAIMED']
) {
  const active = new Set(activeStatuses);
  const candidates = candidateFiles.map(normalizePath);
  /** @type {{ taskId: string, overlaps: { candidate: string, allowed: string }[] }[]} */
  const conflicts = [];

  for (const row of rows) {
    if (!active.has(row.status)) continue;
    /** @type {{ candidate: string, allowed: string }[]} */
    const overlaps = [];
    for (const cand of candidates) {
      for (const allowed of row.allowedFiles ?? []) {
        if (pathsOverlap(cand, allowed)) {
          overlaps.push({ candidate: cand, allowed: normalizePath(allowed) });
        }
      }
    }
    if (overlaps.length) conflicts.push({ taskId: row.id, overlaps });
  }
  return conflicts;
}

/**
 * Optional project progress comparison loader (`spec/tasks/PROGRESS.json`).
 * If absent, returns null so repositories without formal tracks hide the progress bar cleanly.
 */
import fs from 'node:fs';
import path from 'node:path';

export function loadProgressSpec({ repoRoot, boardPath = 'spec/tasks/BOARD.md', progressPath = null }) {
  const candidates = progressPath
    ? [path.resolve(repoRoot, progressPath)]
    : [
        path.resolve(repoRoot, path.dirname(boardPath), 'PROGRESS.json'),
        path.resolve(repoRoot, '.agent-board/progress.json')
      ];

  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) return null;

  try {
    const raw = JSON.parse(fs.readFileSync(found, 'utf8'));
    if (!raw || !Array.isArray(raw.tracks) || raw.tracks.length === 0) return null;

    const tracks = raw.tracks.map((t) => {
      const percent = Math.max(0, Math.min(100, Math.round(Number(t.percent) || 0)));
      const weight = Number(t.weight) > 0 ? Number(t.weight) : 1;
      return {
        id: String(t.id ?? t.name ?? ''),
        name: String(t.name ?? t.id ?? ''),
        weight,
        percent,
        target: String(t.target ?? '—'),
        current: String(t.current ?? '—'),
        gaps: String(t.gaps ?? '—'),
        sourceDoc: String(t.sourceDoc ?? '')
      };
    });

    const totalWeight = tracks.reduce((acc, t) => acc + t.weight, 0) || 1;
    const overallPercent = Math.round(
      tracks.reduce((acc, t) => acc + t.percent * t.weight, 0) / totalWeight
    );

    return {
      project: String(raw.project ?? 'Project'),
      goal: String(raw.goal ?? ''),
      updatedAt: String(raw.updatedAt ?? ''),
      overallPercent,
      tracks
    };
  } catch {
    return null;
  }
}

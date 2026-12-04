import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  appendFeedbackRow,
  filterByStatus,
  formatBoardSummary,
  parseBoard,
  parseOpenFeedback
} from '../src/board.mjs';
import {
  detectConflicts,
  expandBraces,
  normalizePath,
  pathsOverlap
} from '../src/conflict.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');

const SAMPLE_BOARD = `
| Task ID | Status | Branch | Card | Allowed Files | Agent | SHA | Note |
| --- | --- | --- | --- | --- | --- | --- | --- |
| \`A-01\` | \`DONE\` | \`worker/a-01\` | [a](a.md) | \`src/a.mjs\` | Agent | \`abc\` | done |
| \`B-02\` | \`READY\` | \`worker/b-02\` | [b](b.md) | \`src/rpc/dispatch.mjs\`, \`test/x.test.mjs\` | — | — | ready |
| \`C-03\` | \`CLAIMED\` | \`worker/c-03\` | [c](c.md) | \`src/{foo,bar}.rs\` | Cursor · \`../wt\` | — | claimed |
| \`D-04\` | \`IN_REVIEW\` | \`worker/d-04\` | [d](d.md) | \`apps/App.swift\` | Cursor | \`def\` | review |
`;

test('parseBoard extracts rows and status counts', () => {
  const parsed = parseBoard(SAMPLE_BOARD);
  assert.equal(parsed.rows.length, 4);
  assert.deepEqual(parsed.counts, { DONE: 1, IN_REVIEW: 1, CLAIMED: 1, READY: 1 });
  const ready = parsed.rows.find((r) => r.id === 'B-02');
  assert.deepEqual(ready.allowedFiles, ['src/rpc/dispatch.mjs', 'test/x.test.mjs']);
  assert.equal(filterByStatus(parsed.rows, 'READY').length, 1);
});

test('formatBoardSummary is compact', () => {
  const summary = formatBoardSummary(parseBoard(SAMPLE_BOARD));
  const lines = summary.split('\n');
  assert.ok(lines.length >= 4 && lines.length <= 10);
  assert.match(summary, /BOARD 1D\/1R\/1C\/1Y/);
  assert.match(summary, /READY: B-02/);
});

test('parseBoard understands live BOARD.md when present', () => {
  const boardPath = path.join(REPO_ROOT, 'spec/tasks/BOARD.md');
  if (!fs.existsSync(boardPath)) return;
  const parsed = parseBoard(fs.readFileSync(boardPath, 'utf8'));
  assert.ok(parsed.rows.length >= 1);
  assert.equal(
    parsed.counts.DONE + parsed.counts.IN_REVIEW + parsed.counts.CLAIMED + parsed.counts.READY,
    parsed.rows.length
  );
});

test('parseOpenFeedback and appendFeedbackRow', () => {
  const md = `# FEEDBACK

| 日期时间 | Task ID | Agent | 分类 | 踩坑 / 问题描述 | 建议优化 | 状态 / 主架构师处理 |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-04 10:00 | \`P1-01\` | Agent | 脚本 | old problem | fix it | \`RESOLVED\` · done |
| 2026-12-04 11:00 | \`ARCH-01\` | Cursor | 契约 | rust missing codes | add enum | \`OPEN\` |

---
`;
  const open = parseOpenFeedback(md);
  assert.equal(open.length, 1);
  assert.equal(open[0].taskId, 'ARCH-01');

  const next = appendFeedbackRow(md, {
    date: '2026-12-04 12:00',
    taskId: 'TOOL-01',
    agent: 'Cursor Composer',
    category: '流程',
    problem: 'need board cli',
    suggestion: 'ship agent-board'
  });
  const open2 = parseOpenFeedback(next);
  assert.equal(open2.length, 2);
  assert.ok(open2.some((r) => r.taskId === 'TOOL-01'));
  assert.match(next, /TOOL-01/);
  assert.ok(next.includes('`OPEN`'));
});

test('normalizePath and brace expansion', () => {
  assert.equal(normalizePath(' `src/a.mjs` '), 'src/a.mjs');
  assert.deepEqual(expandBraces('src/{foo,bar}.rs'), ['src/foo.rs', 'src/bar.rs']);
});

test('pathsOverlap exact, prefix, and braces', () => {
  assert.equal(pathsOverlap('src/a.mjs', 'src/a.mjs'), true);
  assert.equal(pathsOverlap('src/rpc', 'src/rpc/dispatch.mjs'), true);
  assert.equal(pathsOverlap('src/rpc/dispatch.mjs', 'src/rpc/'), true);
  assert.equal(pathsOverlap('src/{foo,bar}.rs', 'src/bar.rs'), true);
  assert.equal(pathsOverlap('src/a.mjs', 'src/b.mjs'), false);
});

test('detectConflicts ignores DONE and reports active overlaps', () => {
  const rows = parseBoard(SAMPLE_BOARD).rows;
  const exact = detectConflicts(rows, ['src/rpc/dispatch.mjs']);
  assert.equal(exact.length, 1);
  assert.equal(exact[0].taskId, 'B-02');

  const brace = detectConflicts(rows, ['src/foo.rs']);
  assert.equal(brace.length, 1);
  assert.equal(brace[0].taskId, 'C-03');

  const doneOnly = detectConflicts(rows, ['src/a.mjs']);
  assert.deepEqual(doneOnly, []);

  const withDoneActive = detectConflicts(rows, ['src/a.mjs'], ['DONE']);
  assert.equal(withDoneActive.length, 1);
});

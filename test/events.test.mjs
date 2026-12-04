import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildDashboardSnapshot } from '../src/dashboard-data.mjs';
import { appendEvent, loadTaskTimestamps } from '../src/events.mjs';

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-events-'));
}

test('appendEvent writes JSONL and creates parent dirs', () => {
  const root = tmpRoot();
  const eventsPath = path.join(root, '.agent-board', 'events.jsonl');
  appendEvent(eventsPath, { taskId: 'T-1', event: 'claimed', agent: 'Cursor', ts: 1000 });
  appendEvent(eventsPath, { taskId: 'T-1', event: 'submitted', agent: 'Cursor', ts: 2500 });
  const lines = fs.readFileSync(eventsPath, 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  assert.deepEqual(JSON.parse(lines[0]), {
    taskId: 'T-1',
    event: 'claimed',
    agent: 'Cursor',
    ts: 1000
  });
});

test('loadTaskTimestamps ignores bad lines and aggregates claimed/completed', () => {
  const root = tmpRoot();
  const eventsPath = path.join(root, 'events.jsonl');
  fs.writeFileSync(
    eventsPath,
    [
      JSON.stringify({ taskId: 'A', event: 'claimed', agent: 'X', ts: 5000 }),
      'not-json',
      '',
      JSON.stringify({ taskId: 'A', event: 'claimed', agent: 'Y', ts: 4000 }),
      JSON.stringify({ taskId: 'A', event: 'submitted', ts: 7000 }),
      JSON.stringify({ taskId: 'A', event: 'merged', ts: 9000 }),
      JSON.stringify({ taskId: 'B', event: 'dispatched', ts: 1 })
    ].join('\n') + '\n',
    'utf8'
  );
  const map = loadTaskTimestamps(eventsPath);
  assert.equal(map.get('A').claimedAt, 4000);
  assert.equal(map.get('A').completedAt, 9000);
  assert.equal(map.get('A').agent, 'Y');
  assert.equal(map.get('B')?.claimedAt, undefined);
  assert.equal(map.get('B')?.completedAt, undefined);
});

test('buildDashboardSnapshot prefers events.jsonl timestamps', () => {
  const root = tmpRoot();
  const tasksDir = path.join(root, 'spec/tasks');
  fs.mkdirSync(tasksDir, { recursive: true });
  fs.writeFileSync(
    path.join(tasksDir, 'BOARD.md'),
    [
      '| Task ID | 状态 | 分支 | 任务卡 | Allowed Files | 认领 Agent | Commit | 备注 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
      '| `E-01` | `IN_REVIEW` | `worker/e1` | [e](e.md) | `a.mjs` | Cursor | `abc1234` | note |'
    ].join('\n'),
    'utf8'
  );
  const eventsPath = path.join(root, '.agent-board', 'events.jsonl');
  appendEvent(eventsPath, { taskId: 'E-01', event: 'claimed', agent: 'Cursor', ts: 1_700_000_000_000 });
  appendEvent(eventsPath, { taskId: 'E-01', event: 'submitted', agent: 'Cursor', ts: 1_700_000_030_000 });

  const snap = buildDashboardSnapshot({
    repoRoot: root,
    boardPath: 'spec/tasks/BOARD.md',
    eventsPath: '.agent-board/events.jsonl',
    nowMs: 1_700_000_060_000
  });
  const task = snap.tasks.find((t) => t.id === 'E-01');
  assert.ok(task);
  assert.equal(task.claimedAt, 1_700_000_000_000);
  assert.equal(task.completedAt, 1_700_000_030_000);
  assert.equal(task.durationMs, 30_000);
});

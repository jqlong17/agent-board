import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { claimNextTask, parseDepends, unmetDependencies } from '../src/claim.mjs';

const execFileAsync = promisify(execFile);
const BIN = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../bin/agent-board.mjs');

function makeBoard(tasks) {
  const header = [
    '| Task ID | 状态 | 分支 | 任务卡 | Allowed Files | 认领 Agent | Commit | 备注 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |'
  ];
  for (const id of tasks) {
    header.push(`| \`${id}\` | \`READY\` | \`worker/${id.toLowerCase()}\` | [${id}](${id}.md) | \`src/${id}.mjs\` | — | — | demo ${id} |`);
  }
  return header.join('\n') + '\n';
}

test('claimNextTask atomically claims READY task and returns NO_READY_TASKS when exhausted', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-claim-'));
  fs.mkdirSync(path.join(tmp, 'spec/tasks'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'spec/tasks/BOARD.md'), makeBoard(['T-01']));

  const first = await claimNextTask({ cwd: tmp, agent: 'Cursor-1', session: 'win-alpha' });
  assert.equal(first.ok, true);
  assert.equal(first.task.id, 'T-01');
  assert.equal(first.task.agent, 'Cursor-1 (win-alpha)');

  const dup = await claimNextTask({ cwd: tmp, agent: 'Cursor-2', session: 'win-beta', taskId: 'T-01' });
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'TASK_NOT_AVAILABLE');
  assert.equal(dup.ownedBy?.session, 'win-alpha');

  const second = await claimNextTask({ cwd: tmp, agent: 'Cursor-2' });
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'NO_READY_TASKS');

  const board = fs.readFileSync(path.join(tmp, 'spec/tasks/BOARD.md'), 'utf8');
  assert.match(board, /`T-01`\s*\|\s*`CLAIMED`.*Cursor-1 \(win-alpha\)/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('claim skips a READY task until every depends: id is DONE', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-depends-'));
  fs.mkdirSync(path.join(tmp, 'spec/tasks'), { recursive: true });
  const board = [
    '| Task ID | 状态 | 分支 | 任务卡 | Allowed Files | 认领 Agent | Commit | 备注 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| `FIX-11` | `READY` | `worker/fix-11` | [fix-11](fix-11.md) | `src/tree.swift` | — | — | depends:FIX-09 文件树 |',
    '| `FIX-09` | `READY` | `worker/fix-09` | [fix-09](fix-09.md) | `src/panel.swift` | — | — | 选文件夹 |',
    '| `FIX-08` | `DONE` | `worker/fix-08` | [fix-08](fix-08.md) | `src/split.swift` | — | `abc` | 已合入 |'
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(tmp, 'spec/tasks/BOARD.md'), board);

  assert.deepEqual(parseDepends('等合入 depends:FIX-09,FIX-11 之后'), ['FIX-09', 'FIX-11']);
  assert.deepEqual(unmetDependencies({ note: 'depends:FIX-09' }, [
    { id: 'FIX-09', status: 'IN_REVIEW' }
  ]), ['FIX-09']);

  const named = await claimNextTask({ cwd: tmp, agent: 'Cursor-1', taskId: 'FIX-11' });
  assert.equal(named.ok, false);
  assert.equal(named.reason, 'WAITING_ON');
  assert.deepEqual(named.waitingOn, ['FIX-09']);

  const next = await claimNextTask({ cwd: tmp, agent: 'Cursor-2' });
  assert.equal(next.ok, true);
  assert.equal(next.task.id, 'FIX-09');

  const still = await claimNextTask({ cwd: tmp, agent: 'Cursor-3', taskId: 'FIX-11' });
  assert.equal(still.reason, 'WAITING_ON');

  const md = fs.readFileSync(path.join(tmp, 'spec/tasks/BOARD.md'), 'utf8')
    .replace('| `FIX-09` | `CLAIMED` |', '| `FIX-09` | `DONE` |');
  fs.writeFileSync(path.join(tmp, 'spec/tasks/BOARD.md'), md);
  const after = await claimNextTask({ cwd: tmp, agent: 'Cursor-4', taskId: 'FIX-11' });
  assert.equal(after.ok, true);
  assert.equal(after.task.id, 'FIX-11');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('claim skips a READY task until every depends: id is DONE', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-depends-'));
  fs.mkdirSync(path.join(tmp, 'spec/tasks'), { recursive: true });
  const board = [
    '| Task ID | 状态 | 分支 | 任务卡 | Allowed Files | 认领 Agent | Commit | 备注 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| `FIX-11` | `READY` | `worker/fix-11` | [fix-11](fix-11.md) | `src/tree.swift` | — | — | depends:FIX-09 文件树 |',
    '| `FIX-09` | `READY` | `worker/fix-09` | [fix-09](fix-09.md) | `src/panel.swift` | — | — | 选文件夹 |',
    '| `FIX-08` | `DONE` | `worker/fix-08` | [fix-08](fix-08.md) | `src/split.swift` | — | `abc` | 已合入 |'
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(tmp, 'spec/tasks/BOARD.md'), board);

  assert.deepEqual(parseDepends('等合入 depends:FIX-09,FIX-11 之后'), ['FIX-09', 'FIX-11']);
  assert.deepEqual(unmetDependencies({ note: 'depends:FIX-09' }, [
    { id: 'FIX-09', status: 'IN_REVIEW' }
  ]), ['FIX-09']);

  const named = await claimNextTask({ cwd: tmp, agent: 'Cursor-1', taskId: 'FIX-11' });
  assert.equal(named.ok, false);
  assert.equal(named.reason, 'WAITING_ON');
  assert.deepEqual(named.waitingOn, ['FIX-09']);

  const next = await claimNextTask({ cwd: tmp, agent: 'Cursor-2' });
  assert.equal(next.ok, true);
  assert.equal(next.task.id, 'FIX-09');

  const still = await claimNextTask({ cwd: tmp, agent: 'Cursor-3', taskId: 'FIX-11' });
  assert.equal(still.reason, 'WAITING_ON');

  const md = fs.readFileSync(path.join(tmp, 'spec/tasks/BOARD.md'), 'utf8')
    .replace('| `FIX-09` | `CLAIMED` |', '| `FIX-09` | `DONE` |');
  fs.writeFileSync(path.join(tmp, 'spec/tasks/BOARD.md'), md);
  const after = await claimNextTask({ cwd: tmp, agent: 'Cursor-4', taskId: 'FIX-11' });
  assert.equal(after.ok, true);
  assert.equal(after.task.id, 'FIX-11');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('6 concurrent CLI processes racing for 3 READY tasks produce 0 duplicate claims', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-race-'));
  fs.mkdirSync(path.join(tmp, 'spec/tasks'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'spec/tasks/BOARD.md'), makeBoard(['T-01', 'T-02', 'T-03']));

  const workers = Array.from({ length: 6 }, (_, i) =>
    execFileAsync(process.execPath, [BIN, 'claim', '--agent', `Worker-${i + 1}`, '--json'], {
      cwd: tmp,
      env: { ...process.env, AGENT_BOARD_NO_AUTO_OPEN: '1' }
    })
  );
  const results = await Promise.all(workers);
  const parsed = results.map((r) => JSON.parse(r.stdout.trim()));

  const claimed = parsed.filter((p) => p.ok).map((p) => p.task.id);
  const empty = parsed.filter((p) => !p.ok && p.reason === 'NO_READY_TASKS');

  assert.equal(claimed.length, 3);
  assert.equal(new Set(claimed).size, 3, `expected 3 distinct tasks, got: ${claimed.join(',')}`);
  assert.equal(empty.length, 3);
  fs.rmSync(tmp, { recursive: true, force: true });
});

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { claimNextTask } from '../src/claim.mjs';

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

  const first = await claimNextTask({ cwd: tmp, agent: 'Cursor-1' });
  assert.equal(first.ok, true);
  assert.equal(first.task.id, 'T-01');

  const second = await claimNextTask({ cwd: tmp, agent: 'Cursor-2' });
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'NO_READY_TASKS');

  const board = fs.readFileSync(path.join(tmp, 'spec/tasks/BOARD.md'), 'utf8');
  assert.match(board, /`T-01`\s*\|\s*`CLAIMED`.*Cursor-1/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('6 concurrent CLI processes racing for 3 READY tasks produce 0 duplicate claims', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-race-'));
  fs.mkdirSync(path.join(tmp, 'spec/tasks'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'spec/tasks/BOARD.md'), makeBoard(['T-01', 'T-02', 'T-03']));

  const workers = Array.from({ length: 6 }, (_, i) =>
    execFileAsync(process.execPath, [BIN, 'claim', '--agent', `Worker-${i + 1}`, '--json'], { cwd: tmp })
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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildDashboardSnapshot } from '../src/dashboard-data.mjs';
import { loadProgressSpec } from '../src/dashboard-progress.mjs';
import { createDashboardServer } from '../src/dashboard-server.mjs';

test('buildDashboardSnapshot computes KPI counts and shortName from card', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-dash-'));
  const tasksDir = path.join(tmp, 'spec/tasks');
  fs.mkdirSync(tasksDir, { recursive: true });
  const today = new Date();
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, '0');
  const d = String(today.getDate()).padStart(2, '0');
  const prefix = `${y}-${m}-${d}`;

  fs.writeFileSync(
    path.join(tasksDir, `${prefix}-t1.md`),
    '# Worker Task: T-01 · 实时看板核心\n\n## 目标与契约\n1. 输出 KPI 与分页表格\n'
  );
  fs.writeFileSync(
    path.join(tasksDir, 'BOARD.md'),
    [
      '| Task ID | 状态 | 分支 | 任务卡 | Allowed Files | 认领 Agent | Commit | 备注 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
      `| \`T-01\` | \`DONE\` | \`worker/t1\` | [t1](${prefix}-t1.md) | \`a.mjs\` | Cursor | \`—\` | 完成备注 |`,
      `| \`T-02\` | \`CLAIMED\` | \`worker/t2\` | [t2](${prefix}-t1.md) | \`b.mjs\` | Cursor | — | 正在跑 |`,
      `| \`T-03\` | \`READY\` | \`worker/t3\` | [t3](${prefix}-t1.md) | \`c.mjs\` | — | — | 待领 |`
    ].join('\n')
  );

  const snap = buildDashboardSnapshot({ repoRoot: tmp, boardPath: 'spec/tasks/BOARD.md' });
  assert.equal(snap.summary.runningToday, 1);
  assert.equal(snap.summary.readyCount, 1);
  assert.equal(snap.summary.waitingCount, 0);
  assert.equal(snap.summary.doneToday, 1);
  assert.equal(snap.tasks[0].id, 'T-02'); // CLAIMED sorted first
  assert.equal(snap.tasks.find((t) => t.id === 'T-01').shortName, '实时看板核心');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('createDashboardServer serves HTML and /api/board JSON', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-http-'));
  fs.mkdirSync(path.join(tmp, 'spec/tasks'), { recursive: true });
  fs.writeFileSync(
    path.join(tmp, 'spec/tasks/BOARD.md'),
    '| Task ID | 状态 | 分支 | 任务卡 | Allowed Files | 认领 Agent | Commit | 备注 |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| `T-1` | `READY` | `b` | c | `x` | — | — | demo |\n'
  );
  const server = createDashboardServer({ repoRoot: tmp });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Agent Board/);
    assert.match(html, /可领取/);
    assert.match(html, /待前置/);

    const apiRes = await fetch(`http://127.0.0.1:${port}/api/board`);
    assert.equal(apiRes.status, 200);
    const json = await apiRes.json();
    assert.equal(json.summary.readyCount, 1);
    assert.equal(json.summary.waitingCount, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ready KPI splits claimable rows from rows still waiting on depends', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-wait-'));
  const tasksDir = path.join(tmp, 'spec/tasks');
  fs.mkdirSync(tasksDir, { recursive: true });
  fs.writeFileSync(
    path.join(tasksDir, 'BOARD.md'),
    [
      '| Task ID | 状态 | 分支 | 任务卡 | Allowed Files | 认领 Agent | Commit | 备注 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
      '| `T-01` | `DONE` | `worker/t1` | c | `a.mjs` | — | — | 已合入 |',
      '| `T-02` | `READY` | `worker/t2` | c | `b.mjs` | — | — | 没有前置 |',
      '| `T-03` | `READY` | `worker/t3` | c | `c.mjs` | — | — | depends:T-01 前置已完成 |',
      '| `T-04` | `READY` | `worker/t4` | c | `d.mjs` | — | — | depends:T-02 前置还是 READY |'
    ].join('\n')
  );
  const snap = buildDashboardSnapshot({ repoRoot: tmp, boardPath: 'spec/tasks/BOARD.md' });
  assert.equal(snap.summary.readyCount, 2);
  assert.equal(snap.summary.waitingCount, 1);
  assert.deepEqual(snap.tasks.find((t) => t.id === 'T-04').waitingOn, ['T-02']);
  assert.deepEqual(snap.tasks.find((t) => t.id === 'T-03').waitingOn, []);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('loadProgressSpec returns null when absent and weighted overall when present', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-prog-'));
  fs.mkdirSync(path.join(tmp, 'spec/tasks'), { recursive: true });
  assert.equal(loadProgressSpec({ repoRoot: tmp }), null);

  fs.writeFileSync(
    path.join(tmp, 'spec/tasks/PROGRESS.json'),
    JSON.stringify({
      project: 'Demo',
      tracks: [
        { id: 'arch', name: '技术架构', weight: 0.5, percent: 80, target: 'T1', current: 'C1', gaps: 'G1' },
        { id: 'ui', name: 'UI', weight: 0.5, percent: 100, target: 'T2', current: 'C2', gaps: 'G2' }
      ]
    })
  );
  const prog = loadProgressSpec({ repoRoot: tmp });
  assert.equal(prog.overallPercent, 90);
  assert.equal(prog.tracks.length, 2);
  fs.rmSync(tmp, { recursive: true, force: true });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildDashboardSnapshot } from '../src/dashboard-data.mjs';
import { createDashboardServer } from '../src/dashboard-server.mjs';
import { renderDashboardHtml } from '../src/dashboard-ui.mjs';
import { renderMarkdown } from '../src/markdown-render.mjs';

test('renderDashboardHtml emits syntactically valid browser JavaScript', () => {
  const html = renderDashboardHtml();
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'expected inline <script> block');
  assert.doesNotThrow(() => new Function(match[1]));
});

test('renderMarkdown renders headings, tables, code blocks, lists and escapes XSS', () => {
  const md = [
    '# Title **Bold**',
    '',
    '## 1. 目标',
    '- item with `code` and <script>alert(1)</script>',
    '',
    '| ColA | ColB |',
    '| --- | --- |',
    '| v1 | v2 |',
    '',
    '```js',
    'const x = 1 < 2;',
    '```'
  ].join('\n');
  const html = renderMarkdown(md);
  assert.match(html, /<h1>Title <strong>Bold<\/strong><\/h1>/);
  assert.match(html, /<h2>1\. 目标<\/h2>/);
  assert.match(html, /<code>code<\/code>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<table class="md-table">/);
  assert.match(html, /<pre class="md-pre" data-lang="js"><code>const x = 1 &lt; 2;<\/code><\/pre>/);
});

test('objective prioritizes card goal over board note and /api/task returns rendered HTML', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-detail-'));
  const dir = path.join(tmp, 'spec/tasks');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, '2026-12-04-t9.md'),
    '# Worker Task: T-09 · 详情页测试\n\n## 1. 任务目标\n- 实现任务卡详情页与返回按钮\n'
  );
  fs.writeFileSync(
    path.join(dir, 'BOARD.md'),
    '| Task ID | 状态 | 分支 | 任务卡 | Allowed Files | 认领 Agent | Commit | 备注 |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| `T-09` | `DONE` | `worker/t9` | [t9](2026-12-04-t9.md) | `a.mjs` | Cursor | `—` | 184 行，已合入 main |\n'
  );

  const snap = buildDashboardSnapshot({ repoRoot: tmp, boardPath: 'spec/tasks/BOARD.md' });
  assert.equal(snap.tasks[0].objective, '实现任务卡详情页与返回按钮');

  const server = createDashboardServer({ repoRoot: tmp });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/task?id=T-09`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.task.id, 'T-09');
    assert.match(json.html, /<h1>Worker Task: T-09/);
    assert.match(json.html, /实现任务卡详情页与返回按钮/);

    const missing = await fetch(`http://127.0.0.1:${port}/api/task?id=NOPE`);
    assert.equal(missing.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

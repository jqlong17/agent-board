/**
 * Zero-dependency HTTP + SSE live hot-reload server for agent-board dashboard.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { buildDashboardSnapshot, readTaskDetail } from './dashboard-data.mjs';
import { loadProgressSpec } from './dashboard-progress.mjs';
import { renderDashboardHtml } from './dashboard-ui.mjs';
import { renderMarkdown } from './markdown-render.mjs';

export function createDashboardServer({ repoRoot, boardPath = 'spec/tasks/BOARD.md' }) {
  const absBoard = path.resolve(repoRoot, boardPath);
  const watchDir = path.dirname(absBoard);
  const clients = new Set();

  function getSnapshot() {
    const snap = buildDashboardSnapshot({ repoRoot, boardPath });
    snap.progress = loadProgressSpec({ repoRoot, boardPath });
    return snap;
  }

  function broadcast() {
    if (clients.size === 0) return;
    const payload = `data: ${JSON.stringify(getSnapshot())}\n\n`;
    for (const res of clients) {
      try {
        res.write(payload);
      } catch {
        clients.delete(res);
      }
    }
  }

  let debounceTimer = null;
  let watcher = null;
  try {
    if (fs.existsSync(watchDir)) {
      watcher = fs.watch(watchDir, () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(broadcast, 150);
      });
    }
  } catch {
    watcher = null;
  }

  const pollTimer = setInterval(broadcast, 3000);
  pollTimer.unref?.();

  const html = renderDashboardHtml();

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }
    if (url.pathname === '/api/board') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(getSnapshot()));
      return;
    }
    if (url.pathname === '/api/task') {
      const taskId = url.searchParams.get('id') || '';
      const detail = readTaskDetail({ repoRoot, boardPath, taskId });
      if (!detail) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'task not found' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({
        task: detail.task,
        cardRelPath: detail.cardRelPath,
        markdown: detail.markdown,
        html: detail.markdown ? renderMarkdown(detail.markdown) : '<p>该任务暂无对应的 Markdown 任务卡文件。</p>'
      }));
      return;
    }
    if (url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      });
      res.write(`data: ${JSON.stringify(getSnapshot())}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });

  server.on('close', () => {
    clearInterval(pollTimer);
    clearTimeout(debounceTimer);
    watcher?.close();
    for (const res of clients) res.end();
    clients.clear();
  });

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.AGENT_BOARD_PORT || 4310);
  const repoRoot = process.env.AGENT_BOARD_ROOT || process.cwd();
  const boardPath = process.env.AGENT_BOARD_FILE || 'spec/tasks/BOARD.md';
  const server = createDashboardServer({ repoRoot, boardPath });
  server.listen(port, '127.0.0.1', () => {
    console.log(`agent-board dashboard running at http://127.0.0.1:${port}`);
  });
}

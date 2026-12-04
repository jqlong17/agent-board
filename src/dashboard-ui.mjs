/**
 * Zero-dependency live auto-updating HTML dashboard for agent-board.
 */
export function renderDashboardHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Agent Board · 任务实时看板</title>
<style>
  :root {
    --bg: #f6f7f9; --surface: #ffffff; --border: #e5e7eb; --text: #111827;
    --muted: #6b7280; --accent: #2563eb;
    --c-run: #d97706; --bg-run: #fef3c7;
    --c-ready: #2563eb; --bg-ready: #dbeafe;
    --c-rev: #7c3aed; --bg-rev: #ede9fe;
    --c-done: #059669; --bg-done: #d1fae5;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif; background: var(--bg); color: var(--text); }
  .wrap { max-width: 1280px; margin: 0 auto; padding: 24px 20px 40px; }
  header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 18px; gap: 12px; flex-wrap: wrap; }
  h1 { margin: 0; font-size: 20px; font-weight: 650; letter-spacing: -0.01em; }
  .live { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); background: var(--surface); border: 1px solid var(--border); padding: 5px 10px; border-radius: 999px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; animation: pulse 1.8s infinite; }
  .dot.off { background: #ef4444; animation: none; }
  @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: .35; } }
  .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; margin-bottom: 18px; }
  .kpi { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; }
  .kpi-label { font-size: 12.5px; color: var(--muted); margin-bottom: 6px; display: flex; justify-content: space-between; }
  .kpi-val { font-size: 30px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.1; }
  .kpi.run .kpi-val { color: var(--c-run); }
  .kpi.rev .kpi-val { color: var(--c-rev); }
  .kpi.ready .kpi-val { color: var(--c-ready); }
  .kpi.done .kpi-val { color: var(--c-done); }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
  .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
  .tabs { display: flex; gap: 6px; flex-wrap: wrap; }
  .tab { border: 1px solid var(--border); background: var(--surface); color: var(--muted); padding: 5px 11px; border-radius: 8px; font-size: 12.5px; cursor: pointer; }
  .tab.active { background: var(--text); color: #fff; border-color: var(--text); }
  .search { border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; font-size: 12.5px; width: 220px; outline: none; }
  .search:focus { border-color: var(--accent); }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; font-weight: 600; color: var(--muted); font-size: 12px; padding: 10px 14px; border-bottom: 1px solid var(--border); background: #fafafa; white-space: nowrap; }
  td { padding: 11px 14px; border-bottom: 1px solid var(--border); vertical-align: middle; }
  tr:last-child td { border-bottom: none; }
  tr:hover td { background: #fafbfd; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; font-weight: 600; white-space: nowrap; }
  .short { font-weight: 550; max-width: 210px; }
  .obj { color: #374151; max-width: 320px; line-height: 1.4; }
  .num { font-variant-numeric: tabular-nums; white-space: nowrap; color: #374151; font-size: 12.5px; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
  .st-CLAIMED { background: var(--bg-run); color: var(--c-run); }
  .st-READY { background: var(--bg-ready); color: var(--c-ready); }
  .st-IN_REVIEW { background: var(--bg-rev); color: var(--c-rev); }
  .st-DONE { background: var(--bg-done); color: var(--c-done); }
  .pager { display: flex; align-items: center; justify-content: space-between; padding: 11px 16px; border-top: 1px solid var(--border); font-size: 12.5px; color: var(--muted); gap: 10px; flex-wrap: wrap; }
  .pager-btns { display: flex; align-items: center; gap: 6px; }
  .pager button, .pager select { border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 7px; padding: 4px 10px; font-size: 12.5px; cursor: pointer; }
  .pager button:disabled { opacity: .4; cursor: not-allowed; }
  .empty { text-align: center; padding: 36px 16px; color: var(--muted); }
  @media (max-width: 820px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>Agent Board · 多 Agent 任务监控</h1>
    <div class="live"><span id="dot" class="dot"></span><span id="liveText">实时热更新中</span><span id="updatedAt"></span></div>
  </header>

  <section class="kpis">
    <div class="kpi run">
      <div class="kpi-label"><span>当日正在运行</span><span>CLAIMED</span></div>
      <div class="kpi-val" id="kpiRun">0</div>
    </div>
    <div class="kpi rev">
      <div class="kpi-label"><span>当日待审查</span><span>IN_REVIEW</span></div>
      <div class="kpi-val" id="kpiRev">0</div>
    </div>
    <div class="kpi ready">
      <div class="kpi-label"><span>待领取任务</span><span>READY</span></div>
      <div class="kpi-val" id="kpiReady">0</div>
    </div>
    <div class="kpi done">
      <div class="kpi-label"><span>当日已完成</span><span id="todayLabel"></span></div>
      <div class="kpi-val" id="kpiDone">0</div>
    </div>
  </section>

  <section class="card">
    <div class="toolbar">
      <div class="tabs" id="tabs"></div>
      <input class="search" id="search" placeholder="搜索编号 / 名称 / Agent..." />
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>任务编号</th>
            <th>任务名称（短）</th>
            <th>任务目标描述</th>
            <th>执行 Agent</th>
            <th>任务状态</th>
            <th>领取时间</th>
            <th>完成时间</th>
            <th>总执行时长</th>
          </tr>
        </thead>
        <tbody id="tbody"></tbody>
      </table>
    </div>
    <div class="pager">
      <div id="pagerInfo">共 0 条</div>
      <div class="pager-btns">
        <label>每页
          <select id="pageSize">
            <option value="10" selected>10</option>
            <option value="20">20</option>
            <option value="50">50</option>
          </select>
        </label>
        <button id="prevBtn">上一页</button>
        <span id="pageNum">1 / 1</span>
        <button id="nextBtn">下一页</button>
      </div>
    </div>
  </section>
</div>
<script>
const STATUS_LABEL = { CLAIMED: '运行中', IN_REVIEW: '待审查', READY: '待领取', DONE: '已完成' };
const state = { data: null, filter: 'ALL', query: '', page: 1, pageSize: 10 };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtTime = (ms) => {
  if (!ms) return '—';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
};
const fmtDur = (ms) => {
  if (ms == null) return '—';
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  if (h > 0) return h + 'h ' + m + 'm ' + r + 's';
  if (m > 0) return m + 'm ' + r + 's';
  return r + 's';
};

function render() {
  if (!state.data) return;
  const { summary, tasks, updatedAt, today } = state.data;
  document.getElementById('kpiRun').textContent = summary.runningToday;
  document.getElementById('kpiRev').textContent = summary.inReviewCount;
  document.getElementById('kpiReady').textContent = summary.readyCount;
  document.getElementById('kpiDone').textContent = summary.doneToday;
  document.getElementById('todayLabel').textContent = today;
  document.getElementById('updatedAt').textContent = '· ' + fmtTime(updatedAt);

  const tabDefs = [
    ['ALL', '全部 (' + tasks.length + ')'],
    ['CLAIMED', '运行中 (' + summary.runningToday + ')'],
    ['IN_REVIEW', '待审查 (' + summary.inReviewCount + ')'],
    ['READY', '待领取 (' + summary.readyCount + ')'],
    ['DONE', '已完成 (' + tasks.filter(t => t.status === 'DONE').length + ')']
  ];
  document.getElementById('tabs').innerHTML = tabDefs.map(([k, label]) =>
    '<button class="tab' + (state.filter === k ? ' active' : '') + '" data-k="' + k + '">' + label + '</button>'
  ).join('');

  const q = state.query.trim().toLowerCase();
  const filtered = tasks.filter((t) => {
    if (state.filter !== 'ALL' && t.status !== state.filter) return false;
    if (!q) return true;
    return (t.id + ' ' + t.shortName + ' ' + t.objective + ' ' + t.agent).toLowerCase().includes(q);
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize));
  if (state.page > totalPages) state.page = totalPages;
  const start = (state.page - 1) * state.pageSize;
  const slice = filtered.slice(start, start + state.pageSize);
  const now = Date.now();

  const tbody = document.getElementById('tbody');
  if (!slice.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty">暂无匹配任务</td></tr>';
  } else {
    tbody.innerHTML = slice.map((t) => {
      const dur = t.status === 'CLAIMED' && t.claimedAt ? (now - t.claimedAt) : t.durationMs;
      return '<tr>' +
        '<td class="mono">' + esc(t.id) + '</td>' +
        '<td class="short">' + esc(t.shortName) + '</td>' +
        '<td class="obj">' + esc(t.objective) + '</td>' +
        '<td>' + esc(t.agent) + '</td>' +
        '<td><span class="badge st-' + esc(t.status) + '">' + esc(STATUS_LABEL[t.status] || t.status) + '</span></td>' +
        '<td class="num">' + fmtTime(t.claimedAt) + '</td>' +
        '<td class="num">' + fmtTime(t.completedAt) + '</td>' +
        '<td class="num">' + fmtDur(dur) + '</td>' +
      '</tr>';
    }).join('');
  }

  document.getElementById('pagerInfo').textContent = '共 ' + filtered.length + ' 条 · 第 ' + (filtered.length ? start + 1 : 0) + '–' + Math.min(start + state.pageSize, filtered.length) + ' 条';
  document.getElementById('pageNum').textContent = state.page + ' / ' + totalPages;
  document.getElementById('prevBtn').disabled = state.page <= 1;
  document.getElementById('nextBtn').disabled = state.page >= totalPages;
}

document.getElementById('tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-k]');
  if (!btn) return;
  state.filter = btn.dataset.k;
  state.page = 1;
  render();
});
document.getElementById('search').addEventListener('input', (e) => {
  state.query = e.target.value;
  state.page = 1;
  render();
});
document.getElementById('pageSize').addEventListener('change', (e) => {
  state.pageSize = Number(e.target.value) || 10;
  state.page = 1;
  render();
});
document.getElementById('prevBtn').addEventListener('click', () => { state.page = Math.max(1, state.page - 1); render(); });
document.getElementById('nextBtn').addEventListener('click', () => { state.page += 1; render(); });

async function fetchOnce() {
  const r = await fetch('/api/board');
  if (r.ok) { state.data = await r.json(); render(); }
}

function connectSSE() {
  const es = new EventSource('/events');
  const dot = document.getElementById('dot');
  const txt = document.getElementById('liveText');
  es.onopen = () => { dot.classList.remove('off'); txt.textContent = '实时热更新中'; };
  es.onmessage = (ev) => {
    try { state.data = JSON.parse(ev.data); render(); } catch {}
  };
  es.onerror = () => {
    dot.classList.add('off');
    txt.textContent = '重连中...';
  };
}

fetchOnce();
connectSSE();
setInterval(() => {
  if (state.data && state.data.summary.runningToday > 0) render();
}, 1000);
</script>
</body>
</html>`;
}

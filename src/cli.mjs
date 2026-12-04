/**
 * agent-board CLI Core v0.1 — zero-dep BOARD/FEEDBACK helpers.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendFeedbackRow,
  formatBoardSummary,
  parseBoard,
  parseOpenFeedback
} from './board.mjs';
import { ensureDashboardRunning } from './auto-serve.mjs';
import { claimNextTask } from './claim.mjs';
import { detectConflicts } from './conflict.mjs';
import { appendEvent } from './events.mjs';
import {
  classifyReady,
  computeWaves,
  formatReadySummary,
  loadLeases,
  resolveLocksDir,
  withLeaseOverlay
} from './schedule.mjs';

function scheduleFromBoard(parsed, cwd, boardPath) {
  const absBoard = path.resolve(cwd, boardPath);
  const leases = loadLeases(resolveLocksDir(path.dirname(absBoard)));
  const rows = withLeaseOverlay(parsed.rows, leases);
  return {
    rows,
    ...classifyReady(rows),
    ...computeWaves(rows)
  };
}

const REPORT_EVENTS = new Set(['dispatched', 'claimed', 'submitted', 'merged']);

const USAGE = `agent-board — zero-dep multi-agent BOARD helper (Core v0.1)

Usage:
  agent-board init [--dir <path>] [--force]
  agent-board check [--board <path>] [--feedback <path>] [--json]
  agent-board ready [--board <path>] [--json]   # claimable vs blocked + WAVE0..N
  agent-board conflict --files <a,b> [--board <path>]
  agent-board feedback --task <id> --agent <name> --cat <cat> --msg <msg> [--suggest <text>] [--feedback <path>]
  agent-board serve [--port <4310>] [--host <127.0.0.1>] [--board <path>]
  agent-board claim --agent <name> [--session <id>] [--task <ID>] [--board <path>] [--json]
  agent-board report --task <ID> --event <dispatched|claimed|submitted|merged> [--agent <name>] [--events <path>]
  agent-board --help | -h

Depends notes (BOARD 备注): depends:POCKET-10C 或 depends:10A+10B+10C（短 id 可唯一后缀解析）
Claim skips READY rows until depends are DONE, and skips Allowed Files overlapping CLAIMED.
`;

const DEFAULT_CONFIG = {
  version: 1,
  verifyCmd: 'bash scripts/verify-all.sh',
  hooks: {
    preDispatch: '',
    verifyCmd: 'bash scripts/verify-all.sh',
    postWave: ''
  }
};

const DEFAULT_BOARD = `# BOARD

| Task ID | Status | Branch | Card | Allowed Files | Agent | SHA | Note |
| --- | --- | --- | --- | --- | --- | --- | --- |
`;

const DEFAULT_FEEDBACK = `# FEEDBACK

| 日期时间 | Task ID | Agent | 分类 | 踩坑 / 问题描述 | 建议优化 | 状态 / 主架构师处理 |
| --- | --- | --- | --- | --- | --- | --- |
`;

const DEFAULT_WORKER_SKILL = `# WORKER-SKILL

1. Claim the first READY task whose Allowed Files do not conflict.
2. Keep edits inside Allowed Files; do not weaken red tests.
3. Run verify, commit on the task branch, mark IN_REVIEW with SHA.
4. Do not author or rewrite the parent spec. Stop and hand contract changes to the architect.
`;

function loadPackDoc(name) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return fs.readFileSync(path.join(here, '../docs', name), 'utf8');
}

function writeOut(stream, text) {
  const s = String(text);
  if (stream?.write) stream.write(s.endsWith('\n') ? s : `${s}\n`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const flags = {};
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') {
      flags.help = true;
      continue;
    }
    if (a === '--force') {
      flags.force = true;
      continue;
    }
    if (a === '--json') {
      flags.json = true;
      continue;
    }
    if (a.startsWith('--') && i + 1 < args.length && !args[i + 1].startsWith('--')) {
      flags[a.slice(2)] = args[++i];
      continue;
    }
    if (a.startsWith('--')) {
      flags[a.slice(2)] = true;
      continue;
    }
    positionals.push(a);
  }
  return { command: positionals[0] ?? null, flags, positionals };
}

function writeIfMissing(filePath, contents, force) {
  if (!force && fs.existsSync(filePath)) return false;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents, 'utf8');
  return true;
}

function resolvePath(cwd, maybe, fallback) {
  if (maybe) return path.resolve(cwd, maybe);
  return path.resolve(cwd, fallback);
}

async function cmdInit(flags, cwd, stdout) {
  const root = path.resolve(cwd, flags.dir ?? '.');
  const force = Boolean(flags.force);
  writeIfMissing(path.join(root, 'BOARD.md'), DEFAULT_BOARD, force);
  writeIfMissing(path.join(root, 'FEEDBACK.md'), DEFAULT_FEEDBACK, force);
  writeIfMissing(path.join(root, 'WORKER-SKILL.md'), DEFAULT_WORKER_SKILL, force);
  writeIfMissing(path.join(root, 'ARCHITECT-SKILL.md'), loadPackDoc('ARCHITECT-SKILL.md'), force);
  writeIfMissing(path.join(root, 'SPEC-TEMPLATE.md'), loadPackDoc('SPEC-TEMPLATE.md'), force);
  writeIfMissing(
    path.join(root, '.agent-board', 'config.json'),
    `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`,
    force
  );
  writeOut(stdout, `initialized agent-board scaffold in ${root}`);
  return 0;
}

async function cmdCheck(flags, cwd, stdout, stderr) {
  const boardPath = resolvePath(cwd, flags.board, 'BOARD.md');
  const feedbackPath = resolvePath(cwd, flags.feedback, 'FEEDBACK.md');
  if (!fs.existsSync(boardPath)) {
    writeOut(stderr, `board not found: ${boardPath}`);
    return 2;
  }
  const boardMd = fs.readFileSync(boardPath, 'utf8');
  const parsed = parseBoard(boardMd);
  const feedbackMd = fs.existsSync(feedbackPath)
    ? fs.readFileSync(feedbackPath, 'utf8')
    : '';
  const openFeedback = feedbackMd ? parseOpenFeedback(feedbackMd) : [];
  const inReview = parsed.rows.filter((r) => r.status === 'IN_REVIEW').map((r) => r.id);

  const schedule = scheduleFromBoard(parsed, cwd, boardPath);
  const overlayParsed = { rows: schedule.rows };

  if (flags.json) {
    writeOut(
      stdout,
      JSON.stringify(
        {
          counts: parsed.counts,
          inReview,
          openFeedback,
          schedule,
          summary: formatBoardSummary(parsed),
          ready: formatReadySummary(overlayParsed)
        },
        null,
        2
      )
    );
    return 0;
  }

  writeOut(stdout, formatBoardSummary(parsed));
  writeOut(stdout, formatReadySummary(overlayParsed));
  writeOut(stdout, `OPEN_FEEDBACK: ${openFeedback.length}`);
  return 0;
}

function cmdReady(flags, cwd, stdout, stderr) {
  let boardPath = resolvePath(cwd, flags.board, 'spec/tasks/BOARD.md');
  if (!fs.existsSync(boardPath) && !flags.board) {
    const alt = path.resolve(cwd, 'BOARD.md');
    if (fs.existsSync(alt)) boardPath = alt;
  }
  if (!fs.existsSync(boardPath)) {
    writeOut(stderr, `board not found: ${boardPath}`);
    return 2;
  }
  const parsed = parseBoard(fs.readFileSync(boardPath, 'utf8'));
  const schedule = scheduleFromBoard(parsed, cwd, boardPath);
  if (flags.json) {
    writeOut(stdout, JSON.stringify(schedule, null, 2));
    return 0;
  }
  writeOut(stdout, formatReadySummary({ rows: schedule.rows }));
  return 0;
}

async function cmdConflict(flags, cwd, stdout, stderr) {
  if (!flags.files || flags.files === true) {
    writeOut(stderr, 'conflict requires --files <a,b>');
    return 2;
  }
  const boardPath = resolvePath(cwd, flags.board, 'BOARD.md');
  if (!fs.existsSync(boardPath)) {
    writeOut(stderr, `board not found: ${boardPath}`);
    return 2;
  }
  const files = String(flags.files)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const parsed = parseBoard(fs.readFileSync(boardPath, 'utf8'));
  const conflicts = detectConflicts(parsed.rows, files);
  if (!conflicts.length) {
    writeOut(stdout, 'no conflicts');
    return 0;
  }
  for (const c of conflicts) {
    const pairs = c.overlaps
      .map((o) => `${o.candidate} ↔ ${o.allowed}`)
      .join('; ');
    writeOut(stdout, `conflict ${c.taskId}: ${pairs}`);
  }
  return 1;
}

async function cmdFeedback(flags, cwd, stdout, stderr) {
  const required = ['task', 'agent', 'cat', 'msg'];
  for (const key of required) {
    if (!flags[key] || flags[key] === true) {
      writeOut(stderr, `feedback requires --${key}`);
      return 2;
    }
  }
  const feedbackPath = resolvePath(cwd, flags.feedback, 'FEEDBACK.md');
  if (!fs.existsSync(feedbackPath)) {
    writeOut(stderr, `feedback not found: ${feedbackPath}`);
    return 2;
  }
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const when = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const prev = fs.readFileSync(feedbackPath, 'utf8');
  const next = appendFeedbackRow(prev, {
    date: when,
    taskId: String(flags.task),
    agent: String(flags.agent),
    category: String(flags.cat),
    problem: String(flags.msg),
    suggestion: flags.suggest && flags.suggest !== true ? String(flags.suggest) : ''
  });
  fs.writeFileSync(feedbackPath, next, 'utf8');
  writeOut(stdout, `appended OPEN feedback for ${flags.task}`);
  return 0;
}

async function cmdServe(flags, cwd, stdout, stderr, io) {
  const host = flags.host && flags.host !== true ? String(flags.host) : '127.0.0.1';
  const portRaw = flags.port === undefined || flags.port === true ? '4310' : String(flags.port);
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    writeOut(stderr, `invalid port: ${portRaw}`);
    return 2;
  }
  const boardPath = flags.board && flags.board !== true ? String(flags.board) : 'spec/tasks/BOARD.md';
  const createServer =
    io.createDashboardServer ??
    (await import('./dashboard-server.mjs')).createDashboardServer;
  const server = createServer({ repoRoot: cwd, boardPath });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      writeOut(stdout, `http://${host}:${addr && typeof addr === 'object' ? addr.port : port}`);
      resolve();
    });
  });
  if (typeof io.onServerReady === 'function') {
    try { await io.onServerReady(server); }
    finally { await new Promise((r) => server.close(() => r())); }
    return 0;
  }
  await new Promise((resolve) => server.on('close', resolve));
  return 0;
}

/** @param {string[]} argv @param {object} [io] @returns {Promise<number>} */
export async function runCli(argv, io = {}) {
  const cwd = io.cwd ?? process.cwd();
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const { command, flags } = parseArgs(argv);

  if (flags.help || command === 'help') {
    writeOut(stdout, USAGE);
    return 0;
  }
  if (!command) {
    writeOut(stderr, 'missing command');
    writeOut(stderr, USAGE);
    return 2;
  }

  switch (command) {
    case 'init':
      return cmdInit(flags, cwd, stdout);
    case 'check':
      return cmdCheck(flags, cwd, stdout, stderr);
    case 'ready':
      return cmdReady(flags, cwd, stdout, stderr);
    case 'conflict':
      return cmdConflict(flags, cwd, stdout, stderr);
    case 'feedback':
      return cmdFeedback(flags, cwd, stdout, stderr);
    case 'serve':
      return cmdServe(flags, cwd, stdout, stderr, io);
    case 'claim':
      return cmdClaim(flags, cwd, stdout, stderr);
    case 'report':
      return cmdReport(flags, cwd, stdout, stderr);
    default:
      writeOut(stderr, `unknown command: ${command}`);
      return 2;
  }
}

async function cmdClaim(flags, cwd, stdout, stderr) {
  const agent = typeof flags.agent === 'string' ? flags.agent.trim() : '';
  if (!agent) {
    writeOut(stderr, 'missing --agent');
    return 2;
  }
  const boardPath = resolvePath(cwd, flags.board, 'spec/tasks/BOARD.md');
  const taskId = typeof flags.task === 'string' ? flags.task.trim() : null;
  const session = typeof flags.session === 'string' ? flags.session.trim() : null;
  const res = await claimNextTask({ cwd, boardPath, agent, session, taskId });
  const shouldAutoServe =
    res.ok &&
    !flags['no-open'] &&
    process.env.AGENT_BOARD_NO_AUTO_OPEN !== '1' &&
    process.env.NODE_ENV !== 'test';
  if (shouldAutoServe) {
    await ensureDashboardRunning({ cwd, boardPath }).catch(() => {});
  }
  if (flags.json) {
    writeOut(stdout, JSON.stringify(res));
    return 0;
  }
  if (!res.ok) {
    if (res.reason === 'WAITING_ON') {
      writeOut(stdout, `WAITING_ON ${res.waitingOn.join(',')} task=${res.taskId}`);
    } else if (res.reason === 'FILE_OVERLAP') {
      writeOut(stdout, `FILE_OVERLAP ${res.fileBlockers.join(',')} task=${res.taskId}`);
    } else {
      writeOut(stdout, res.reason);
    }
    return 0;
  }
  writeOut(stdout, `CLAIMED ${res.task.id} branch=${res.task.branch} card=${res.task.card}`);
  return 0;
}

function cmdReport(flags, cwd, stdout, stderr) {
  const task = typeof flags.task === 'string' ? flags.task.trim() : '';
  const event = typeof flags.event === 'string' ? flags.event.trim() : '';
  if (!task) {
    writeOut(stderr, 'missing --task');
    return 2;
  }
  if (!REPORT_EVENTS.has(event)) {
    writeOut(stderr, `invalid --event (want dispatched|claimed|submitted|merged)`);
    return 2;
  }
  const eventsPath = resolvePath(cwd, flags.events, '.agent-board/events.jsonl');
  const agent = typeof flags.agent === 'string' ? flags.agent : undefined;
  appendEvent(eventsPath, { taskId: task, event, agent });
  writeOut(stdout, `reported ${event} for ${task}`);
  return 0;
}

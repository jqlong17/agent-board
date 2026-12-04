import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runCli } from '../src/cli.mjs';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-cli-'));
}

function captureIo() {
  const stdout = { chunks: [], write(s) { this.chunks.push(String(s)); } };
  const stderr = { chunks: [], write(s) { this.chunks.push(String(s)); } };
  return {
    stdout,
    stderr,
    out: () => stdout.chunks.join(''),
    err: () => stderr.chunks.join('')
  };
}

const SAMPLE_BOARD = `| Task ID | Status | Branch | Card | Allowed Files | Agent | SHA | Note |
| --- | --- | --- | --- | --- | --- | --- | --- |
| \`A-01\` | \`DONE\` | \`worker/a\` | [a](a.md) | \`src/a.mjs\` | Agent | \`abc\` | done |
| \`B-02\` | \`READY\` | \`worker/b\` | [b](b.md) | \`src/rpc/dispatch.mjs\` | — | — | ready |
| \`C-03\` | \`CLAIMED\` | \`worker/c\` | [c](c.md) | \`src/{foo,bar}.rs\` | Cursor | — | claimed |
| \`D-04\` | \`IN_REVIEW\` | \`worker/d\` | [d](d.md) | \`apps/App.swift\` | Cursor | \`def\` | review |
`;

const SAMPLE_FEEDBACK = `# FEEDBACK

| 日期时间 | Task ID | Agent | 分类 | 踩坑 / 问题描述 | 建议优化 | 状态 / 主架构师处理 |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-04 10:00 | \`A-01\` | Agent | 脚本 | old | fix | \`RESOLVED\` · done |
`;

test('help exits 0 with usage', async () => {
  const io = captureIo();
  const code = await runCli(['node', 'agent-board', '--help'], {
    cwd: process.cwd(),
    stdout: io.stdout,
    stderr: io.stderr
  });
  assert.equal(code, 0);
  assert.match(io.out(), /init|check|conflict|feedback|serve/i);
});

test('serve rejects invalid port with exit 2', async () => {
  const io = captureIo();
  const code = await runCli(['node', 'agent-board', 'serve', '--port', 'nope'], {
    cwd: process.cwd(),
    stdout: io.stdout,
    stderr: io.stderr
  });
  assert.equal(code, 2);
  assert.match(io.err(), /invalid port/i);
});

test('serve --port 0 starts and answers GET /api/board then closes', async () => {
  const dir = tmpDir();
  const boardPath = path.join(dir, 'BOARD.md');
  fs.writeFileSync(boardPath, SAMPLE_BOARD, 'utf8');
  const io = captureIo();
  let hit = false;
  const code = await runCli(
    ['node', 'agent-board', 'serve', '--port', '0', '--board', 'BOARD.md', '--host', '127.0.0.1'],
    {
      cwd: dir,
      stdout: io.stdout,
      stderr: io.stderr,
      async onServerReady(server) {
        const addr = server.address();
        assert.ok(addr && typeof addr === 'object');
        const url = `http://127.0.0.1:${addr.port}/api/board`;
        const res = await fetch(url);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.ok(body);
        hit = true;
      }
    }
  );
  assert.equal(code, 0);
  assert.equal(hit, true);
  assert.match(io.out(), /http:\/\/127\.0\.0\.1:\d+/);
});

test('unknown command exits 2', async () => {
  const io = captureIo();
  const code = await runCli(['node', 'agent-board', 'nope'], {
    cwd: process.cwd(),
    stdout: io.stdout,
    stderr: io.stderr
  });
  assert.equal(code, 2);
  assert.match(io.err(), /unknown|nope/i);
});

test('init creates scaffold without overwriting unless --force', async () => {
  const dir = tmpDir();
  const io = captureIo();
  const code = await runCli(['node', 'agent-board', 'init', '--dir', dir], {
    cwd: process.cwd(),
    stdout: io.stdout,
    stderr: io.stderr
  });
  assert.equal(code, 0);
  const board = path.join(dir, 'BOARD.md');
  const feedback = path.join(dir, 'FEEDBACK.md');
  const skill = path.join(dir, 'WORKER-SKILL.md');
  const specTemplate = path.join(dir, 'SPEC-TEMPLATE.md');
  const architectSkill = path.join(dir, 'ARCHITECT-SKILL.md');
  const cfg = path.join(dir, '.agent-board', 'config.json');
  assert.ok(fs.existsSync(board));
  assert.ok(fs.existsSync(feedback));
  assert.ok(fs.existsSync(skill));
  assert.ok(fs.existsSync(cfg));
  assert.match(fs.readFileSync(specTemplate, 'utf8'), /可选/);
  assert.match(fs.readFileSync(architectSkill, 'utf8'), /Allowed Files/);
  const config = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  assert.ok(config.hooks);
  assert.equal(typeof config.hooks.preDispatch, 'string');
  assert.equal(typeof config.hooks.verifyCmd, 'string');
  assert.equal(typeof config.hooks.postWave, 'string');

  fs.writeFileSync(board, 'KEEP', 'utf8');
  fs.writeFileSync(specTemplate, 'OWN-SPEC', 'utf8');
  fs.writeFileSync(architectSkill, 'OWN-SKILL', 'utf8');
  const io2 = captureIo();
  const code2 = await runCli(['node', 'agent-board', 'init', '--dir', dir], {
    cwd: process.cwd(),
    stdout: io2.stdout,
    stderr: io2.stderr
  });
  assert.equal(code2, 0);
  assert.equal(fs.readFileSync(board, 'utf8'), 'KEEP');
  assert.equal(fs.readFileSync(specTemplate, 'utf8'), 'OWN-SPEC');
  assert.equal(fs.readFileSync(architectSkill, 'utf8'), 'OWN-SKILL');

  const io3 = captureIo();
  const code3 = await runCli(['node', 'agent-board', 'init', '--dir', dir, '--force'], {
    cwd: process.cwd(),
    stdout: io3.stdout,
    stderr: io3.stderr
  });
  assert.equal(code3, 0);
  assert.notEqual(fs.readFileSync(board, 'utf8'), 'KEEP');
});

test('check prints compact summary and --json payload', async () => {
  const dir = tmpDir();
  const boardPath = path.join(dir, 'BOARD.md');
  const feedbackPath = path.join(dir, 'FEEDBACK.md');
  fs.writeFileSync(boardPath, SAMPLE_BOARD, 'utf8');
  fs.writeFileSync(feedbackPath, SAMPLE_FEEDBACK, 'utf8');

  const io = captureIo();
  const code = await runCli(
    ['node', 'agent-board', 'check', '--board', boardPath, '--feedback', feedbackPath],
    { cwd: dir, stdout: io.stdout, stderr: io.stderr }
  );
  assert.equal(code, 0);
  assert.match(io.out(), /BOARD 1D\/1R\/1C\/1Y/);
  assert.match(io.out(), /IN_REVIEW:\s*D-04/);

  const ioJson = captureIo();
  const codeJson = await runCli(
    [
      'node',
      'agent-board',
      'check',
      '--board',
      boardPath,
      '--feedback',
      feedbackPath,
      '--json'
    ],
    { cwd: dir, stdout: ioJson.stdout, stderr: ioJson.stderr }
  );
  assert.equal(codeJson, 0);
  const payload = JSON.parse(ioJson.out());
  assert.equal(payload.counts.READY, 1);
  assert.deepEqual(payload.inReview, ['D-04']);
  assert.equal(payload.openFeedback.length, 0);
});

test('conflict exits 0 when clear and 1 when overlapping', async () => {
  const dir = tmpDir();
  const boardPath = path.join(dir, 'BOARD.md');
  fs.writeFileSync(boardPath, SAMPLE_BOARD, 'utf8');

  const ioOk = captureIo();
  const codeOk = await runCli(
    ['node', 'agent-board', 'conflict', '--files', 'src/z.mjs', '--board', boardPath],
    { cwd: dir, stdout: ioOk.stdout, stderr: ioOk.stderr }
  );
  assert.equal(codeOk, 0);

  const ioBad = captureIo();
  const codeBad = await runCli(
    [
      'node',
      'agent-board',
      'conflict',
      '--files',
      'src/rpc/dispatch.mjs,src/foo.rs',
      '--board',
      boardPath
    ],
    { cwd: dir, stdout: ioBad.stdout, stderr: ioBad.stderr }
  );
  assert.equal(codeBad, 1);
  assert.match(ioBad.out() + ioBad.err(), /B-02|C-03/);
});

test('feedback appends OPEN row', async () => {
  const dir = tmpDir();
  const feedbackPath = path.join(dir, 'FEEDBACK.md');
  fs.writeFileSync(feedbackPath, SAMPLE_FEEDBACK, 'utf8');

  const io = captureIo();
  const code = await runCli(
    [
      'node',
      'agent-board',
      'feedback',
      '--task',
      'TOOL-02',
      '--agent',
      'Cursor Composer',
      '--cat',
      '流程',
      '--msg',
      'need cli',
      '--suggest',
      'ship bin',
      '--feedback',
      feedbackPath
    ],
    { cwd: dir, stdout: io.stdout, stderr: io.stderr }
  );
  assert.equal(code, 0);
  const md = fs.readFileSync(feedbackPath, 'utf8');
  assert.match(md, /TOOL-02/);
  assert.match(md, /`OPEN`/);
  assert.match(md, /need cli/);
});

test('report writes JSONL and exits 0', async () => {
  const dir = tmpDir();
  const io = captureIo();
  const code = await runCli(
    ['node', 'agent-board', 'report', '--task', 'T-1', '--event', 'claimed', '--agent', 'Cursor'],
    { cwd: dir, stdout: io.stdout, stderr: io.stderr }
  );
  assert.equal(code, 0);
  assert.match(io.out(), /reported claimed for T-1/);
  const eventsPath = path.join(dir, '.agent-board', 'events.jsonl');
  const lines = fs.readFileSync(eventsPath, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  const row = JSON.parse(lines[0]);
  assert.equal(row.taskId, 'T-1');
  assert.equal(row.event, 'claimed');
  assert.equal(row.agent, 'Cursor');
});

test('report rejects invalid event with exit 2', async () => {
  const io = captureIo();
  const code = await runCli(
    ['node', 'agent-board', 'report', '--task', 'T-1', '--event', 'nope'],
    { cwd: tmpDir(), stdout: io.stdout, stderr: io.stderr }
  );
  assert.equal(code, 2);
  assert.match(io.err(), /invalid --event/i);
});

test('help lists report', async () => {
  const io = captureIo();
  const code = await runCli(['node', 'agent-board', '--help'], {
    cwd: process.cwd(),
    stdout: io.stdout,
    stderr: io.stderr
  });
  assert.equal(code, 0);
  assert.match(io.out(), /report/i);
});

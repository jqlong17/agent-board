/**
 * Idempotent dashboard auto-launcher for `agent-board claim`.
 * If the dashboard port is already listening, does nothing (never opens duplicate tabs).
 * Uses an atomic lock file so concurrent workers only launch the dashboard once.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'dashboard-server.mjs');

export function isPortOpen(host, port, timeoutMs = 250) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    const done = (ok) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
  });
}

function openUrlInBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.unref();
  } catch {}
}

export async function ensureDashboardRunning({
  cwd,
  boardPath = 'spec/tasks/BOARD.md',
  host = '127.0.0.1',
  port = Number(process.env.AGENT_BOARD_PORT || 4310),
  openBrowser = true,
  lockDir = '.agent-board'
}) {
  const url = `http://${host}:${port}`;
  if (await isPortOpen(host, port)) {
    return { started: false, alreadyRunning: true, url };
  }

  const absLockDir = path.resolve(cwd, lockDir);
  const lockFile = path.join(absLockDir, 'serve.lock');
  fs.mkdirSync(absLockDir, { recursive: true });

  let locked = false;
  try {
    const fd = fs.openSync(lockFile, 'wx');
    fs.writeFileSync(fd, `${process.pid}\n`);
    fs.closeSync(fd);
    locked = true;
  } catch {
    return { started: false, alreadyRunning: true, url };
  }

  try {
    if (await isPortOpen(host, port)) {
      return { started: false, alreadyRunning: true, url };
    }
    const child = spawn(process.execPath, [SERVER_SCRIPT], {
      cwd,
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        AGENT_BOARD_PORT: String(port),
        AGENT_BOARD_ROOT: cwd,
        AGENT_BOARD_FILE: boardPath
      }
    });
    child.unref();

    for (let i = 0; i < 15; i++) {
      if (await isPortOpen(host, port, 120)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    if (openBrowser) openUrlInBrowser(url);
    return { started: true, alreadyRunning: false, url };
  } finally {
    if (locked) {
      try { fs.unlinkSync(lockFile); } catch {}
    }
  }
}

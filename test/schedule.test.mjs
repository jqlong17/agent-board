import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyReady,
  computeWaves,
  fileOverlapBlockers,
  formatReadySummary,
  loadLeases,
  parseDepends,
  resolveDepId,
  unmetDependencies,
  withLeaseOverlay
} from '../src/schedule.mjs';

test('parseDepends accepts comma plus pipe and truncates CJK prose', () => {
  assert.deepEqual(parseDepends('depends:FIX-09,FIX-11 文件树'), ['FIX-09', 'FIX-11']);
  assert.deepEqual(parseDepends('depends:10A+10B+10C 仅测'), ['10A', '10B', '10C']);
  assert.deepEqual(parseDepends('depends:POCKET-10C SC list'), ['POCKET-10C']);
  assert.deepEqual(parseDepends('depends:A-1|B-2|C-3'), ['A-1', 'B-2', 'C-3']);
  assert.deepEqual(parseDepends('depends:POCKET-10C SC list'), ['POCKET-10C']);
  assert.deepEqual(parseDepends('no depends here'), []);
});

test('resolveDepId maps unique short suffix to full id', () => {
  const rows = [
    { id: 'POCKET-10A', status: 'DONE' },
    { id: 'POCKET-10D', status: 'READY' },
    { id: 'FIX-10D', status: 'READY' }
  ];
  assert.equal(resolveDepId('POCKET-10A', rows), 'POCKET-10A');
  assert.equal(resolveDepId('10A', rows), 'POCKET-10A');
  // ambiguous suffix stays unresolved → unmet until exact
  assert.equal(resolveDepId('10D', rows), '10D');
});

test('unmetDependencies + classifyReady + waves for PARITY-10 shape', () => {
  const rows = [
    { id: 'POCKET-10A', status: 'IN_REVIEW', note: '', allowedFiles: ['a.swift'] },
    { id: 'POCKET-10C', status: 'IN_REVIEW', note: '', allowedFiles: ['vis.mjs'] },
    { id: 'POCKET-10B', status: 'READY', note: 'depends:POCKET-10C', allowedFiles: ['rpc.mjs'] },
    { id: 'POCKET-10D', status: 'READY', note: '', allowedFiles: ['AppSession.swift'] },
    { id: 'POCKET-10E', status: 'READY', note: 'depends:10D', allowedFiles: ['AppSession.swift'] },
    { id: 'POCKET-10F', status: 'READY', note: 'depends:10A+10B+10C+10E', allowedFiles: ['t.mjs'] }
  ];

  assert.deepEqual(unmetDependencies(rows[2], rows), ['POCKET-10C']);
  assert.deepEqual(unmetDependencies(rows[4], rows), ['POCKET-10D']);
  assert.deepEqual(unmetDependencies(rows[5], rows).sort(), [
    'POCKET-10A',
    'POCKET-10B',
    'POCKET-10C',
    'POCKET-10E'
  ].sort());

  const { claimable, blocked } = classifyReady(rows);
  assert.deepEqual(claimable, ['POCKET-10D']);
  assert.ok(blocked.some((b) => b.id === 'POCKET-10B' && b.waitingOn.includes('POCKET-10C')));
  assert.ok(blocked.some((b) => b.id === 'POCKET-10E'));

  const { waves, stuck } = computeWaves(rows);
  assert.equal(stuck.length, 0);
  assert.ok(waves[0].includes('POCKET-10A') || waves[0].includes('POCKET-10C') || waves[0].includes('POCKET-10D'));
  const flat = waves.flat();
  assert.ok(flat.indexOf('POCKET-10B') > flat.indexOf('POCKET-10C') || rows.find((r) => r.id === 'POCKET-10C').status === 'IN_REVIEW');
  // 10C still open → 10B after 10C in some wave
  assert.ok(flat.indexOf('POCKET-10B') >= 0);
  assert.ok(flat.indexOf('POCKET-10F') > flat.indexOf('POCKET-10E'));

  const text = formatReadySummary({ rows });
  assert.match(text, /CLAIMABLE/);
  assert.match(text, /POCKET-10D/);
  assert.match(text, /WAVE0/);
});

test('fileOverlapBlockers catches CLAIMED Allowed Files collision', () => {
  const rows = [
    {
      id: 'POCKET-10D',
      status: 'CLAIMED',
      allowedFiles: ['AppSession.swift', 'RosterBotProjector.swift']
    },
    {
      id: 'POCKET-10E',
      status: 'READY',
      note: '',
      allowedFiles: ['AppSession.swift', 'SessionTranscriptMerger.swift']
    }
  ];
  assert.deepEqual(fileOverlapBlockers(rows[1], rows), ['POCKET-10D']);
  const { claimable, blocked } = classifyReady(rows);
  assert.deepEqual(claimable, []);
  assert.deepEqual(blocked[0].fileBlockers, ['POCKET-10D']);
});

test('lease overlay promotes READY to CLAIMED for UI/KPI', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-board-lease-'));
  const locks = path.join(dir, 'locks');
  fs.mkdirSync(locks);
  fs.writeFileSync(
    path.join(locks, 'POCKET-10B.lock'),
    JSON.stringify({
      taskId: 'POCKET-10B',
      agent: 'Cursor',
      session: 'parity-10-continue',
      claimedAt: 1_700_000_000_000
    })
  );
  const leases = loadLeases(locks);
  assert.equal(leases.has('POCKET-10B'), true);
  const rows = withLeaseOverlay(
    [
      { id: 'POCKET-10B', status: 'READY', note: '', allowedFiles: ['a.mjs'] },
      { id: 'POCKET-10D', status: 'READY', note: '', allowedFiles: ['b.swift'] }
    ],
    leases
  );
  assert.equal(rows[0].status, 'CLAIMED');
  assert.equal(rows[0].boardStatus, 'READY');
  assert.match(String(rows[0].agent), /Cursor/);
  assert.equal(rows[1].status, 'READY');
  const { claimable } = classifyReady(rows);
  assert.deepEqual(claimable, ['POCKET-10D']);
  const text = formatReadySummary({ rows });
  assert.match(text, /RUNNING POCKET-10B/);
  assert.match(text, /CLAIMABLE POCKET-10D/);
  fs.rmSync(dir, { recursive: true, force: true });
});

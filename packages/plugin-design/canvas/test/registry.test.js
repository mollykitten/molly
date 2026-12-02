// The registry of live canvases is one file shared by every opencode process
// that has the plugin loaded.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { readRegistry, updateRegistry } from '../src/registry.js';
import { makeTmp } from './fixtures-plugin/helpers.js';

const entry = (over = {}) => ({
  directory: '/p', canvasId: 'A'.repeat(22), sessionID: null, port: 4000, token: 't'.repeat(43), ...over,
});
const MODULE = new URL('../src/registry.js', import.meta.url).href;

/**
 * Adds `count` canvases of its own, once the starting gun file appears. With a
 * `dead` pid, first leaves that process's lock behind whenever none is held —
 * as if a holder had just crashed.
 */
const WRITER = `
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
const [module, stateDir, base, name, count, dead] = process.argv.slice(1);
const { updateRegistry } = await import(module);
while (!existsSync(base + '/go')) await new Promise((r) => setTimeout(r, 2));
for (let i = 0; i < Number(count); i++) {
  const root = base + '/' + name + '-' + i;
  mkdirSync(root);
  if (dead) {
    try { writeFileSync(stateDir + '/registry.json.lock', dead + ':crashed', { flag: 'wx' }); } catch {}
  }
  updateRegistry(stateDir, (r) => { r[root] = ${JSON.stringify(entry())}; });
}
`;

async function writers(processes, count, extra = []) {
  const stateDir = makeTmp('state');
  const base = makeTmp('roots');
  const done = Array.from({ length: processes }, (_, i) => new Promise((resolve) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', WRITER, MODULE, stateDir, base, `w${i}`, String(count), ...extra], {
      stdio: ['ignore', 'inherit', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolve({ code, stderr }));
  }));
  await new Promise((r) => setTimeout(r, 300));
  writeFileSync(join(base, 'go'), '');
  for (const result of await Promise.all(done)) assert.equal(result.code, 0, result.stderr.slice(0, 600));
  assert.equal(Object.keys(readRegistry(stateDir)).length, processes * count);
  // a writer may plant one last dead lock only before its own update, which takes it away
  assert.deepEqual(readdirSync(stateDir), ['registry.json'], 'no lock or temporary file is left');
}

// Child processes: a loaded machine starts them slowly, so these get more than bun's default 5 s.
const SLOW = { timeout: 30000 };

test('registry: processes writing at the same time keep each other\'s entries', SLOW, () => writers(6, 40));

test('registry: the same while holders keep dying with the lock', SLOW, () => {
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  return writers(10, 60, [String(dead)]);
});

test('registry: a reaper that died halfway does not block the others for good', () => {
  const stateDir = makeTmp('state');
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(join(stateDir, 'registry.json.lock'), `${dead}:abc`);
  writeFileSync(join(stateDir, 'registry.json.lock.reap'), `${dead}:def`);
  updateRegistry(stateDir, () => {}, { waitMs: 500 });
  assert.deepEqual(readdirSync(stateDir), ['registry.json']);
});

test('registry: a stale lock that cannot be removed ends in an error, not in a loop', (t) => {
  const stateDir = makeTmp('state');
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(join(stateDir, 'registry.json.lock'), `${dead}:abc`);
  chmodSync(stateDir, 0o500);
  t.after(() => chmodSync(stateDir, 0o700));
  // in a child: a loop that never looks at the clock would hang the whole run
  const script = `const { updateRegistry } = await import(${JSON.stringify(MODULE)});
    try { updateRegistry(${JSON.stringify(stateDir)}, () => {}, { waitMs: 200 }); } catch (e) { process.stdout.write(e.message); }`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { timeout: 5000, encoding: 'utf8' });
  assert.equal(run.signal, null, 'it gave up by itself');
  assert.match(run.stdout, /registry\.json\.lock/);
});

test('registry: entries whose folder is gone are removed on the next write', () => {
  const stateDir = makeTmp('state');
  const [kept, removed] = [makeTmp('kept'), makeTmp('removed')];
  updateRegistry(stateDir, (r) => {
    r[kept] = entry();
    r[removed] = entry();
  });
  rmSync(removed, { recursive: true });
  updateRegistry(stateDir, () => {});
  assert.deepEqual(Object.keys(readRegistry(stateDir)), [kept]);
});

test('registry: a broken file is backed up under its own name every time', () => {
  const stateDir = makeTmp('state');
  const file = join(stateDir, 'registry.json');
  const backups = () => readdirSync(stateDir).filter((n) => n.startsWith('registry.json.broken-')).sort();
  for (const [i, text] of ['{ nope', '[1, 2]', '"text"'].entries()) {
    writeFileSync(file, text);
    updateRegistry(stateDir, () => {});
    assert.equal(backups().length, i + 1, text);
  }
  assert.deepEqual(backups().map((n) => readFileSync(join(stateDir, n), 'utf8')).sort(), ['"text"', '[1, 2]', '{ nope']);
  assert.match(backups()[0], /^registry\.json\.broken-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[0-9a-f]+$/);
});

test('registry: a lock left by a dead process, or an old one, is taken away', () => {
  const stateDir = makeTmp('state');
  const root = makeTmp('root');
  const lock = join(stateDir, 'registry.json.lock');
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(lock, `${dead}:abc`);
  updateRegistry(stateDir, (r) => { r[root] = entry(); }, { waitMs: 200 });
  assert.deepEqual(Object.keys(readRegistry(stateDir)), [root]);

  // the holder is alive (this process) but the lock is far older than any update
  writeFileSync(lock, `${process.pid}:abc`);
  const hourAgo = new Date(Date.now() - 3600_000);
  utimesSync(lock, hourAgo, hourAgo);
  updateRegistry(stateDir, () => {}, { waitMs: 200 });
  assert.ok(!existsSync(lock));
});

test('registry: a lock in use is waited for, then reported — nothing is written over it', () => {
  const stateDir = makeTmp('state');
  mkdirSync(stateDir, { recursive: true });
  const lock = join(stateDir, 'registry.json.lock');
  writeFileSync(lock, `${process.pid}:other`);
  const started = Date.now();
  assert.throws(() => updateRegistry(stateDir, () => assert.fail('must not run'), { waitMs: 150 }), /registry\.json\.lock/);
  assert.ok(Date.now() - started >= 150);
  assert.equal(readFileSync(lock, 'utf8'), `${process.pid}:other`);
  assert.ok(!existsSync(join(stateDir, 'registry.json')));
});

test('registry: a failing change releases the lock', () => {
  const stateDir = makeTmp('state');
  assert.throws(() => updateRegistry(stateDir, () => { throw new Error('boom'); }), /boom/);
  assert.ok(!existsSync(join(stateDir, 'registry.json.lock')));
});

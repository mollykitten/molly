// The registry of live canvases (spec §7), shared by every plugin instance:
// root → {directory, canvasId, sessionID, port, token, createdAt, adopted?}. It holds tokens, so it
// is private (0600). Several opencode processes may use it at once: every update
// is a synchronous read-modify-write under a lock file, ending in an atomic
// rename, so readers need no lock.

import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import { sleepSync } from './sleep.js';
import { writeFileAtomic } from './store.js';

const FILE = 'registry.json';
/** An update takes milliseconds: a lock this old belongs to nobody. */
const STALE_MS = 10000;
const WAIT_MS = 5000;

function validEntry(root, e) {
  return (
    isAbsolute(root) &&
    !!e &&
    typeof e === 'object' &&
    typeof e.directory === 'string' &&
    typeof e.canvasId === 'string' &&
    /^[A-Za-z0-9_-]{22}$/.test(e.canvasId) &&
    (e.sessionID === null || typeof e.sessionID === 'string') &&
    Number.isInteger(e.port) && e.port > 0 && e.port < 65536 &&
    typeof e.token === 'string' && e.token.length >= 32
  );
}

/** The usable entries of the file's text, or null when it is not a registry. */
function parse(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  return Object.fromEntries(Object.entries(data).filter(([root, e]) => validEntry(root, e)));
}

const readText = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

/** Every usable entry; a missing or broken file is an empty registry. */
export function readRegistry(stateDir) {
  return parse(readText(join(stateDir, FILE)) ?? '{}') ?? {};
}

/**
 * The other canvases made before `root`, newest first: what a new design should
 * not look like. A canvas that is not registered counts as the newest one. An
 * `adopted` canvas existed before it was registered, and so did one whose entry
 * has no createdAt: both keep their own look, so nothing is returned.
 */
export function earlierCanvases(stateDir, root) {
  const registry = readRegistry(stateDir);
  // an entry from before createdAt only knows when it was last opened
  const made = (e) => String(e.createdAt ?? e.updatedAt ?? '');
  const mine = Object.hasOwn(registry, root) ? registry[root] : null;
  if (mine && (mine.adopted || !mine.createdAt)) return [];
  return Object.entries(registry)
    .filter(([other, e]) => other !== root && (!mine || made(e) < made(mine)))
    .sort(([, a], [, b]) => made(b).localeCompare(made(a)))
    .map(([other]) => other);
}

// --- the lock ----------------------------------------------------------------

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== 'ESRCH';
  }
}

/** The text of a lock file nobody holds any more (its process died, or it is old), else null. */
function staleLock(lock, staleMs) {
  const held = readText(lock);
  if (held === null) return null;
  const pid = Number(/^(\d+):/.exec(held)?.[1]);
  if (pid > 0 && !alive(pid)) return held;
  try {
    return Date.now() - statSync(lock).mtimeMs > staleMs ? held : null;
  } catch {
    return null;
  }
}

const token = () => `${process.pid}:${randomBytes(8).toString('hex')}`;

/** Creates `file` holding `text`; false when somebody else has it. */
function claim(file, text) {
  try {
    writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
    return true;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    return false;
  }
}

const release = (file, mine) => {
  if (readText(file) === mine) rmSync(file, { force: true });
};

/**
 * Removes a stale lock. Only the holder of the second lock file may do it:
 * otherwise a waiter acting on an old reading would remove the lock of whoever
 * got in after the first removal.
 */
function reap(lock, staleMs) {
  if (staleLock(lock, staleMs) === null) return;
  const reaper = `${lock}.reap`;
  const mine = token();
  if (!claim(reaper, mine)) {
    // left by a reaper that died: clear it, the next round reaps
    if (staleLock(reaper, staleMs) !== null) rmSync(reaper, { force: true });
    return;
  }
  try {
    // read again: it may have been removed and taken anew since we looked
    if (staleLock(lock, staleMs) !== null) rmSync(lock, { force: true });
  } finally {
    release(reaper, mine);
  }
}

/** Runs `work(stillMine)` while holding the lock file of `file`. */
function withLock(file, { waitMs, staleMs }, work) {
  const lock = `${file}.lock`;
  const mine = token();
  const deadline = Date.now() + waitMs;
  while (!claim(lock, mine)) {
    reap(lock, staleMs);
    if (Date.now() >= deadline) throw new Error(`${lock} is held by another process — try again`);
    sleepSync(2 + Math.random() * 10);
  }
  try {
    return work(() => readText(lock) === mine);
  } finally {
    release(lock, mine);
  }
}

// --- updates -----------------------------------------------------------------

/** The registry to change. A broken file is kept under a new name, never overwritten. */
function readForUpdate(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw e;
  }
  const registry = parse(text);
  if (registry) return registry;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  renameSync(file, `${file}.broken-${stamp}-${randomBytes(3).toString('hex')}`);
  return {};
}

/** Surely gone — a folder that merely cannot be read right now stays registered. */
function gone(root) {
  try {
    statSync(root);
    return false;
  } catch (e) {
    return e.code === 'ENOENT' || e.code === 'ENOTDIR';
  }
}

/** Applies `change` to a freshly read registry and writes it back. */
export function updateRegistry(stateDir, change, { waitMs = WAIT_MS, staleMs = STALE_MS } = {}) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const file = join(stateDir, FILE);
  return withLock(file, { waitMs, staleMs }, (stillMine) => {
    const registry = readForUpdate(file);
    for (const root of Object.keys(registry)) if (gone(root)) delete registry[root];
    change(registry);
    if (!stillMine()) throw new Error(`${file}.lock was taken over during an update — try again`);
    writeFileAtomic(file, `${JSON.stringify(registry, null, 2)}\n`, 0o600);
    chmodSync(file, 0o600);
    return registry;
  });
}

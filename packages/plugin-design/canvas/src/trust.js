// What this machine wrote, as opposed to what came with a folder. A canvas
// folder may be cloned from anyone's repository, .state/ included, so state
// that carries authority (the canvas id, comments that reach the agent as the
// user's requests, the publication id) is sealed with a key that never leaves
// the private state directory.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { sleepSync } from './sleep.js';

/** Molly's own folder in the user's home; `MOLLY_HOME` moves it. Everything Molly Design keeps outside a project is under it. */
export const mollyHome = () => process.env.MOLLY_HOME || join(homedir(), '.molly');

/** Where Molly Design keeps what is not part of a project: the sealing key, the registry and the demo board. */
export const designHome = () => join(mollyHome(), 'design');

/**
 * Private per-user state: the registry of live canvases and the sealing key. `MOLLY_DESIGN_STATE_DIR` overrides it.
 * It sits beside the demo board, not above it: a canvas folder may never contain or sit in the state folder.
 */
export const defaultStateDir = () => process.env.MOLLY_DESIGN_STATE_DIR || join(designHome(), 'state');

/** Creates the key file unless there is one: the first writer wins. */
function createKey(file) {
  const key = randomBytes(32).toString('hex');
  const options = { flag: 'wx', mode: 0o600 };
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, key, options);
    try {
      // link() publishes a complete file and fails if another process was first
      linkSync(tmp, file);
    } catch (e) {
      // a file system without hard links: write it in place, still exclusively
      if (e.code !== 'EEXIST') writeFileSync(file, key, options);
    }
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  } finally {
    rmSync(tmp, { force: true });
  }
}

function loadKey(stateDir) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const file = join(stateDir, 'secret');
  createKey(file);
  // written in place, it may still be filling up in another process
  for (let attempt = 0; ; attempt++) {
    const text = readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(text)) return Buffer.from(text, 'hex');
    if (attempt >= 40) throw new Error(`${file} is damaged — remove it`);
    sleepSync(25);
  }
}

/**
 * @param {string} [stateDir]
 * @returns {{sign: (...parts: any[]) => string, check: (mac: unknown, ...parts: any[]) => boolean}}
 */
export function createSeal(stateDir = defaultStateDir()) {
  let key = null;
  const sign = (...parts) => {
    key ??= loadKey(stateDir);
    return createHmac('sha256', key).update(JSON.stringify(parts)).digest('base64url');
  };
  const check = (mac, ...parts) => {
    if (typeof mac !== 'string') return false;
    const given = Buffer.from(mac);
    const wanted = Buffer.from(sign(...parts));
    return given.length === wanted.length && timingSafeEqual(given, wanted);
  };
  return { sign, check };
}

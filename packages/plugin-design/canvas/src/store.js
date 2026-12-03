// A canvas folder on disk: the index, the artboards, and the state kept in
// <root>/.state/ (id, comments.json, runtime.json, publish.json). All state
// updates are synchronous read-modify-write with an atomic rename, so callers
// in one process (HTTP handlers and tools) never overwrite each other.

import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { isBoardName } from './names.js';
import { resolveInside } from './paths.js';
import { jsonPlace, stripHidden } from './text.js';
import { commentData } from './viewer-data.js';

export const STATE_DIR = '.state';
const CANVAS_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_STATE_BYTES = 8 * 1024 * 1024;
export const MAX_COMMENTS = 1000;

const lstatOrNull = (p) => {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
};

/** Atomic replace: a new file (never following an existing entry), then rename. */
export function writeFileAtomic(file, data, mode = 0o644) {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, data, { flag: 'wx', mode });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** <root>/.state, refusing a symlink or a file squatting the name. */
export function stateDir(root, { create = false } = {}) {
  const dir = join(root, STATE_DIR);
  let stat = lstatOrNull(dir);
  if (!stat && create) {
    mkdirSync(dir, { recursive: true });
    stat = lstatOrNull(dir);
    // per-machine state: it must not travel with the project's repository
    if (stat?.isDirectory()) writeFileAtomic(join(dir, '.gitignore'), '*\n');
  }
  if (stat && !stat.isDirectory()) {
    throw new Error(`${dir} is ${stat.isSymbolicLink() ? 'a symlink' : 'not a directory'} — remove it`);
  }
  return dir;
}

/** Parsed state file; undefined when absent; throws when it cannot be trusted. */
function readState(root, name) {
  const file = join(stateDir(root), name);
  const stat = lstatOrNull(file);
  if (!stat) return undefined;
  if (!stat.isFile() || stat.size > MAX_STATE_BYTES) {
    throw new Error(`${file} is not a regular file of a sane size — remove it`);
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${file} is not valid JSON${jsonPlace(e)} — fix or remove it`);
  }
}

function writeState(root, name, value) {
  writeFileAtomic(join(stateDir(root, { create: true }), name), `${JSON.stringify(value, null, 2)}\n`, 0o600);
}

// --- identity ----------------------------------------------------------------

function readSmall(file) {
  const stat = lstatOrNull(file);
  return stat?.isFile() && stat.size < 200 ? readFileSync(file, 'utf8').trim() : null;
}

/** The id this machine gave the folder, or null (none, or one that came with it). */
export function existingCanvasId(root, seal) {
  const dir = stateDir(root);
  const id = readSmall(join(dir, 'id'));
  return id && CANVAS_ID_RE.test(id) && seal.check(readSmall(join(dir, 'id.mac')), 'id', id) ? id : null;
}

/**
 * The canvas id of a folder, created on first use. The id is the only secret
 * protecting the files route, so one that came with the folder is replaced.
 * `fresh` forces a new one.
 */
export function canvasId(root, seal, { fresh = false } = {}) {
  const dir = stateDir(root, { create: true });
  const known = fresh ? null : existingCanvasId(root, seal);
  if (known) return known;
  const id = randomBytes(16).toString('base64url');
  writeFileAtomic(join(dir, 'id'), `${id}\n`);
  writeFileAtomic(join(dir, 'id.mac'), `${seal.sign('id', id)}\n`);
  return id;
}

// --- index and artboards -----------------------------------------------------

/** A file inside the canvas folder as text, or null (absent, outside, too big). */
export function readCanvasFile(root, rel) {
  const at = resolveInside(root, rel);
  if (at.error) return null;
  try {
    const stat = statSync(at.real);
    return stat.isFile() && stat.size <= MAX_FILE_BYTES ? readFileSync(at.real, 'utf8') : null;
  } catch {
    return null;
  }
}

/** @returns {{canvas: object} | {error: string}} */
export function readIndex(root) {
  const text = readCanvasFile(root, 'canvas.json');
  if (text === null) return { error: `cannot read ${join(root, 'canvas.json')}` };
  try {
    const canvas = JSON.parse(text);
    if (!canvas || typeof canvas !== 'object' || Array.isArray(canvas)) return { error: 'canvas.json: expected a JSON object' };
    return { canvas };
  } catch (e) {
    return { error: `canvas.json: invalid JSON${jsonPlace(e)}` };
  }
}

export function canvasTitle(root, canvas = readIndex(root).canvas) {
  return typeof canvas?.title === 'string' && canvas.title.trim() ? canvas.title : basename(root);
}

/** Names of the files directly in the canvas folder (hidden ones excluded). */
export function listFiles(root) {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.') && !e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

export const listBoards = (root) => listFiles(root).filter(isBoardName);

/** The palette file: the one canvas.json names, else tokens.json. */
export function tokensName(canvas) {
  const named = canvas?.tokens;
  return typeof named === 'string' && named && !/[\\/]/.test(named) ? named : 'tokens.json';
}

/**
 * A number that changes whenever any file of the canvas changes (a hash of
 * names, sizes and times, so it survives a server restart). Numeric: the viewer
 * compares it to notice what it missed while disconnected.
 */
export function canvasVersion(root) {
  const hash = createHash('sha1');
  let budget = 2000;
  const visit = (rel, depth) => {
    let entries = [];
    try {
      entries = readdirSync(rel ? join(root, rel) : root, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || budget <= 0) continue;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (depth < 6) visit(path, depth + 1);
        continue;
      }
      budget--;
      try {
        const stat = statSync(join(root, path));
        hash.update(`${path}\0${stat.size}\0${stat.mtimeMs}\0`);
      } catch {}
    }
  };
  visit('', 0);
  return parseInt(hash.digest('hex').slice(0, 13), 16); // 52 bits: a safe integer
}

// --- comments ----------------------------------------------------------------

export function readComments(root) {
  const data = readState(root, 'comments.json');
  if (data === undefined) return [];
  if (!Array.isArray(data?.comments)) throw new Error(`${join(root, STATE_DIR, 'comments.json')} has no "comments" array`);
  return data.comments.filter((c) => c && typeof c === 'object' && typeof c.id === 'string');
}

const writeComments = (root, comments) => writeState(root, 'comments.json', { comments });

/** Everything a request consists of: the words, what they point at, the data beside them. */
const sealed = (c) => [
  'comment', c.id, c.text, c.board ?? null, c.target ?? null, c.kind ?? null, c.error ?? null, c.values ?? null,
];

/** Whether the comment was submitted through a viewer on this machine and not changed since. */
export const isOwnComment = (comment, seal) => seal.check(comment.mac, ...sealed(comment));

/**
 * A comment as the viewer API shows it: the seal stays on disk, what the user
 * reads is what would be sent (no hidden characters), and `source` says whose
 * it is — "local" (submitted through a viewer here) or "imported".
 */
export function publicComment(stored, seal) {
  const { mac, error, values, ...comment } = stored;
  const text = typeof comment.text === 'string' ? stripHidden(comment.text) : '';
  const source = isOwnComment(stored, seal) ? 'local' : 'imported';
  // someone else's file cannot claim that this agent was ever sent anything
  if (source === 'imported') delete comment.unconfirmed;
  // the file may be anyone's: the data beside the text is checked again
  return { ...comment, ...commentData(comment.kind, { error, values }).data, text, source };
}

/** `input` is already sanitized (viewer-data.js); the server owns the rest. */
export function addComment(root, input, seal) {
  const comments = readComments(root);
  if (comments.length >= MAX_COMMENTS) return null;
  let id;
  do id = `c_${randomBytes(6).toString('base64url')}`;
  while (comments.some((c) => c.id === id));
  const comment = {
    id,
    ...input,
    author: 'you',
    createdAt: new Date().toISOString(),
    status: 'open',
    replies: [],
    source: 'local',
  };
  comment.mac = seal.sign(...sealed(comment));
  writeComments(root, [...comments, comment]);
  return comment;
}

function changeComment(root, id, change) {
  const comments = readComments(root);
  const comment = comments.find((c) => c.id === id);
  if (!comment) return null;
  change(comment);
  writeComments(root, comments);
  return comment;
}

/**
 * @returns the changed comment, null when there is none, or false when the patch
 * edits the text of a comment that is not this machine's: signing it would turn
 * someone else's words into the user's request.
 */
export function updateComment(root, id, patch, seal) {
  if (patch.text !== undefined) {
    const found = readComments(root).find((c) => c.id === id);
    if (found && !isOwnComment(found, seal)) return false;
  }
  return changeComment(root, id, (comment) => {
    if (patch.text !== undefined) {
      // the agent has the old wording: the new one still has to be sent
      if (patch.text !== comment.text && comment.status === 'sent') {
        comment.status = 'open';
        delete comment.unconfirmed;
      }
      comment.text = patch.text;
      comment.mac = seal.sign(...sealed(comment));
    }
    if (patch.status !== undefined) {
      comment.status = patch.status;
      delete comment.unconfirmed;
    }
  });
}

export function deleteComment(root, id) {
  const comments = readComments(root);
  const rest = comments.filter((c) => c.id !== id);
  if (rest.length === comments.length) return false;
  writeComments(root, rest);
  return true;
}

/**
 * Marks delivered comments `sent` — unless resolved or edited while in flight.
 * `unconfirmed`: they were handed over, but nothing said they arrived.
 */
export function markSent(root, delivered, { unconfirmed = false } = {}) {
  const comments = readComments(root);
  for (const sent of delivered) {
    const comment = comments.find((c) => c.id === sent.id);
    if (!comment || comment.status === 'resolved' || comment.text !== sent.text) continue;
    comment.status = 'sent';
    if (unconfirmed) comment.unconfirmed = true;
    else delete comment.unconfirmed;
  }
  writeComments(root, comments);
}

/** Marks open comments as sent by id, once the prompt that carried them was sent. Returns how many changed. */
export function markIdsSent(root, ids) {
  const comments = readComments(root);
  let changed = 0;
  for (const comment of comments) {
    if (!ids.includes(comment.id) || comment.status !== 'open') continue;
    comment.status = 'sent';
    delete comment.unconfirmed;
    changed++;
  }
  if (changed) writeComments(root, comments);
  return changed;
}

/** The agent's answer: a reply and status resolved. */
export function resolveComment(root, id, reply) {
  return changeComment(root, id, (comment) => {
    comment.replies = [...(Array.isArray(comment.replies) ? comment.replies : []), { author: 'agent', text: reply, at: new Date().toISOString() }];
    comment.status = 'resolved';
    delete comment.unconfirmed;
  });
}

// --- viewer runtime state and publication ------------------------------------

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Runtime state is disposable: anything unreadable or misshapen is dropped. */
export function readRuntime(root) {
  let data;
  try {
    data = readState(root, 'runtime.json');
  } catch {
    data = undefined;
  }
  const errors = {};
  for (const [name, report] of Object.entries(isObject(data?.errors) ? data.errors : {})) {
    if (!isBoardName(name) || typeof report?.at !== 'string' || !Array.isArray(report.errors)) continue;
    const kept = report.errors.filter((e) => typeof e?.message === 'string');
    if (kept.length) errors[name] = { errors: kept, at: report.at };
  }
  return { view: isObject(data?.view) ? data.view : null, errors };
}

export function writeView(root, view) {
  writeState(root, 'runtime.json', { ...readRuntime(root), view: { ...view, at: new Date().toISOString() } });
}

export function writeBoardErrors(root, board, errors) {
  const runtime = readRuntime(root);
  const all = Object.fromEntries(Object.entries(runtime.errors).filter(([name]) => name !== board));
  if (errors.length) all[board] = { errors, at: new Date().toISOString() };
  writeState(root, 'runtime.json', { ...runtime, errors: all });
}

const PUBLISH_ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
const URL_RE = /^https?:\/\/[^\s<>"]{1,500}$/;

/**
 * The publication of this canvas. `foreign`: publish.json exists but was not
 * written on this machine — it is never pushed to, queried or shown.
 * @returns {{publication: {id: string, url: string} | null, foreign: boolean}}
 */
export function readPublish(root, seal) {
  const data = readState(root, 'publish.json');
  if (data === undefined) return { publication: null, foreign: false };
  const own =
    PUBLISH_ID_RE.test(data?.id ?? '') &&
    URL_RE.test(data?.url ?? '') &&
    seal.check(data.mac, 'publish', data.id, data.url);
  return own ? { publication: { id: data.id, url: data.url }, foreign: false } : { publication: null, foreign: true };
}

export function writePublish(root, info, seal) {
  writeState(root, 'publish.json', { ...info, mac: seal.sign('publish', info.id, info.url) });
}

// Path handling for canvas folders: where `root` is, and which files inside it
// may be read. Everything served or read by a relative name goes through
// resolveInside, which proves containment lexically and on real paths.

import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { defaultStateDir } from './trust.js';

/** Canvas folder when a call omits `root`, relative to the project directory. */
export const DEFAULT_CANVAS_DIR = '.molly/design';

/** `~` and `~/...` expand to the home directory; anything else stays literal. */
export function expandHome(p) {
  if (p === '~') return homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(2));
  return p;
}

/**
 * Absolute canvas folder for a call's `root` input, resolved against the
 * project directory — never against process.cwd(), which in the opencode
 * service is the home folder.
 */
export function resolveRoot(root, baseDir) {
  if (typeof baseDir !== 'string' || !isAbsolute(baseDir)) {
    throw new Error('the project directory is unknown (no absolute base directory for root)');
  }
  const raw = typeof root === 'string' && root.trim() ? expandHome(root.trim()) : DEFAULT_CANVAS_DIR;
  return resolve(baseDir, raw);
}

/**
 * The real path of `p` even when its tail does not exist yet: the nearest
 * existing ancestor is resolved and the rest rejoined.
 */
export function realpathDeep(p) {
  const wanted = resolve(p);
  const tail = [];
  for (let cur = wanted; ; cur = dirname(cur)) {
    try {
      return join(realpathSync(cur), ...tail);
    } catch {
      if (dirname(cur) === cur) return wanted;
      tail.unshift(basename(cur));
    }
  }
}

const folds = (p) => (process.platform === 'darwin' || process.platform === 'win32' ? p.toLowerCase() : p);
const contains = (dir, p) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);

// Folders under home whose content must never be served or published.
const PRIVATE_UNDER_HOME = [
  '.ssh', '.aws', '.gnupg', '.config', '.kube', '.docker', '.local/state', '.password-store', 'Library/Keychains',
  'Library/Mail', 'Library/Messages', 'Library/Cookies', 'Library/Safari', 'Library/Accounts', 'Library/Calendars',
  'Library/Containers', 'Library/Group Containers', 'Library/Application Support/AddressBook',
];
// Too much in one place to be shown as a whole (some also hold credentials
// further down); a folder inside them (a project under Documents, an opencode
// worktree, an iCloud project) may still be a canvas.
const NOT_AS_A_WHOLE = [
  'Desktop', 'Documents', 'Downloads', 'Library', 'Library/Application Support', '.local/share', '.local/share/opencode',
  'Pictures', 'Movies', 'Music', 'Library/Mobile Documents', 'Library/Mobile Documents/com~apple~CloudDocs',
  'Library/CloudStorage',
];
// The same for folders of the system: temporary folders live inside /tmp and
// /var, projects may live under /opt or on a volume.
const SYSTEM_AS_A_WHOLE = [
  '/', '/Users', '/Volumes', '/home', '/media', '/mnt', '/opt', '/private', '/private/tmp',
  '/private/var', '/srv', '/tmp', '/var',
];
// System folders where nothing is ever a canvas.
const SYSTEM_TREES = [
  '/Applications', '/Library', '/System', '/bin', '/boot', '/dev', '/etc', '/proc', '/sbin', '/sys', '/usr',
  '/var/db', '/var/lib', '/var/log', '/var/root',
];

/**
 * Why `rootAbs` must not be a canvas folder, or null. The live server shows a
 * canvas folder's files to anyone who has its URL, so it has to be a folder of
 * its own — never the home directory or anything above it, never a system folder
 * or a whole personal one, and never one that is, holds or sits inside keys,
 * configuration or this plugin's state.
 */
export function rootProblem(rootAbs, { stateDir = defaultStateDir() } = {}) {
  const real = folds(realpathDeep(rootAbs));
  const home = folds(realpathDeep(homedir()));
  if (contains(real, home)) {
    return `${rootAbs} contains your home directory — a canvas needs a dedicated folder such as .molly/design/`;
  }
  const resolved = (p) => folds(realpathDeep(p));
  const secrets = [...PRIVATE_UNDER_HOME.map((rel) => join(homedir(), rel)), stateDir].map(resolved);
  const keys = real.split(sep).some((part) => ['.git', '.ssh', '.aws', '.gnupg'].includes(part));
  if (keys || secrets.some((p) => contains(p, real) || contains(real, p))) {
    return `${rootAbs} is or holds a private configuration folder — a canvas needs a dedicated folder such as .molly/design/`;
  }
  const whole = [...NOT_AS_A_WHOLE.map((rel) => join(homedir(), rel)), ...SYSTEM_AS_A_WHOLE];
  if (whole.some((p) => contains(real, resolved(p))) || SYSTEM_TREES.some((p) => contains(resolved(p), real))) {
    return `${rootAbs} is a system folder or a whole personal one — a canvas needs a dedicated folder such as .molly/design/`;
  }
  return null;
}

/** Whether `path` is `dir` or lies inside it, compared on real paths. */
export const isInside = (dir, path) => contains(folds(realpathDeep(dir)), folds(realpathDeep(path)));

/**
 * Why a folder named inside the project must not be followed, or null: a
 * `design` symlink from a cloned repository may lead outside the project or
 * onto a hidden folder of it (.git, .secrets).
 */
export function linkProblem(rootAbs, projectDir) {
  const project = resolve(projectDir);
  const root = resolve(rootAbs);
  if (!contains(folds(project), folds(root))) return null; // named outside on purpose
  const realProject = realpathDeep(project);
  const real = realpathDeep(root);
  if (!contains(folds(realProject), folds(real))) return 'leads outside the project';
  const to = relative(realProject, real);
  const linked = folds(to) !== folds(relative(project, root));
  return linked && to.split(sep).some((part) => part.startsWith('.')) ? 'leads to a hidden folder of the project' : null;
}

/** Reason a relative path may not name a canvas file, or null. */
function relProblem(rel) {
  if (typeof rel !== 'string' || rel === '') return 'path is empty';
  if (rel.includes('\0')) return 'path contains a NUL byte';
  if (rel.includes('\\')) return 'path must use "/"';
  if (rel.startsWith('/')) return 'path must be relative to the canvas folder';
  for (const part of rel.split('/')) {
    if (part === '') return 'path has an empty segment';
    // "..", ".", ".state", ".env", ".git": nothing hidden is ever a canvas file.
    if (part.startsWith('.')) return 'path has a hidden or relative segment';
  }
  return null;
}

/**
 * Resolves an EXISTING file or directory inside `rootAbs`. Subfolders are fine;
 * hidden segments, `..` and symlinks leading out of the folder (or into a
 * hidden entry) are refused.
 * @returns {{abs: string, real: string} | {error: string}}
 */
export function resolveInside(rootAbs, rel) {
  const problem = relProblem(rel);
  if (problem) return { error: problem };
  const abs = resolve(rootAbs, rel);
  let real;
  let realRoot;
  try {
    realRoot = realpathSync(rootAbs);
    real = realpathSync(abs);
  } catch {
    return { error: 'no such file' };
  }
  const prefix = realRoot.endsWith(sep) ? realRoot : realRoot + sep;
  if (!real.startsWith(prefix)) return { error: 'path leaves the canvas folder through a symlink' };
  if (relProblem(real.slice(prefix.length).split(sep).join('/'))) {
    return { error: 'path leads to a hidden entry' };
  }
  return { abs, real };
}

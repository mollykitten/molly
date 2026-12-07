#!/usr/bin/env node
// Molly Design — viewer builder: one viewer, three modes.
//
// Usage: node scripts/build-viewer.mjs <canvasDir> [--mode static|hosted] -o|--out <path>
//
//   static (default) — one self-contained HTML (file://, no server, no network):
//                      canvas, tokens, artboard sources inline; local assets
//                      become data: URIs.
//   hosted           — a directory (spec §6.1): index.html with canvas, tokens
//                      and sources inline, plus every asset of the canvas dir by
//                      its relative path (no .state/, no *.dc.html copies).
//   live             — not built from a directory: buildLiveViewerHtml() returns
//                      the page the live server serves; data comes from its API.
//
// The page always carries:
//   <script type="application/json" id="kc-config">  {mode, apiBase?, filesBase?}
//   <script type="application/json" id="kc-canvas-data">    {canvas, tokens, sources, title}
//   <script type="text/plain" id="kc-support-src">   src/support.js (iframes only)
//   <script type="text/plain" id="kc-frame-src">     viewer/frame.js (iframes only)
//   <script id="kc-viewer-src">                      viewer/*.js, concatenated
//
// Artboards never touch the host DOM: the viewer builds each iframe document from
// the source string (srcdoc, sandbox="allow-scripts", opaque origin).
//
// Local asset references in artboard markup (src="...", <link href>, css url())
// become data: URIs in static mode — the data: ban applies to artboard SOURCES
// authored by the agent, not to the built artifact (ledger ruling). A relative
// reference whose file is missing fails the build in both modes.
//
// The build refuses canvases with validator errors (src/validate.js): exit
// code 1 and the full {path, message} list on stderr.

import {
  readFileSync, writeFileSync, readdirSync, mkdirSync, statSync, realpathSync, existsSync, rmSync, rmdirSync,
  copyFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve as resolvePath, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateArtboard, validateCanvas } from '../src/validate.js';
import { jsonPlace } from '../src/text.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const VIEWER_DIR = join(HERE, '..', 'viewer');
const TEMPLATE_PATH = join(VIEWER_DIR, 'template.html');
const CSS_PATH = join(VIEWER_DIR, 'viewer.css');
const FRAME_JS_PATH = join(VIEWER_DIR, 'frame.js');
const SUPPORT_JS_PATH = join(HERE, '..', 'src', 'support.js');
// Order matters: later modules use the earlier ones through window.KC.
const VIEWER_MODULES = [
  'core.js', 'frames.js', 'notes.js', 'store.js', 'inspector.js', 'comments.js', 'sidebar.js', 'viewer.js',
];

export class BuildError extends Error {
  constructor(errors) {
    super(`build failed with ${errors.length} error(s)`);
    this.name = 'BuildError';
    this.errors = errors;
  }
}

function err(path, message) {
  return { path, message };
}

// --- containment helpers --------------------------------------------------

/** realpath of a directory with a trailing separator; '' when unresolvable. */
function realDirRoot(dir) {
  try {
    const r = realpathSync(dir);
    return r.endsWith('/') ? r : r + '/';
  } catch {
    return '';
  }
}

/** True when a path below `root` goes through a dot file or dot directory. */
function isHidden(root, path) {
  return path.slice(root.length).split(sep).some((part) => part.startsWith('.'));
}

/**
 * realpath of a file, refusing paths that leave `dir` through a symlink
 * (readFileSync follows symlinks — a file inside the canvas dir may point
 * back out of it, and its content must not leak into the artifact).
 * Hidden files (.env, .state/) are refused too: they are never published.
 * Throws whatever realpathSync throws, or a KC_ESCAPE / KC_HIDDEN error.
 */
function realpathWithin(dir, file) {
  const real = realpathSync(file); // throws when the file is missing
  const root = realDirRoot(dir);
  if (root && !real.startsWith(root)) {
    const e = new Error(`${file} resolves outside the canvas directory through a symlink`);
    e.code = 'KC_ESCAPE';
    throw e;
  }
  if (root && isHidden(root, real)) {
    const e = new Error(`${file} resolves into a hidden file or directory`);
    e.code = 'KC_HIDDEN';
    throw e;
  }
  return real;
}

// --- asset inlining -----------------------------------------------------

const MIME_BY_EXT = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['avif', 'image/avif'],
  ['bmp', 'image/bmp'],
  ['ico', 'image/x-icon'],
  ['svg', 'image/svg+xml'],
  ['woff', 'font/woff'],
  ['woff2', 'font/woff2'],
  ['ttf', 'font/ttf'],
  ['otf', 'font/otf'],
  ['css', 'text/css'],
  ['json', 'application/json'],
  ['txt', 'text/plain'],
  ['mp4', 'video/mp4'],
  ['webm', 'video/webm'],
  ['mp3', 'audio/mpeg'],
  ['wav', 'audio/wav'],
]);

/** A hole is filled by the runtime: the path is unknown at build time. */
const isHoleRef = (ref) => ref.includes('{{');

function isExternalRef(ref) {
  return (
    isHoleRef(ref) ||
    /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref) || // absolute URL or protocol-relative
    ref.startsWith('#') ||
    ref.startsWith('data:')
  );
}

function mimeFor(file) {
  const ext = (/\.([a-z0-9]+)$/i.exec(file)?.[1] ?? '').toLowerCase();
  return MIME_BY_EXT.get(ext) ?? 'application/octet-stream';
}

function toDataURI(file) {
  const bytes = readFileSync(file);
  return `data:${mimeFor(file)};base64,${bytes.toString('base64')}`;
}

/**
 * Replaces references to local files (relative paths resolving next to the
 * canvas dir) with data: URIs. Scanned: src="..." / src=unquoted and poster
 * attributes, <link href> (quoted or not), css url(...) inside <style>.
 * Left alone: ./support.js (the runtime, inlined separately), external or
 * absolute URLs, data:, #fragments, <a href> (board navigation, not an
 * asset). A relative ref whose file is missing is a build error carrying
 * the board path — quoted or not. A ref that reaches outside the canvas
 * directory (lexically, or through a symlink) is refused as well, and so is
 * a hidden file inside it.
 */
export function inlineAssets(source, canvasDir, boardPath, errors, { inline = true } = {}) {
  const cache = new Map();
  const lexicalRoot = canvasDir.endsWith('/') ? canvasDir : canvasDir + '/';
  const realRoot = realDirRoot(canvasDir);
  const dataFor = (ref, raw) => {
    if (cache.has(ref)) return cache.get(ref);
    const target = resolvePath(canvasDir, ref);
    // Containment, lexically: assets live next to canvas.json (flat layout).
    // A relative ref escaping the canvas dir must never leak a local file
    // into the published artifact.
    if (!target.startsWith(lexicalRoot)) {
      errors.push(
        err(boardPath, `asset reference "${raw}" escapes the canvas directory — assets live next to canvas.json`),
      );
      cache.set(ref, null);
      return null;
    }
    let real = null;
    try {
      real = realpathSync(target);
    } catch {
      errors.push(
        err(
          boardPath,
          `asset not found: "${raw}" (resolved "${target}") — inline assets live next to canvas.json`,
        ),
      );
      cache.set(ref, null);
      return null;
    }
    // Containment, on the real path: readFileSync follows symlinks, so the
    // lexical check alone lets a file inside the dir point back out of it.
    if (realRoot && !real.startsWith(realRoot)) {
      errors.push(
        err(boardPath, `asset reference "${raw}" resolves outside the canvas directory through a symlink`),
      );
      cache.set(ref, null);
      return null;
    }
    if (isHidden(lexicalRoot, target) || (realRoot && isHidden(realRoot, real))) {
      errors.push(err(boardPath, `asset reference "${raw}" points into a hidden file or directory`));
      cache.set(ref, null);
      return null;
    }
    let stat = null;
    try {
      stat = statSync(real);
    } catch {
      errors.push(
        err(
          boardPath,
          `asset not found: "${raw}" (resolved "${target}") — inline assets live next to canvas.json`,
        ),
      );
      cache.set(ref, null);
      return null;
    }
    if (stat.isDirectory()) {
      errors.push(err(boardPath, `asset is a directory, not a file: "${raw}"`));
      cache.set(ref, null);
      return null;
    }
    // Check-only (hosted): the reference stays relative, the file ships beside.
    const uri = inline ? toDataURI(real) : null;
    cache.set(ref, uri);
    return uri;
  };

  // HTML-unquoted attribute values end at whitespace or '>'; a trailing '/'
  // right before '>' is the self-closing marker, not part of the value.
  const unquoted = (dq, sq, bare) => (dq === undefined && sq === undefined ? bare.replace(/\/+$/, '') : dq ?? sq);

  let out = source;

  // src=... / poster=... attributes, quoted or unquoted (but not
  // <script src="./support.js"> — the runtime, inlined separately).
  out = out.replace(
    /\s(?:src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi,
    (m, dq, sq, bare) => {
      const raw = unquoted(dq, sq, bare ?? '');
      if (!raw || isExternalRef(raw)) return m;
      if (/support\.js$/.test(raw)) return m;
      const uri = dataFor(raw, raw);
      return uri === null ? m : m.slice(0, m.indexOf('=')) + `="${uri}"`;
    },
  );

  // <link href="..."> — local stylesheets/fonts (external hrefs untouched).
  out = out.replace(/<link\b[^>]*>/gi, (tag) =>
    tag.replace(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i, (m, dq, sq, bare) => {
      const raw = unquoted(dq, sq, bare ?? '');
      if (!raw || isExternalRef(raw)) return m;
      const uri = dataFor(raw, raw);
      return uri === null ? m : m.slice(0, m.indexOf('=')) + `="${uri}"`;
    }),
  );

  // CSS url(...) — quoted or bare, inside any <style> block.
  out = out.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, open, body, close) => {
    const newBody = body.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gi, (u, dq, sq, bare) => {
      const raw = dq ?? sq ?? bare ?? '';
      if (!raw || isExternalRef(raw)) return u;
      const uri = dataFor(raw, raw);
      return uri === null ? u : `url(${uri})`;
    });
    return open + newBody + close;
  });

  return out;
}

// --- reading -------------------------------------------------------------

function readBoardSource(canvasDir, key, errors) {
  const file = join(canvasDir, key);
  let real = null;
  try {
    real = realpathWithin(canvasDir, file);
  } catch (e) {
    if (e && e.code === 'KC_ESCAPE') {
      errors.push(err(key, `board file "${key}" resolves outside the canvas directory through a symlink`));
    } else if (e && e.code === 'KC_HIDDEN') {
      errors.push(err(key, `board file "${key}" resolves into a hidden file or directory`));
    } else {
      errors.push(err(key, `board file not found: ${file}`));
    }
    return null;
  }
  try {
    return readFileSync(real, 'utf8');
  } catch {
    errors.push(err(key, `cannot read board file: ${file}`));
    return null;
  }
}

// --- tokens.json (optional palette for the viewer) -------------------------

/**
 * Reads tokens.json for the viewer's Tokens section. The index may name the
 * file (`"tokens": "..."` — then it must exist and parse); without the field
 * a tokens.json next to canvas.json is inlined when present. Refused: names
 * that are not flat files next to canvas.json, unreadable/broken payloads,
 * and files that leave the canvas dir through a symlink.
 * @returns {object|null}
 */
function readTokens(dir, canvas, errors) {
  const named = canvas && typeof canvas === 'object' && canvas.tokens !== undefined && canvas.tokens !== null;
  if (
    named &&
    (typeof canvas.tokens !== 'string' || !canvas.tokens || /[\\/]/.test(canvas.tokens) || canvas.tokens.startsWith('.'))
  ) {
    errors.push(
      err('tokens', `"tokens" must be a flat file name next to canvas.json, got ${JSON.stringify(canvas.tokens)}`),
    );
    return null;
  }
  const name = named ? canvas.tokens : 'tokens.json';
  let raw = null;
  try {
    raw = readFileSync(realpathWithin(dir, join(dir, name)), 'utf8');
  } catch (e) {
    if (e && e.code === 'KC_ESCAPE') {
      errors.push(err('tokens', `tokens file "${name}" resolves outside the canvas directory through a symlink`));
    } else if (e && e.code === 'KC_HIDDEN') {
      errors.push(err('tokens', `tokens file "${name}" resolves into a hidden file or directory`));
    } else if (named) {
      errors.push(err('tokens', `tokens file "${name}" is named in canvas.json but cannot be read from the canvas directory`));
    }
    return null; // default name: an absent tokens.json simply means no palette
  }
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    errors.push(err('tokens', `tokens file "${name}": invalid JSON${jsonPlace(e)}`));
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    errors.push(err('tokens', `tokens file "${name}": expected a JSON object`));
    return null;
  }
  return parsed;
}

// --- assembly ------------------------------------------------------------

/** JSON that cannot close or confuse its own <script> element. */
function scriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * The viewer's own files. Read from disk by default; a host that cannot read them (a compiled binary) passes the same
 * texts in `assets`: `{ template, css, support, frame, modules: { 'core.js': text, … } }`.
 */
function viewerAssets(assets) {
  if (assets) return assets;
  return {
    template: readFileSync(TEMPLATE_PATH, 'utf8'),
    css: readFileSync(CSS_PATH, 'utf8'),
    support: readFileSync(SUPPORT_JS_PATH, 'utf8'),
    frame: readFileSync(FRAME_JS_PATH, 'utf8'),
    modules: Object.fromEntries(VIEWER_MODULES.map((m) => [m, readFileSync(join(VIEWER_DIR, m), 'utf8')])),
  };
}

function assemble({ mode, config, data, title, assets }) {
  const files = viewerAssets(assets);
  const inlinable = (name, src) => {
    // "</script" would close the element early; "<!--" can put the HTML tokenizer
    // into the escaped state where the closing tag is no longer recognised.
    if (/<\/script|<!--/i.test(src)) {
      throw new BuildError([err(name, `${name} contains "</script" or "<!--" and cannot be inlined`)]);
    }
    return src;
  };
  const support = inlinable('support.js', files.support);
  const frame = inlinable('frame.js', files.frame);
  const viewer = VIEWER_MODULES.map((m) => inlinable(m, files.modules[m])).join('\n');
  const css = files.css;
  if (/<\/style/i.test(css)) throw new BuildError([err('viewer.css', 'viewer.css contains "</style"')]);

  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const dataHtml = data ? `<script type="application/json" id="kc-canvas-data">${scriptJson(data)}</script>` : '';

  const shell = files.template;
  const unknown = [];
  const html = shell.replace(/@@([A-Z_]+)@@/g, (whole, token) => {
    switch (token) {
      case 'TITLE': return safeTitle;
      case 'MODE': return mode;
      case 'CSS': return css;
      case 'CONFIG': return scriptJson(config);
      case 'DATA': return dataHtml;
      case 'SUPPORT_SRC': return support;
      case 'FRAME_SRC': return frame;
      case 'VIEWER_JS': return viewer;
      default:
        unknown.push(token);
        return whole;
    }
  });
  if (unknown.length > 0) {
    throw new BuildError(unknown.map((t) => err('template', `unknown token @@${t}@@ in viewer/template.html`)));
  }
  return html;
}

/**
 * The page of the live server (mode=live): no data inline, the viewer reads it
 * from `apiBase` and loads assets from `filesBase`. The token travels in the
 * page URL (?t=…), never in this HTML.
 * @returns {string}
 */
export function buildLiveViewerHtml({ apiBase, filesBase, title = 'Molly Design', assets } = {}) {
  if (typeof apiBase !== 'string' || !apiBase) throw new TypeError('buildLiveViewerHtml: apiBase is required');
  if (typeof filesBase !== 'string' || !filesBase) throw new TypeError('buildLiveViewerHtml: filesBase is required');
  return assemble({ mode: 'live', config: { mode: 'live', apiBase, filesBase }, data: null, title, assets });
}

/**
 * Reads and validates a canvas directory.
 * @returns {{dir, canvas, tokens, sources: Map<string,string>, warnings}}
 */
export function readCanvas(canvasDir) {
  const dir = resolvePath(canvasDir);
  const errors = [];
  const warnings = [];

  let files;
  try {
    files = readdirSync(dir);
  } catch (e) {
    throw new BuildError([err('canvasDir', `cannot read canvas directory "${dir}": ${e.message}`)]);
  }

  // canvas.json — read + parse.
  let raw;
  try {
    raw = readFileSync(realpathWithin(dir, join(dir, 'canvas.json')), 'utf8');
  } catch (e) {
    throw new BuildError([err('canvas.json', `cannot read canvas.json: ${e.message}`)]);
  }
  let canvas;
  try {
    canvas = JSON.parse(raw);
  } catch (e) {
    throw new BuildError([err('canvas.json', `canvas.json: invalid JSON${jsonPlace(e)}`)]);
  }

  // Validate the index; missing board FILES are warnings here (the read step
  // below turns an actually-missing file into a hard error).
  const index = validateCanvas(canvas, files);
  errors.push(...index.errors);
  warnings.push(...index.warnings);

  // Read + validate every board. Keys are authored data — enforce the flat
  // layout (files next to canvas.json) before they touch the filesystem.
  const sources = new Map();
  const keys = canvas && typeof canvas === 'object' && canvas.boards && typeof canvas.boards === 'object'
    ? Object.keys(canvas.boards)
    : [];
  for (const key of keys) {
    if (!key || /[\\/]/.test(key) || key.startsWith('.')) {
      errors.push(
        err(`boards/${key}`, `board key ${JSON.stringify(key)} must be a flat file name next to canvas.json`),
      );
      continue;
    }
    const src = readBoardSource(dir, key, errors);
    if (src === null) continue;
    sources.set(key, src);
    const res = validateArtboard(src, key);
    errors.push(...res.errors);
    warnings.push(...res.warnings);
  }

  if (errors.length > 0) throw new BuildError(errors);

  // tokens.json — optional palette, read-only in the viewer's tokens section.
  const tokens = readTokens(dir, canvas, errors);
  if (errors.length > 0) throw new BuildError(errors);

  return { dir, canvas, tokens, sources, warnings };
}

function canvasTitle(canvas) {
  return typeof canvas.title === 'string' && canvas.title ? canvas.title : 'Molly Design';
}

function inlineData({ dir, canvas, tokens, sources, warnings }, inline) {
  const errors = [];
  const out = {};
  for (const [key, source] of sources) {
    out[key] = inlineAssets(source, dir, key, errors, { inline });
    if (inline && /\s(?:src|poster)\s*=\s*["'][^"']*\{\{/i.test(source)) {
      warnings.push(err(key, 'an asset path comes from a hole: the static file cannot inline it (hosted and live can)'));
    }
  }
  if (errors.length > 0) throw new BuildError(errors);
  return { canvas, tokens, sources: out, title: canvasTitle(canvas) };
}

// --- hosted bundle (spec §6.1) -------------------------------------------

// Written into every bundle. A dotfile: hosted publishing skips it.
const MANIFEST = '.kc-bundle.json';

/** Every file of the canvas dir that ships beside index.html: [relPath, realPath]. */
function listAssets(dir, skip) {
  const root = realDirRoot(dir);
  const out = [];
  const errors = [];
  const walk = (rel, depth) => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      if (name.startsWith('.')) continue; // .state/ and other dotfiles never ship
      const relPath = rel ? `${rel}/${name}` : name;
      let real;
      let stat;
      try {
        real = realpathSync(join(dir, relPath));
        stat = statSync(real);
      } catch {
        errors.push(err(relPath, 'cannot read file in the canvas directory (broken symlink?)'));
        continue;
      }
      if (root && !(real + (stat.isDirectory() ? '/' : '')).startsWith(root)) {
        errors.push(err(relPath, 'resolves outside the canvas directory through a symlink'));
        continue;
      }
      // A symlink back into .state/ must not leak comments or runtime state.
      if (real.slice(root.length - 1).split(sep).some((part) => part.startsWith('.'))) {
        errors.push(err(relPath, 'resolves into a hidden file or directory'));
        continue;
      }
      if (stat.isDirectory()) {
        if (depth < 8) walk(relPath, depth + 1);
      } else if (!relPath.endsWith('.dc.html') && !skip.has(relPath)) {
        out.push([relPath, real]);
      }
    }
  };
  walk('', 0);
  if (errors.length > 0) throw new BuildError(errors);
  return out;
}

/** Files (relative paths) of a directory tree; symlinks count as files. */
function filesUnder(dir, rel = '') {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const path = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? filesUnder(dir, path) : [path];
  });
}

/**
 * Makes `target` ready for a bundle. A previous bundle of ours is replaced file
 * by file from its manifest; a directory holding anything else is left untouched.
 */
function prepareBundleDir(target, canvasDir) {
  const realCanvas = realDirRoot(canvasDir);
  mkdirSync(dirname(target), { recursive: true });
  const asDir = (existsSync(target) ? realpathSync(target) : join(realpathSync(dirname(target)), basename(target))) + '/';
  if (realCanvas.startsWith(asDir)) {
    throw new BuildError([err('out', `output directory "${target}" contains the canvas directory`)]);
  }
  // Inside the canvas only a subdirectory of .state/: .state itself holds state.
  if (asDir.startsWith(realCanvas) && !/^\.state\/[^/]+\//.test(asDir.slice(realCanvas.length))) {
    throw new BuildError([err('out', 'output directory inside the canvas directory must be a subdirectory of .state/')]);
  }
  if (!existsSync(target)) {
    mkdirSync(target);
    return;
  }
  if (!statSync(target).isDirectory()) {
    throw new BuildError([err('out', `hosted mode writes a directory, "${target}" is a file`)]);
  }
  const present = filesUnder(target);
  if (present.length === 0) return;
  let listed;
  try {
    const manifest = JSON.parse(readFileSync(join(target, MANIFEST), 'utf8'));
    listed = new Set([MANIFEST, ...manifest.files.filter((f) => typeof f === 'string')]);
  } catch {
    throw new BuildError([err('out', `output directory "${target}" is not empty and is not a Molly Design bundle`)]);
  }
  const foreign = present.filter((f) => !listed.has(f));
  if (foreign.length > 0) {
    throw new BuildError([err('out', `output directory "${target}" holds files the bundle did not write: ${foreign.slice(0, 5).join(', ')}`)]);
  }
  // Only listed files that are really there; never a path leading elsewhere.
  for (const file of present) rmSync(join(target, file), { force: true });
  for (const file of present) {
    for (let up = dirname(file); up !== '.'; up = dirname(up)) {
      try {
        rmdirSync(join(target, up));
      } catch {
        break; // not empty yet, or already gone
      }
    }
  }
}

function buildHostedBundle(read, outPath) {
  const data = inlineData(read, false);
  const tokensName = typeof read.canvas.tokens === 'string' ? read.canvas.tokens : 'tokens.json';
  const assets = listAssets(read.dir, new Set(['canvas.json', tokensName, 'support.js']));
  if (assets.some(([rel]) => rel === 'index.html')) {
    throw new BuildError([err('index.html', 'an asset named index.html would overwrite the viewer')]);
  }
  const html = assemble({
    mode: 'hosted',
    config: { mode: 'hosted', apiBase: 'api/', filesBase: './' },
    data,
    title: canvasTitle(read.canvas),
  });
  const target = resolvePath(outPath);
  prepareBundleDir(target, read.dir);
  const files = ['index.html', ...assets.map(([rel]) => rel)];
  writeFileSync(join(target, MANIFEST), JSON.stringify({ files }));
  writeFileSync(join(target, 'index.html'), html);
  let bytes = Buffer.byteLength(html);
  for (const [rel, real] of assets) {
    const to = join(target, rel);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(real, to);
    bytes += statSync(to).size;
  }
  return { outPath: target, bytes, warnings: read.warnings, files };
}

function staticHtml(read, assets) {
  const data = inlineData(read, true);
  return assemble({ mode: 'static', config: { mode: 'static' }, data, title: data.title, assets });
}

/**
 * The static viewer of a canvas directory as one HTML text: every artboard, the tokens and the local assets inline, so
 * it opens from a file with no server. `assets` are the viewer's own files for a host that cannot read them from disk.
 * @returns {{html: string, title: string, warnings: Array<{path, message}>}}
 * @throws BuildError
 */
export function buildStaticHtml({ canvasDir, assets }) {
  const read = readCanvas(canvasDir);
  return { html: staticHtml(read, assets), title: canvasTitle(read.canvas), warnings: read.warnings };
}

/**
 * Builds the viewer for a canvas directory.
 *   mode 'static' (default): outPath is the HTML file.
 *   mode 'hosted': outPath is the bundle directory.
 * @returns {{outPath: string, bytes: number, warnings: Array<{path, message}>, files?: string[]}}
 * @throws BuildError with `.errors` (Array<{path, message}>) on any refusal.
 */
export function buildViewer({ canvasDir, outPath, mode = 'static' }) {
  if (mode !== 'static' && mode !== 'hosted') {
    throw new BuildError([err('mode', `unknown mode ${JSON.stringify(mode)}: expected "static" or "hosted"`)]);
  }
  const read = readCanvas(canvasDir);
  if (mode === 'hosted') return buildHostedBundle(read, outPath);

  const html = staticHtml(read);
  const target = resolvePath(outPath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, html);
  return { outPath: target, bytes: Buffer.byteLength(html), warnings: read.warnings };
}

// --- CLI ----------------------------------------------------------------

function usage() {
  return 'usage: node scripts/build-viewer.mjs <canvasDir> [--mode static|hosted] -o|--out <out.html|dir>';
}

function printErrors(errors) {
  for (const e of errors) {
    process.stderr.write(`  ${e.path || '?'}: ${e.message}\n`);
  }
}

export function main(argv = process.argv.slice(2)) {
  const canvasDir = argv[0] && !argv[0].startsWith('-') ? argv[0] : null;
  let outPath = null;
  let mode = 'static';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '-o' || argv[i] === '--out') outPath = argv[i + 1] ?? null;
    if (argv[i] === '--mode') mode = argv[i + 1] ?? '';
  }
  if (!canvasDir || !outPath || (mode !== 'static' && mode !== 'hosted')) {
    process.stderr.write(usage() + '\n');
    return 2;
  }
  try {
    const res = buildViewer({ canvasDir, outPath, mode });
    for (const w of res.warnings) {
      process.stderr.write(`warning — ${w.path}: ${w.message}\n`);
    }
    process.stdout.write(`built ${res.outPath} (${res.bytes} bytes)\n`);
    return 0;
  } catch (e) {
    if (e instanceof BuildError) {
      process.stderr.write(`molly-design: ${e.message}\n`);
      printErrors(e.errors);
    } else {
      process.stderr.write(`molly-design: unexpected failure: ${e?.stack ?? e}\n`);
    }
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main());
}

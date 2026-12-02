// design_check: format validation, index↔files consistency, the design linter,
// asset references and the viewer's render errors, as short lines a model can
// act on: "ERROR file:line — what is wrong → how to fix it".

import { realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';

import { validateArtboard, validateCanvas } from './validate.js';
import { lintArtboard, headlineFaces } from './lint.js';
import { earlierCanvases } from './registry.js';
import { lineIndex } from './html.js';
import { resolveInside } from './paths.js';
import { readCanvasFile, readIndex, readRuntime, listFiles, listBoards, tokensName } from './store.js';
import { dataJson, plainLine, age } from './agent-text.js';

const MAX_LINES = 60;
const STALE_REPORT_MS = 7 * 24 * 3600 * 1000;
// Each reference costs filesystem calls; an artboard has a handful.
const MAX_REFS = 500;
// A headline face may not repeat any of this many earlier canvases.
const RECENT_CANVASES = 3;
// Bounds on what that comparison reads: it runs after every write.
const MAX_CANVASES_READ = 10;
const MAX_BOARDS_READ = 24;

/**
 * A `files` entry as a name relative to the canvas folder. Artboards and the
 * index live only at its top, so "design/Main.dc.html" means "Main.dc.html".
 */
function toRelative(root, file) {
  const rel = (isAbsolute(file) ? relative(root, resolve(file)) : posix.normalize(file)).split('\\').join('/');
  const name = posix.basename(rel);
  if (name !== 'canvas.json' && !name.endsWith('.dc.html')) return rel;
  if (!isAbsolute(file)) return name;
  // an absolute path may spell the folder differently (a symlink)
  return rel.startsWith('..') && !sameFolder(dirname(file), root) ? rel : name;
}

function sameFolder(a, b) {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

function checkAsset(root, ref) {
  let path = ref.split(/[?#]/)[0];
  try {
    path = decodeURIComponent(path);
  } catch {}
  const normal = posix.normalize(path);
  if (!path || normal === '.') return null;
  if (normal === '..' || normal.startsWith('../') || normal.startsWith('/')) {
    return { message: `asset "${ref}" points outside the canvas folder`, fix: 'copy the file into the canvas folder and use a relative path' };
  }
  const at = resolveInside(root, normal);
  if (!at.error) return null;
  return {
    message: `asset "${ref}" cannot be used: ${at.error}`,
    fix: 'create the file inside the canvas folder, or remove the reference',
  };
}

// The references scripts/build-viewer.mjs inlines: it reads them from the whole
// source, script strings and unused tags included.
const BUILDER_REF_RES = [
  /\s(?:src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi,
  /<link\b[^<>]{0,2000}?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>"']+))/gi,
  /url\(\s*(?:"([^"]*)"|'([^']*)'|([^()'"\s]+))\s*\)/gi,
];
const EXTERNAL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

/** Whether publishing would copy a hidden file or one outside the folder. */
function wouldLeak(root, ref) {
  const hidden = (rel) => rel.split('/').some((part) => part.startsWith('.'));
  const spellings = [ref, ref.replace(/\/+$/, ''), ref.split(/[?#]/)[0]];
  return spellings.some((spelling) => {
    if (!spelling || spelling.includes('{{')) return false;
    // as the builder resolves it: the whole string is a path
    const abs = resolve(root, spelling);
    if (abs === root) return false;
    const rel = relative(root, abs).split('\\').join('/');
    if (hidden(rel) || isAbsolute(rel)) return true;
    const at = resolveInside(root, rel);
    return !!at.error && /hidden|symlink/.test(at.error);
  });
}

function leakingRefs(root, source) {
  const found = new Map(); // ref → line
  const seen = new Set();
  const lineAt = lineIndex(source);
  for (const re of BUILDER_REF_RES) {
    for (const m of source.matchAll(re)) {
      const ref = (m[1] ?? m[2] ?? m[3] ?? '').trim();
      if (!ref || seen.has(ref) || EXTERNAL_RE.test(ref) || /(^|\/)support\.js$/.test(ref)) continue;
      if (seen.size >= MAX_REFS) return { found, tooMany: true };
      seen.add(ref);
      if (ref.length > 1000 || wouldLeak(root, ref)) found.set(ref, lineAt(m.index));
    }
  }
  return { found, tooMany: false };
}

/** The canvas has a brand: its faces are given, so repeating them is right. */
const hasBrand = (root, canvas) =>
  readCanvasFile(root, tokensName(canvas)) !== null || !!canvas?.brand ||
  (Array.isArray(canvas?.designSystems) && canvas.designSystems.length > 0);

/** The type use of one artboard (see lintArtboard), or null when it cannot be read. */
function typeOf(root, name) {
  const source = readCanvasFile(root, name);
  return source === null ? null : lintArtboard(source, { path: name }).type;
}

const typesOf = (root, known = new Map()) =>
  listBoards(root).slice(0, MAX_BOARDS_READ).map((name) => known.get(name) ?? typeOf(root, name)).filter(Boolean);

/** The headline faces (lower-cased) of the last earlier canvases that chose any. */
function recentFaces(stateDir, root) {
  const used = new Set();
  let counted = 0;
  for (const other of earlierCanvases(stateDir, root).slice(0, MAX_CANVASES_READ)) {
    const faces = headlineFaces(typesOf(other));
    if (!faces.size) continue;
    for (const family of faces.keys()) used.add(family);
    if (++counted === RECENT_CANVASES) break;
  }
  return used;
}

/**
 * Headline faces this canvas shares with a recent one, reported on the first
 * checked artboard that uses each. Only this canvas's own names are quoted: the
 * others may belong to other projects.
 * @param {Map<string, object>} checked type use of the checked artboards
 */
function repeatedFaces(root, canvas, checked, stateDir) {
  if (!stateDir || !checked.size || hasBrand(root, canvas)) return [];
  let real = root;
  try {
    real = realpathSync(root);
  } catch {}
  const recent = recentFaces(stateDir, real);
  // most checks end here, before the rest of this canvas is read
  if (![...checked.values()].some((type) => type.headings.some((h) => recent.has(h.family)))) return [];
  const mine = headlineFaces(typesOf(root, checked));
  const found = [];
  for (const [family, name] of mine) {
    if (!recent.has(family)) continue;
    for (const [file, type] of checked) {
      const heading = type.headings.find((h) => h.family === family);
      if (!heading) continue;
      found.push({
        file,
        line: heading.line,
        message: `headline font "${name.slice(0, 60)}" repeats one of your last ${RECENT_CANVASES} canvases`,
        fix: 'new design: pick another face for this subject (design_reference taste, section 2) and change the font link too. Keep it when revising an existing design or when the user or a brand asked for it, and say so',
      });
      break;
    }
  }
  return found;
}

/**
 * @param {string} root canvas folder
 * @param {{files?: string[], now?: number, stateDir?: string}} [options] `files` limits the report;
 *   with `stateDir` the headline faces are compared with earlier canvases of the registry there
 * @returns {{errors: Finding[], warnings: Finding[], boards: number}}
 *   Finding = {file, line?, message, fix, code?, fromViewer?} — `fromViewer`
 *   marks what an open viewer reported, as opposed to what the source shows;
 *   `code` "unlisted" marks an artboard that canvas.json does not name.
 */
export function checkCanvas(root, { files, now = Date.now(), stateDir } = {}) {
  const errors = [];
  const warnings = [];
  const only = files?.length ? new Set(files.map((f) => toRelative(root, f))) : null;
  const wanted = (name) => !only || only.has(name);
  const push = (list, file, { line, message, fix }, fallbackFix) =>
    list.push({ file, line, message, fix: fix ?? fallbackFix });

  const index = readIndex(root);
  const boards = listBoards(root);
  let canvas = null;
  if (index.error) {
    push(errors, 'canvas.json', { message: index.error.replace(/^canvas\.json: /, ''), fix: 'write canvas.json as one valid JSON object' });
  } else {
    canvas = index.canvas;
    const entries = canvas.boards && typeof canvas.boards === 'object' ? canvas.boards : {};
    const result = validateCanvas(canvas, listFiles(root));
    for (const [list, found] of [[errors, result.errors], [warnings, result.warnings]]) {
      for (const finding of found) {
        const key = /^boards\/(.+?\.dc\.html)(\/|$)/.exec(finding.path ?? '')?.[1];
        if (only && !only.has('canvas.json') && !(key && only.has(key))) continue;
        push(list, 'canvas.json', finding, 'fix this field in canvas.json');
      }
    }
    for (const name of boards) {
      if (!Object.hasOwn(entries, name) && (wanted(name) || only?.has('canvas.json'))) {
        warnings.push({
          file: name,
          code: 'unlisted',
          message: 'artboard file is not listed in canvas.json',
          fix: `add "${name}" to "boards" (x, y, w, h) and to "order"`,
        });
      }
    }
  }

  const listed = new Set(boards);
  if (only) {
    for (const name of only) {
      if (name === 'canvas.json' || listed.has(name)) continue;
      if (name.endsWith('.dc.html')) {
        push(errors, name, { message: 'artboard file not found in the canvas folder', fix: `write ${name} beside canvas.json` });
      }
    }
  }

  const targets = boards.filter(wanted);
  const types = new Map(); // artboard → its type use
  for (const name of targets) {
    const source = readCanvasFile(root, name);
    if (source === null) {
      push(errors, name, { message: 'cannot be read (larger than 2 MB, or a link leaving the folder)', fix: 'keep artboards small, self-contained files inside the folder' });
      continue;
    }
    const format = validateArtboard(source, name);
    for (const e of format.errors) push(errors, name, e, 'fix what the message names (the format page is not bundled yet; design_reference has the examples)');
    for (const w of format.warnings) push(warnings, name, w, 'fix what the message names (the format page is not bundled yet; design_reference has the examples)');
    const lint = lintArtboard(source, { path: name, board: canvas?.boards?.[name] });
    for (const e of lint.errors) push(errors, name, e);
    for (const w of lint.warnings) push(warnings, name, w);
    types.set(name, lint.type);
    const checked = new Set();
    const leaks = leakingRefs(root, source);
    if (leaks.tooMany) {
      push(errors, name, { message: `more than ${MAX_REFS} file references — they cannot all be verified`, fix: 'reference fewer files from one artboard' });
    }
    for (const [ref, line] of leaks.found) {
      checked.add(ref);
      push(errors, name, {
        line,
        message: `"${ref.slice(0, 80)}" points at a hidden or outside file, which publishing would copy`,
        fix: 'reference only your own asset files inside the canvas folder',
      });
    }
    for (const asset of lint.assets) {
      if (checked.size >= MAX_REFS) break;
      if (checked.has(asset.ref)) continue;
      checked.add(asset.ref);
      const problem = checkAsset(root, asset.ref);
      if (problem) push(errors, name, { line: asset.line, ...problem });
    }
  }

  try {
    warnings.push(...repeatedFaces(root, canvas, types, stateDir));
  } catch {
    // advice about other canvases must never fail the check of this one
  }

  // What the viewer saw go wrong while drawing.
  const runtime = readRuntime(root);
  for (const name of targets) {
    const report = Object.hasOwn(runtime.errors, name) ? runtime.errors[name] : null;
    const at = Date.parse(report?.at);
    if (!report || !Array.isArray(report.errors) || !(now - at < STALE_REPORT_MS)) continue;
    let changed = false;
    try {
      changed = statSync(join(root, name)).mtimeMs > at + 500;
    } catch {}
    // errors first, so warnings cannot push them past the limit
    const ordered = [...report.errors].sort((a, b) => Number(a.level === 'warn') - Number(b.level === 'warn'));
    for (const seen of ordered.slice(0, 5)) {
      const soft = seen.level === 'warn';
      const message = `render ${soft ? 'warning' : 'error'} in the viewer (${age(report.at, now)}, text from the browser): ${dataJson(plainMessage(seen.message))}`;
      const finding = { file: name, line: Number.isInteger(seen.line) ? seen.line : undefined, message, fromViewer: true };
      if (changed) {
        warnings.push({ ...finding, message: `${message}, file changed since`, fix: 'it clears when the open viewer redraws the artboard' });
      } else if (soft) {
        warnings.push({ ...finding, fix: softFix(plainMessage(seen.message)) });
      } else {
        errors.push({ ...finding, fix: 'open the artboard source, fix the cause, and run design_check again' });
      }
    }
  }

  return { errors, warnings, boards: targets.length };
}

// The text comes from the browser: it only picks one of these recipes.
const SOFT_FIXES = [
  [/overflows board height/, 'make the screen fit: less content or tighter spacing, a taller board (h in canvas.json and $preview), or one container with min-height:0; overflow:auto that scrolls'],
  [/under the bottom bar/, 'the bar covers the last rows: show fewer of them, or make the container above the bar scroll (min-height:0; overflow:auto) with padding-bottom of at least the bar\'s height'],
];
const softFix = (message) =>
  SOFT_FIXES.find(([re]) => re.test(message))?.[1] ??
  'make the content fit the board (smaller type, wrapping, no fixed widths wider than the frame)';

const plainMessage = (value) => [...String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ')].slice(0, 300).join('');

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One finding as `LEVEL file:line — message → fix`. */
export function findingLine(level, { file, line, message, fix }) {
  // browser text arrives already escaped by dataJson; the rest is file content
  const clean = (s, max) => [...String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ')].slice(0, max).join('');
  const where = `${plainLine(file, 220)}${line ? `:${line}` : ''}`;
  return `${level} ${where} — ${clean(message, 600)} → ${clean(fix, 300)}`;
}

export function formatCheck({ errors, warnings, boards }, { maxLines = MAX_LINES } = {}) {
  const all = [...errors.map((f) => findingLine('ERROR', f)), ...warnings.map((f) => findingLine('WARN', f))];
  const lines = all.slice(0, maxLines);
  if (all.length > maxLines) lines.push(`… ${all.length - maxLines} more — fix these first`);
  lines.push(
    errors.length
      ? `FAILED — ${plural(errors.length, 'error')}, ${plural(warnings.length, 'warning')} (${plural(boards, 'artboard')} checked). Fix the errors, then run design_check again.`
      : `OK — ${plural(boards, 'artboard')} checked, ${plural(warnings.length, 'warning')}`,
  );
  return lines.join('\n');
}

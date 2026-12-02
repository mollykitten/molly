// Format validator for Molly Design: .dc.html artboards and canvas.json.
//
// Pure functions, no DOM. Structure (elements and attributes) comes from the
// tokenizer in ./html.js; script and hole rules are inspected with regexes per
// the format rules (the format reference (clean-room rewrite pending) + spec § Format).
// Every check returns {path, message} records (plus `line` and a `fix` recipe
// where known); `path` identifies the location (the artboard file path, or a
// JSON-pointer-ish location in the canvas index). Errors here also refuse the
// published build; design advice lives in ./lint.js instead.

import { parseHtml, walk, attr, lineIndex, MAX_DEPTH } from './html.js';
import { boardNameProblem, PAGE_ID_RE } from './names.js';
import { jsonPlace } from './text.js';

// [label shown in the message, how it is found, fix recipe]. The network ones
// mirror the patterns the runtime (support.js) refuses to execute.
const NETWORK_FIX = 'artboards have no network: put the data literally in the markup or in renderVals()';
const DOM_FIX = 'build all UI as <x-dc> markup with {{holes}}, <sc-for> and <sc-if>';
const FORBIDDEN_SCRIPT_PATTERNS = [
  ['innerHTML', /innerHTML/, DOM_FIX],
  ['appendChild', /appendChild/, DOM_FIX],
  ['document.write', /document\.write/, DOM_FIX],
  ['new Function', /new Function/, DOM_FIX],
  ['eval(', /\beval\s*\(/, DOM_FIX],
  ['fetch()', /\bfetch\s*\(/, NETWORK_FIX],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/, NETWORK_FIX],
  ['WebSocket', /\bWebSocket\b/, NETWORK_FIX],
  ['EventSource', /\bEventSource\b/, NETWORK_FIX],
  ['sendBeacon', /\bsendBeacon\b/, NETWORK_FIX],
  ['import()', /\bimport\s*\(/, NETWORK_FIX],
];

const FORBIDDEN_ELEMENTS = new Set(['iframe', 'frame', 'object', 'embed']);

// Native event-handler attribute names. A list rather than /^on/: props of a
// <dc-import> and attributes such as "only" must not be mistaken for handlers.
const HANDLER_ATTR_RE = /^on(abort|afterprint|animation\w+|auxclick|before\w+|begin|blur|cancel|canplay\w*|change|click|close|contextmenu|copy|cuechange|cut|dblclick|drag\w*|drop|durationchange|emptied|ended?|error|focus\w*|formdata|fullscreen\w+|gotpointercapture|hashchange|input|invalid|key\w+|load\w*|lostpointercapture|message|mouse\w+|paste|pause|play\w*|pointer\w+|popstate|progress|ratechange|repeat|reset|resize|scroll\w*|securitypolicyviolation|seek\w+|select\w*|slotchange|stalled|storage|submit|suspend|timeupdate|toggle|touch\w+|transition\w+|unhandledrejection|unload|visibilitychange|volumechange|waiting|wheel)$/;
const WHOLE_HOLE_RE = /^\s*\{\{[^{}]*\}\}\s*$/;
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href']);

// Spec narrows the verbatim format's editor set to these string values.
// `null` stays allowed: format.md reserves it for callback/object props.
// The narrowed set of the host plus the editors references/format.md teaches.
const ALLOWED_EDITORS = new Set(['text', 'color', 'number', 'select', 'boolean', 'size', 'int', 'float', 'range', 'enum']);

const BOARD_MIN = 40;
const BOARD_MAX = 8000;

const ALLOWED_SCRIPT_SRC = (url) =>
  url === './support.js' || /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//i.test(url);

// Everything between {{ }}: valid holes are dotted lookups, all else errors.
const HOLE_INNER_RE = /^[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*$/;

const DATA_PROPS_RE = /(?:^|\s)data-props\s*=\s*(?:"([^"]*)"|'([^']*)')/;
const DATA_PROPS_SCAN_RE = /(?:^|\s)data-props\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
// The value must START with data: — quoted (optional indent after the
// quote) or unquoted, e.g. <img src=data:image/png;base64,AAA>.
const SRC_ATTR_RE = /(?:^|\s)src\s*=\s*(?:["']\s*)?data:/gi;
const CSS_URL_RE = /url\(\s*(?:["']\s*)?data:/gi;

function decodeEntities(s) {
  // format.md: the runtime reads data-props with getAttribute, so HTML
  // entities decode before JSON.parse. `&amp;` last, as it escapes the rest.
  return s
    .replace(/&(?:#39|#x27|apos);/g, "'")
    .replace(/&(?:quot|#34|#x22);/g, '"')
    .replace(/&(?:lt|#60);/g, '<')
    .replace(/&(?:gt|#62);/g, '>')
    .replace(/&amp;/g, '&');
}

function matchAttr(attrs, name) {
  // Case-insensitive (SRC=...) and quote-style agnostic: legal HTML also
  // allows unquoted values (`src=data:...`), so mandatory quotes would
  // miss real bans.
  const re = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`,
    'i',
  );
  const m = re.exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

/**
 * `<tag …>body</tag>` blocks, found in one pass: a lazy regex over a file full
 * of unclosed tags is quadratic, and this runs inside the opencode service.
 * Same matches as /<tag\b([^>]*)>([\s\S]*?)<\/tag>/gi.
 */
function blocks(source, tag) {
  const lower = source.replace(/[A-Z]+/g, (m) => m.toLowerCase());
  const open = `<${tag}`;
  const close = `</${tag}>`;
  const out = [];
  for (let at = lower.indexOf(open); at !== -1; ) {
    if (/\w/.test(lower[at + open.length] ?? '')) {
      at = lower.indexOf(open, at + 1);
      continue;
    }
    const gt = lower.indexOf('>', at + open.length);
    if (gt === -1) break;
    const end = lower.indexOf(close, gt + 1);
    if (end === -1) break;
    out.push({
      offset: at,
      attrs: source.slice(at + open.length, gt),
      body: source.slice(gt + 1, end),
      bodyOffset: gt + 1,
      end: end + close.length,
    });
    at = lower.indexOf(open, end + close.length);
  }
  return out;
}

// Blank out script bodies (keeping every offset AND newline) so hole
// scanning never sees JS code — e.g. `${{ k: 1 }}` template-literal
// object shorthand.
function maskScriptBodies(source) {
  let masked = '';
  let last = 0;
  for (const s of blocks(source, 'script')) {
    masked += source.slice(last, s.bodyOffset) + s.body.replace(/[^\n]/g, ' ');
    last = s.bodyOffset + s.body.length;
  }
  masked += source.slice(last);
  return masked;
}

// Holes are only meaningful inside <x-dc>: in its text nodes and
// attribute values. Everything else that looks like a hole is literal
// data: CSS in <style> (incl. under <helmet>), data-props JSON, and
// anything outside <x-dc> altogether. Script bodies are already masked.
function scanHoles(masked) {
  const holes = [];
  for (const region of blocks(masked, 'x-dc')) {
    const base = region.offset;
    const text = masked.slice(base, region.end);
    const skip = blocks(text, 'style').map((st) => ({
      start: base + st.bodyOffset,
      end: base + st.bodyOffset + st.body.length,
    }));
    for (const p of text.matchAll(DATA_PROPS_SCAN_RE)) {
      const val = p[1] ?? p[2] ?? '';
      skip.push({
        start: base + p.index + p[0].length - val.length - 1,
        end: base + p.index + p[0].length - 1,
      });
    }
    skip.sort((a, b) => a.start - b.start);
    let next = 0;
    for (let at = text.indexOf('{{'); at !== -1; ) {
      const close = text.indexOf('}}', at + 2);
      if (close === -1) break;
      const start = base + at;
      const end = base + close + 2;
      while (next < skip.length && skip[next].end <= start) next++;
      if (!(next < skip.length && skip[next].start < end)) {
        holes.push({ offset: start, inner: text.slice(at + 2, close) });
      }
      at = text.indexOf('{{', close + 2);
    }
  }
  return holes;
}

/** Structural rules that need real elements rather than text matches. */
function checkStructure(source, add) {
  const { root, errors } = parseHtml(source);
  const deep = errors.find((e) => e.kind === 'too-deep');
  if (deep) {
    add(`markup nested deeper than ${MAX_DEPTH} levels — nothing below this can be checked`, {
      line: deep.line,
      fix: 'flatten the structure (and close the tags that were left open)',
    });
  }
  let xdc = 0;
  let support = false;
  walk(root, (el) => {
    if (el.type !== 'element') return;
    if (el.name === 'x-dc') xdc++;
    if (el.name === 'script' && attr(el, 'src') === './support.js') support = true;
    if (FORBIDDEN_ELEMENTS.has(el.name)) {
      add(`<${el.name}> is not allowed (no nested documents or plugins in an artboard)`, {
        line: el.line,
        fix: 'draw the content as markup in <x-dc>, or show an image file instead',
      });
    }
    if (el.name === 'meta' && String(attr(el, 'http-equiv') ?? '').trim().toLowerCase() === 'refresh') {
      add('<meta http-equiv="refresh"> navigates away from the artboard', { line: el.line, fix: 'remove it' });
    }
    const isImport = el.name === 'dc-import' || el.name === 'x-import';
    for (const a of el.attrs) {
      if (!isImport && HANDLER_ATTR_RE.test(a.name) && !WHOLE_HOLE_RE.test(a.value)) {
        add(`inline JavaScript in ${a.name}="…" is not part of the format`, {
          line: a.line,
          fix: `write onClick="{{ handler }}" and return handler from renderVals()`,
        });
      }
      if (URL_ATTRS.has(a.name) && /^javascript:/i.test(a.value.replace(/[\u0000- ]/g, ''))) {
        add(`javascript: URL in ${a.name}="…" is not allowed`, {
          line: a.line,
          fix: 'use a real <button onClick="{{ handler }}"> or a link to another artboard',
        });
      }
    }
  });
  if (!support) {
    add('missing <script src="./support.js"></script>', { fix: 'add that exact line inside <head>' });
  }
  if (xdc === 0) {
    add('missing <x-dc> — all artboard markup lives inside one <x-dc> element', {
      fix: 'wrap the markup in <x-dc>…</x-dc> inside <body>',
    });
  } else if (xdc > 1) {
    add(`found ${xdc} <x-dc> elements — an artboard has exactly one <x-dc>`, { fix: 'merge them into one' });
  }
}

export function validateArtboard(html, path) {
  const errors = [];
  const warnings = [];
  const add = (message, extra = {}) => errors.push({ path, message, ...extra });

  const source = String(html ?? '');
  const scripts = blocks(source, 'script');
  const lineAt = lineIndex(source);
  const lineCol = (offset) => ({ line: lineAt(offset), column: offset - source.lastIndexOf('\n', offset - 1) });

  // 0. Required structure, forbidden elements and attributes.
  checkStructure(source, add);

  // 1. Script blocks: src whitelist + forbidden DOM/network patterns.
  for (const s of scripts) {
    const src = matchAttr(s.attrs, 'src');
    if (src !== null && !ALLOWED_SCRIPT_SRC(src)) {
      add(`<script src="${src}">: only ./support.js and Google Fonts scripts are allowed`, {
        line: lineAt(s.offset),
        fix: 'remove it; write the logic in the data-dc-script block',
      });
    }
    for (const [label, re, fix] of FORBIDDEN_SCRIPT_PATTERNS) {
      const found = re.exec(s.body);
      if (found) {
        add(`forbidden pattern "${label}" in script`, {
          line: lineAt(s.bodyOffset + found.index),
          fix,
        });
      }
    }
  }

  // 2. data: URIs — in any src attribute and in CSS url().
  for (const _m of source.matchAll(SRC_ATTR_RE)) {
    add('data: URI in src attribute is not allowed (use files next to the artboard)');
  }
  for (const _m of source.matchAll(CSS_URL_RE)) {
    add('data: URI in url() is not allowed (use files next to the artboard)');
  }

  // 3. Holes — dotted lookups only, never expressions. The scan is
  // scoped to <x-dc> (text nodes + attribute values), script bodies are
  // masked first, and each error carries its position.
  const masked = maskScriptBodies(source);
  for (const hole of scanHoles(masked)) {
    if (HOLE_INNER_RE.test(hole.inner.trim())) continue;
    const { line, column } = lineCol(hole.offset);
    errors.push({
      path,
      offset: hole.offset,
      line,
      column,
      message: `hole "{{${hole.inner}}}" at line ${line}, column ${column}: only dotted lookups ({{ path.to.value }}) are allowed — compute expressions in renderVals()`,
    });
  }

  // 4. data-props — single JSON object on the dc script tag.
  for (const s of scripts) {
    const m = DATA_PROPS_RE.exec(s.attrs);
    if (!m) continue;
    const raw = decodeEntities(m[1] ?? m[2] ?? '');
    let props;
    try {
      props = JSON.parse(raw);
    } catch (e) {
      add(`data-props: invalid JSON${jsonPlace(e)}`);
      continue;
    }
    if (!props || typeof props !== 'object' || Array.isArray(props)) {
      add('data-props: expected a JSON object');
      continue;
    }
    for (const [key, def] of Object.entries(props)) {
      if (key.startsWith('$')) {
        // Metadata keys (their contract, e.g. $preview) ride inside data-props
        // but are not editable props — no editor/default required (ledger ruling).
        continue;
      }
      if (!def || typeof def !== 'object' || Array.isArray(def)) {
        add(`data-props.${key}: prop definition must be an object`);
        continue;
      }
      if (def.editor !== null && !ALLOWED_EDITORS.has(def.editor)) {
        const shown = def.editor === undefined ? 'undefined' : JSON.stringify(def.editor);
        add(
          `data-props.${key}.editor: ${shown} — allowed: text, color, number, select, boolean, size (or null)`,
        );
      }
      if (!('default' in def)) {
        add(`data-props.${key}: missing "default"`);
      }
    }
  }

  return { errors, warnings };
}

export function validateCanvas(json, existingFiles = null) {
  const errors = [];
  const warnings = [];
  const add = (path, message) => errors.push({ path, message });

  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    add('', 'canvas.json: expected a JSON object');
    return { errors, warnings };
  }

  if (json.v !== 3) {
    add('v', `"v" must be 3, got ${JSON.stringify(json.v) ?? 'undefined'}`);
  }

  const boards = json.boards;
  if (!boards || typeof boards !== 'object' || Array.isArray(boards)) {
    add('boards', '"boards" must be an object of board entries');
    return { errors, warnings };
  }

  const pages = Array.isArray(json.pages) ? json.pages : [];
  pages.forEach((p, i) => {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !PAGE_ID_RE.test(p.id)) {
      add(`pages/${i}`, `pages[${i}].id must match [A-Za-z0-9_-]{1,40}, got ${JSON.stringify(p?.id) ?? 'undefined'}`);
    }
  });
  const pageIds = new Set(
    pages
      .filter((p) => p && typeof p === 'object' && typeof p.id === 'string')
      .map((p) => p.id),
  );

  const keys = Object.keys(boards);
  for (const key of keys) {
    const boardPath = `boards/${key}`;
    const nameProblem = boardNameProblem(key);
    if (nameProblem) add(boardPath, `board key ${JSON.stringify(key)} ${nameProblem}`);
    const b = boards[key];
    if (!b || typeof b !== 'object' || Array.isArray(b)) {
      add(boardPath, 'board entry must be an object');
      continue;
    }
    for (const dim of ['w', 'h']) {
      const v = b[dim];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < BOARD_MIN || v > BOARD_MAX) {
        add(
          `${boardPath}/${dim}`,
          `boards["${key}"].${dim} must be a number in ${BOARD_MIN}–${BOARD_MAX}, got ${
            JSON.stringify(v) ?? 'undefined'
          }`,
        );
      }
    }
    if (b.page !== undefined) {
      if (typeof b.page !== 'string' || !pageIds.has(b.page)) {
        add(
          `${boardPath}/page`,
          `board "${key}" references page ${JSON.stringify(b.page)}, which has no entry in "pages"`,
        );
      }
    }
  }

  const order = json.order;
  if (!Array.isArray(order)) {
    add('order', '"order" must be an array of board keys');
  } else {
    const inOrder = new Set();
    order.forEach((key, i) => {
      if (typeof key !== 'string' || !Object.hasOwn(boards, key)) {
        add(`order/${i}`, `order[${i}] ${JSON.stringify(key)} does not match a board key`);
      } else {
        inOrder.add(key);
      }
    });
    for (const key of keys) {
      if (!inOrder.has(key)) {
        add('order', `"order" does not cover board "${key}"`);
      }
    }
  }

  if (existingFiles !== null && existingFiles !== undefined) {
    const files = new Set(existingFiles);
    for (const key of keys) {
      if (boardNameProblem(key) === null && !files.has(key)) {
        errors.push({
          path: `boards/${key}`,
          message: `boards key "${key}" has no matching file`,
          fix: `write ${key} beside canvas.json, or remove it from "boards" and "order"`,
        });
      }
    }
  }

  return { errors, warnings };
}

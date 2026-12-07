/*!
 * Molly Design — src/export.js
 * What an export of a canvas is made of, built on the server where the canvas folder is:
 *  - a render document per artboard: the artboard source with its local assets as data: URIs, the runtime inline, a
 *    strict CSP and a small boot script. The desktop loads it in a hidden window and takes a PNG or a PDF of it;
 *  - the static viewer (scripts/build-viewer.mjs, mode static): every artboard in one HTML file that opens offline.
 *
 * The render document never talks to the viewer, the live server or Molly: its CSP allows inline scripts (the runtime
 * evaluates the artboard's logic), data: assets and the two Google Fonts hosts the canvas frames allow, nothing else.
 */
import { BuildError, buildStaticHtml, inlineAssets, readCanvas } from '../scripts/build-viewer.mjs';

/** The `<script src="./support.js">` of an artboard: the runtime is inlined instead. Same pattern as viewer/frames.js. */
const SUPPORT_TAG_RE =
  /<script\b[^>]*\bsrc\s*=\s*(?:"[^"]*support\.js"|'[^']*support\.js'|[^\s>]*support\.js)[^>]*>\s*<\/script\s*>\s*/gi;

const CSP = [
  ["default-src", "'none'"],
  ['script-src', "'unsafe-inline'", "'unsafe-eval'", 'data:'],
  ['style-src', "'unsafe-inline'", 'data:', 'https://fonts.googleapis.com'],
  ['font-src', 'https://fonts.gstatic.com', 'data:'],
  ['img-src', 'data:', 'blob:'],
  ['media-src', 'data:', 'blob:'],
  ['connect-src', "'none'"],
  ['form-action', "'none'"],
  ['frame-src', "'none'"],
  ['worker-src', "'none'"],
  ['object-src', "'none'"],
  ['base-uri', "'none'"],
]
  .map((parts) => parts.join(' '))
  .join('; ');

/**
 * Mounts the artboard the way viewer/frame.js does, then waits for its fonts and images, lets finite animations and
 * transitions finish, pauses endless ones, and reports on `window.__MOLLY_RENDER__` that the frame is still. The host
 * polls that object; the artboard could write it too, which only changes its own picture.
 */
const BOOT = `(function () {
  'use strict';
  var report = { ready: false, errors: [], height: 0 };
  window.__MOLLY_RENDER__ = report;
  var config = window.__MOLLY_RENDER_CONFIG__ || {};
  function fail(message) {
    if (report.errors.length < 20) report.errors.push(String(message).slice(0, 500));
  }
  window.addEventListener('error', function (event) { fail(event && event.message ? event.message : 'script error'); });
  function frames() {
    return new Promise(function (resolve) {
      requestAnimationFrame(function () { requestAnimationFrame(function () { resolve(); }); });
    });
  }
  function images() {
    return Promise.all(Array.prototype.map.call(document.images, function (img) {
      return img.decode ? img.decode().catch(function () {}) : null;
    }));
  }
  function freeze() {
    if (document.getAnimations) {
      document.getAnimations().forEach(function (animation) {
        try {
          var timing = animation.effect && animation.effect.getComputedTiming();
          if (timing && isFinite(timing.endTime)) animation.finish();
          else animation.pause();
        } catch (e) {
          try { animation.pause(); } catch (ignored) {}
        }
      });
    }
    var style = document.createElement('style');
    style.textContent = '*,*::before,*::after{caret-color:transparent !important}';
    (document.head || document.documentElement).appendChild(style);
  }
  function boot() {
    var script = document.querySelector('script[type="text/x-dc"][data-dc-script]');
    if (script && script.getAttribute('data-props') !== null) {
      var ok = false;
      try {
        var parsed = JSON.parse(script.getAttribute('data-props'));
        ok = !!parsed && typeof parsed === 'object' && !Array.isArray(parsed);
      } catch (e) {}
      if (!ok) {
        script.removeAttribute('data-props');
        fail('data-props: invalid JSON, artboard shown with default values');
      }
    }
    try {
      window.ArtRuntime.mount({
        root: document.body,
        props: config.props || {},
        filename: config.filename,
        onError: function (err) {
          fail((err && err.path ? '[' + err.path + '] ' : '') + (err && err.message ? err.message : String(err)));
        },
      });
    } catch (e) {
      fail(e && e.message ? e.message : String(e));
    }
    var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    var limit = new Promise(function (resolve) { setTimeout(resolve, 8000); });
    Promise.race([Promise.all([fonts, images()]), limit])
      .then(frames)
      // The first layout can ask for a face that was not requested yet: wait for the fonts once more.
      .then(function () { return Promise.race([document.fonts ? document.fonts.ready : null, limit]); })
      .then(function () { freeze(); return frames(); })
      .then(function () {
        report.height = Math.ceil(document.documentElement.scrollHeight);
        report.ready = true;
      });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();`;

/** JSON safe inside <script>: not a single '<'. */
function scriptJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function inlinable(name, source) {
  // "</script" would close the element early; "<!--" can put the tokenizer into the escaped state.
  if (/<\/script|<!--/i.test(source)) throw new BuildError([{ path: name, message: `${name} cannot be inlined` }]);
  return source;
}

/**
 * The document the desktop renders for one artboard.
 * @param {{source: string, support: string, filename: string, props?: object}} input the artboard's source with its
 *   assets already inline, and the runtime's text
 * @returns {string}
 */
export function renderDocument({ source, support, filename, props }) {
  const body = String(source ?? '')
    .replace(/^﻿/, '')
    .replace(/^(\s*(?:<!--[\s\S]*?-->\s*)*)<!doctype[^>]*>/i, '$1')
    .replace(SUPPORT_TAG_RE, '');
  const close = '</scr' + 'ipt>';
  return (
    '<!doctype html><html><head>' +
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">` +
    '<meta charset="utf-8">' +
    '<meta name="referrer" content="no-referrer">' +
    '<meta name="color-scheme" content="light">' +
    `<script>window.__MOLLY_RENDER_CONFIG__=${scriptJson({ filename, props: props ?? {} })};${close}` +
    `<script>${inlinable('support.js', support)}${close}` +
    `<script>${BOOT}${close}` +
    body
  );
}

/** The paper of a printed artboard, as canvas.json names it. */
const paperOf = (board) => (board?.paper === 'a4' || board?.paper === 'letter' ? board.paper : undefined);

/**
 * The artboards of a canvas folder, in canvas order (`order`, then any left out), each with its render document.
 * Validates the canvas like the static build does and throws its BuildError.
 * @param {{canvasDir: string, support: string, boards?: string[]}} input `boards`: only these files (keys of `boards`)
 * @returns {{title: string, boards: Array<{key: string, title: string, width: number, height: number, paper?: string, flow: boolean, html: string}>, warnings: Array<{path, message}>}}
 */
export function exportBoards({ canvasDir, support, boards }) {
  const read = readCanvas(canvasDir);
  const index = read.canvas.boards ?? {};
  const keys = Object.keys(index);
  const listed = Array.isArray(read.canvas.order) ? read.canvas.order.filter((key) => keys.includes(key)) : [];
  const ordered = [...listed, ...keys.filter((key) => !listed.includes(key))];
  const wanted = boards ? ordered.filter((key) => boards.includes(key)) : ordered;
  const unknown = boards ? boards.filter((key) => !keys.includes(key)) : [];
  if (unknown.length) {
    throw new BuildError(unknown.map((key) => ({ path: key, message: `no artboard "${key}" in canvas.json` })));
  }
  const errors = [];
  const out = wanted.map((key) => {
    const board = index[key];
    const source = inlineAssets(read.sources.get(key) ?? '', read.dir, key, errors);
    const paper = paperOf(board);
    return {
      key,
      title: typeof board.title === 'string' && board.title ? board.title : key.replace(/\.dc\.html$/, ''),
      width: board.w,
      height: board.h,
      ...(paper ? { paper } : {}),
      flow: board.print === 'flow',
      html: renderDocument({ source, support, filename: key }),
    };
  });
  if (errors.length) throw new BuildError(errors);
  const title = typeof read.canvas.title === 'string' && read.canvas.title ? read.canvas.title : 'Molly Design';
  return { title, boards: out, warnings: read.warnings };
}

/**
 * The static viewer of the canvas: one HTML file, every artboard, local assets inline. Google Fonts stay links.
 * @param {{canvasDir: string, assets?: object}} input `assets`: the viewer's files, for a host that cannot read them
 */
export function exportHtml({ canvasDir, assets }) {
  return buildStaticHtml({ canvasDir, assets });
}

/**
 * A file name for an export: the title's words, no path characters, never empty.
 * @param {string} title
 */
export function exportName(title) {
  const name = String(title ?? '')
    .normalize('NFC')
    .replace(/\.dc\.html$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80)
    .replace(/[\s.]+$/, '');
  // Windows keeps these names for devices, with any extension: `CON.png` cannot be written there.
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name) ? `${name}_` : name || 'Design';
}

/** Messages of a BuildError (or any error), for a tool result or a toast. */
export function exportErrors(error) {
  if (error instanceof BuildError || Array.isArray(error?.errors)) {
    return error.errors.map((e) => (e.path ? `${e.path}: ${e.message}` : e.message));
  }
  return [String(error?.message ?? error)];
}

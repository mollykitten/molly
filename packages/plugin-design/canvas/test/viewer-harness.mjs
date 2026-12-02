// Shared scaffolding for viewer tests: building a canvas from strings, starting the host in jsdom,
// faking the iframe side of the protocol and running the frame srcdoc in a separate window.
// jsdom does not execute srcdoc and does not know sandbox: the frame is checked separately, and
// real isolation is in the browser.
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { JSDOM, VirtualConsole } from 'jsdom';

import { buildViewer } from '../scripts/build-viewer.mjs';

export const plain = (v) => JSON.parse(JSON.stringify(v));

const require = createRequire(import.meta.url);
const idl = require(require.resolve('jsdom').replace(/api\.js$/, 'generated/idl/utils.js'));

/**
 * A trusted MessageEvent, as from a real postMessage: dispatchEvent from a script
 * would give isTrusted === false, and jsdom's postMessage does not fill in source.
 */
export function deliverMessage(w, data, source) {
  const event = idl.implForWrapper(new w.MessageEvent('message', { data, source }));
  event.isTrusted = true;
  idl.implForWrapper(w)._dispatch(event);
}
export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

export function board({ markup = '<div><h1>{{title}}</h1></div>', props, script, title = 'B' } = {}) {
  const dataProps = props ? ` data-props='${typeof props === 'string' ? props : JSON.stringify(props)}'` : '';
  const logic = script ?? `class Component extends DCLogic { renderVals() { return { title: this.props.title ?? '${title}' }; } }`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title><script src="./support.js"></${'script'}></head>
<body>
<x-dc>${markup}</x-dc>
<script type="text/x-dc" data-dc-script${dataProps}>
${logic}
</${'script'}>
</body></html>`;
}

/** A temporary canvas: { 'Main.dc.html': source, ... } + canvas.json. */
export function makeCanvasDir(files, canvas) {
  const dir = mkdtempSync(join(tmpdir(), 'kc-v-'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  writeFileSync(join(dir, 'canvas.json'), JSON.stringify(canvas));
  return dir;
}

export function buildHtml(dir) {
  const out = join(mkdtempSync(join(tmpdir(), 'kc-vo-')), 'viewer.html');
  buildViewer({ canvasDir: dir, outPath: out });
  return readFileSync(out, 'utf8');
}

export function bootHtml(html, { url = 'http://localhost/viewer.html', options = {}, width, height, globals = {}, hash } = {}) {
  const problems = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => problems.push(`jsdomError: ${e.message}`));
  vc.on('error', (...a) => problems.push(`console.error: ${a.join(' ')}`));
  const dom = new JSDOM(html, {
    url: hash ? url + hash : url,
    runScripts: 'dangerously',
    virtualConsole: vc,
    beforeParse(w) {
      w.__KC_OPTIONS__ = { motion: false, ...options };
      if (width) Object.defineProperty(w, 'innerWidth', { configurable: true, writable: true, value: width });
      if (height) Object.defineProperty(w, 'innerHeight', { configurable: true, writable: true, value: height });
      Object.assign(w, globals);
    },
  });
  // jsdom with a synchronous build sends DOMContentLoaded later; wake it right away.
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded', { bubbles: true }));
  dom.problems = problems;
  return dom;
}

export const V = (dom) => dom.window.DesignViewer;
export const $ = (dom, id) => dom.window.document.getElementById(id);
export const q = (dom, sel) => dom.window.document.querySelector(sel);
export const qa = (dom, sel) => [...dom.window.document.querySelectorAll(sel)];
export const section = (dom, key) => q(dom, `.kc-frame[data-board="${key}"]`);
export const ui = (dom, key) => q(dom, `.kc-board-ui[data-board="${key}"]`);
export const shield = (dom, key) => ui(dom, key).querySelector('.kc-shield');
export const label = (dom, key) => ui(dom, key).querySelector('.kc-label');

export function click(dom, node, init = {}) {
  node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
}

export function key(dom, k, init = {}, target) {
  const e = new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  (target ?? dom.window.document.body).dispatchEvent(e);
  return e;
}

/** Replaces the iframe side of a board: records what was sent and can reply. */
export function fakeFrame(dom, name) {
  const slot = V(dom).frames().slot(name);
  const sent = [];
  slot.iframe.contentWindow.postMessage = (m) => sent.push(plain(m));
  const emit = (type, payload = {}, { source = slot.iframe.contentWindow, nonce = slot.nonce } = {}) => {
    dom.window.dispatchEvent(
      new dom.window.MessageEvent('message', { data: { type, nonce, ...payload }, source }),
    );
  };
  const last = (type) => sent.filter((m) => m.type === type).at(-1);
  return { slot, sent, emit, last, ready: () => emit('kc:ready', { mounted: true }) };
}

/**
 * Runs the frame document in a separate window; parent.postMessage is intercepted.
 * Like the host, after load it hands the frame the nonce (init: false means do not).
 */
export async function runFrame(srcdoc, { stub, init = true, nonce = 'test-nonce' } = {}) {
  const sent = [];
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('error', (...a) => errors.push(a.join(' ')));
  const dom = new JSDOM(srcdoc, {
    url: 'http://localhost/frame',
    runScripts: 'dangerously',
    virtualConsole: vc,
    beforeParse(w) {
      // In a separate window parent === window: messages to the "host" go to this spy.
      w.postMessage = (m) => sent.push(plain(m));
      if (stub) stub(w);
    },
  });
  await new Promise((r) => dom.window.addEventListener('load', r));
  const w = dom.window;
  /** A message from the host (source === parent). */
  const send = (data, source = w) => deliverMessage(w, data, source);
  if (init) send({ type: 'kc:init', nonce });
  return {
    dom,
    window: w,
    document: w.document,
    sent,
    errors,
    of: (type) => sent.filter((m) => m.type === type),
    send,
  };
}

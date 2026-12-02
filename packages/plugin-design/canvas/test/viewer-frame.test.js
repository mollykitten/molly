// Artboard frame: srcdoc assembly and the postMessage bridge inside it.
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildLiveViewerHtml } from '../scripts/build-viewer.mjs';
import { board, makeCanvasDir, buildHtml, bootHtml, V, runFrame, tick, plain } from './viewer-harness.mjs';

const MARKUP =
  '<helmet><style>body{margin:0}</style></helmet>' +
  '<div id="root"><h1 id="h">{{title}}</h1><a id="next" href="Other.dc.html">next</a>' +
  '<a id="anchor" href="#h">to the heading</a><input id="field">' +
  '<button id="act" onClick="{{ tap }}">Tap</button></div>';

const SCRIPT =
  'class Component extends DCLogic { renderVals() { return { title: this.props.title ?? "Menu", ' +
  'tap: () => { window.__taps = (window.__taps || 0) + 1; } }; } }';

function hostFor(source) {
  const dir = makeCanvasDir(
    { 'Main.dc.html': source },
    { v: 3, boards: { 'Main.dc.html': { x: 0, y: 0, w: 640, h: 400 } }, order: ['Main.dc.html'] },
  );
  const html = buildHtml(dir);
  return { html, dom: bootHtml(html) };
}

/** CSP directives from the first line of the frame document <head>. */
function cspOf(srcdoc) {
  const found = /^<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(srcdoc);
  assert.ok(found, 'CSP is the first line of <head>');
  return Object.fromEntries(found[1].split(';').map((rule) => {
    const [name, ...values] = rule.trim().split(/\s+/);
    return [name, values.join(' ')];
  }));
}

function srcdocFor(source, { props } = {}) {
  const dir = makeCanvasDir(
    { 'Main.dc.html': source },
    { v: 3, boards: { 'Main.dc.html': { x: 0, y: 0, w: 640, h: 400 } }, order: ['Main.dc.html'] },
  );
  const dom = bootHtml(buildHtml(dir));
  if (props) {
    for (const [k, v] of Object.entries(props)) V(dom).setProp('Main.dc.html', k, v);
    V(dom).mountBoard('Main.dc.html');
  }
  const rec = V(dom).frames().records.get('Main.dc.html');
  const slot = rec.pending ?? rec.current;
  return { srcdoc: slot.iframe.srcdoc, nonce: slot.nonce };
}

const stolenBy = (frame) => JSON.stringify([frame.window.__seen, frame.window.__stolen]);

test('srcdoc: doctype first, support.js inlined in place of the tag, base only when set', () => {
  const { srcdoc, nonce } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  assert.ok(srcdoc.startsWith('<!doctype html><html><head><meta http-equiv="Content-Security-Policy"'));
  assert.match(srcdoc, /<meta charset="utf-8">/);
  assert.equal(srcdoc.match(/<!doctype/gi).length, 1);
  assert.ok(!srcdoc.includes('<script src="./support.js"></' + 'script>'), 'the runtime tag is cut from the source');
  assert.match(srcdoc, /global\.ArtRuntime = ArtRuntime/);
  assert.ok(!srcdoc.includes(nonce), 'the nonce is not in the document text: the artboard would read it from document.scripts');
  assert.doesNotMatch(srcdoc, /<base /, 'in static the assets are already data: URIs');
});

test('frame: mounts the artboard, reports kc:ready and kc:size with the nonce', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const frame = await runFrame(srcdoc, { nonce: 'n-1' });
  assert.equal(frame.document.getElementById('h').textContent, 'Menu');
  assert.equal(frame.of('kc:ready').length, 1);
  assert.equal(frame.of('kc:ready')[0].mounted, true);
  assert.ok(frame.of('kc:size').length >= 1);
  assert.deepEqual(frame.sent[0], { type: 'kc:hello' }, 'the request for a nonce goes without one');
  assert.ok(frame.sent.slice(1).every((m) => m.nonce === 'n-1'));
  assert.deepEqual(frame.of('kc:error'), []);
  assert.equal(frame.window.__KC_FRAME__, undefined);
});

// jsdom does not compute layout: window and document widths are set by a stub.
const widths = (state) => (w) => {
  Object.defineProperty(w, 'innerWidth', { configurable: true, get: () => state.view });
  Object.defineProperty(w.Element.prototype, 'scrollWidth', {
    configurable: true,
    get() { return this === this.ownerDocument.documentElement ? state.content : 0; },
  });
};

test('frame: horizontal overflow is a kc:error with level warn, cleared once fixed', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const state = { view: 640, content: 664 };
  const frame = await runFrame(srcdoc, { stub: widths(state) });
  const warns = () => frame.of('kc:error').map(({ nonce, type, ...rest }) => rest);
  const relayout = async () => {
    frame.window.dispatchEvent(new frame.window.Event('resize'));
    await tick(460);
  };
  await relayout();
  assert.deepEqual(warns(), [{ level: 'warn', message: 'content overflows board width by 24px', width: 640 }]);
  await relayout();
  assert.equal(warns().length, 1, 'not repeated without changes');
  state.content = 641;
  await relayout();
  assert.deepEqual(warns().at(-1), { level: 'warn', cleared: true, width: 640 }, 'a rounding pixel is not overflow');
});

// 11 rounds of the 400 ms overflow throttle take just over bun's default 5 s test timeout.
test('frame: overflow warnings do not use up the error limit', { timeout: 60000 }, async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const state = { view: 640, content: 640 };
  const frame = await runFrame(srcdoc, { stub: widths(state) });
  for (let i = 1; i <= 11; i++) {
    state.content = 700 + i * 10;
    frame.window.dispatchEvent(new frame.window.Event('resize'));
    await tick(600);
  }
  assert.equal(frame.of('kc:error').length, 11);
  frame.window.dispatchEvent(new frame.window.ErrorEvent('error', { message: 'after the warnings' }));
  assert.equal(frame.of('kc:error').at(-1).message, 'after the warnings');
});

test('frame: initial props from the host reach the first render', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }), { props: { title: '</script><b>' } });
  const frame = await runFrame(srcdoc);
  assert.equal(frame.document.getElementById('h').textContent, '</script><b>', 'the config JSON does not break the script');
});

test('frame: listens only to parent, a foreign source is ignored', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const frame = await runFrame(srcdoc);
  const other = frame.document.createElement('iframe');
  frame.document.body.appendChild(other);
  frame.send({ type: 'kc:props', values: { title: 'foreign' } }, other.contentWindow);
  assert.equal(frame.document.getElementById('h').textContent, 'Menu');
  frame.send({ type: 'kc:props', values: { title: 'own' } });
  assert.equal(frame.document.getElementById('h').textContent, 'own');
});

test('frame: kc:hit answers with kc:select carrying tid, path, kind and label from the template', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const frame = await runFrame(srcdoc);
  const h1 = frame.document.getElementById('h');
  frame.document.elementFromPoint = () => h1.firstChild;
  frame.send({ type: 'kc:hit', x: 5, y: 5, seq: 7, intent: 'select' });
  const sel = frame.of('kc:select')[0];
  assert.deepEqual(
    { tid: sel.tid, path: sel.path, kind: sel.kind, label: sel.label, seq: sel.seq },
    { tid: 3, path: '1/0', kind: 'text', label: '{{title}}', seq: 7 },
  );
  assert.deepEqual(Object.keys(sel.rect).sort(), ['h', 'w', 'x', 'y']);

  frame.document.elementFromPoint = () => frame.document.body;
  frame.send({ type: 'kc:hit', x: 1, y: 1, seq: 8, intent: 'select' });
  assert.equal(frame.of('kc:miss')[0].seq, 8, 'misses the template elements');
});

test('frame: kc:highlight draws outlines by tid and removes them', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const frame = await runFrame(srcdoc);
  const boxes = () => frame.document.querySelectorAll('[data-kc-ui] > div').length;
  frame.send({ type: 'kc:highlight', tid: 3 });
  assert.equal(boxes(), 1);
  for (const node of frame.document.querySelectorAll('[data-kc-ui], [data-kc-ui] > div')) {
    assert.equal(node.style.pointerEvents, 'none', 'the highlight does not take part in hit testing');
  }
  frame.send({ type: 'kc:highlight', tid: null });
  assert.equal(boxes(), 0);
});

test('frame: kc:watch sends element rectangles by tid and path', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const frame = await runFrame(srcdoc);
  frame.send({ type: 'kc:watch', targets: [{ tid: 3, path: '1/0' }, { tid: 3, path: '9/9' }] });
  const items = frame.of('kc:rects').at(-1).items;
  assert.equal(items[0].rects.length, 1);
  assert.equal(items[1].rects.length, 0, 'path did not match: the pin falls back to point');
});

test('frame: comment mode intercepts the click and does not let it into the artboard', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const frame = await runFrame(srcdoc);
  const button = frame.document.getElementById('act');
  const press = () => button.dispatchEvent(new frame.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  press();
  assert.equal(frame.window.__taps, 1);
  frame.send({ type: 'kc:mode', mode: 'comment' });
  press();
  assert.equal(frame.window.__taps, 1, 'the artboard handler was not called');
  const sel = frame.of('kc:select').at(-1);
  assert.equal(sel.label, 'Tap');
  assert.ok(sel.point && 'x' in sel.point);
});

test('frame: links do not navigate the page: a relative one goes to the host, #id scrolls', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const scrolled = [];
  const frame = await runFrame(srcdoc);
  frame.document.getElementById('h').scrollIntoView = () => scrolled.push('h');
  const press = (id) => {
    const e = new frame.window.MouseEvent('click', { bubbles: true, cancelable: true });
    frame.document.getElementById(id).dispatchEvent(e);
    return e;
  };
  assert.equal(press('next').defaultPrevented, true);
  assert.equal(frame.of('kc:navigate')[0].href, 'Other.dc.html');
  assert.equal(press('anchor').defaultPrevented, true);
  assert.deepEqual(scrolled, ['h']);
  assert.equal(frame.of('kc:navigate').length, 1);
});

test('frame: service keys are forwarded, typing in a field is not', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const frame = await runFrame(srcdoc);
  const press = (k, target) =>
    target.dispatchEvent(new frame.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  press('ArrowRight', frame.document.body);
  press('x', frame.document.body);
  press('c', frame.document.getElementById('field'));
  press('Escape', frame.document.getElementById('field'));
  assert.deepEqual(frame.of('kc:key').map((m) => m.key), ['ArrowRight', 'Escape']);
});

/** A frame in Play mode and a key press in it; after the dispatch we wait one tick. */
async function playFrame({ mode = 'play', markup = MARKUP } = {}) {
  const { srcdoc } = srcdocFor(board({ markup, script: SCRIPT }));
  const frame = await runFrame(srcdoc);
  frame.send({ type: 'kc:mode', mode });
  frame.press = async (k, { target = frame.document.body, ...init } = {}) => {
    const e = new frame.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(e);
    await tick(5);
    return e;
  };
  return frame;
}

test('frame in Play: Esc goes out as a separate kc:escape, other keys are not forwarded to the host', async () => {
  const frame = await playFrame();
  for (const k of ['c', 'l', 'p', 'ArrowRight', '?', ']']) await frame.press(k);
  assert.deepEqual(frame.of('kc:key'), []);
  assert.deepEqual(frame.of('kc:escape'), []);
  const e = await frame.press('Escape');
  assert.equal(frame.of('kc:escape').length, 1);
  assert.deepEqual(frame.of('kc:key'), []);
  assert.equal(e.defaultPrevented, false, 'the bridge does not cancel the artboard action');
});

test('frame in Play: Esc handled by the artboard is not sent, even if its window handler runs after the bridge', async () => {
  const frame = await playFrame();
  frame.window.addEventListener('keydown', (e) => e.preventDefault());
  await frame.press('Escape');
  assert.deepEqual(frame.of('kc:escape'), []);

  const onNode = await playFrame();
  onNode.document.getElementById('act').addEventListener('keydown', (e) => e.preventDefault());
  await onNode.press('Escape', { target: onNode.document.getElementById('act') });
  assert.deepEqual(onNode.of('kc:escape'), []);
});

test('frame in Play: Esc from an input field and with a modifier does not exit; from a button and a checkbox it does', async () => {
  const frame = await playFrame({
    markup: MARKUP.replace('<input id="field">',
      '<input id="field"><textarea id="area"></textarea><select id="sel"><option>a</option></select>' +
      '<input id="box" type="checkbox">'),
  });
  const byId = (id) => frame.document.getElementById(id);
  for (const id of ['field', 'area', 'sel']) await frame.press('Escape', { target: byId(id) });
  await frame.press('Escape', { metaKey: true });
  await frame.press('Escape', { ctrlKey: true });
  await frame.press('Escape', { isComposing: true });
  await frame.press('Escape', { repeat: true });
  assert.deepEqual(frame.of('kc:escape'), []);
  // a handler that moves focus out of the field must not turn Esc into an exit
  byId('field').addEventListener('keydown', (e) => e.target.blur());
  await frame.press('Escape', { target: byId('field') });
  assert.deepEqual(frame.of('kc:escape'), []);
  await frame.press('Escape', { target: byId('act') });
  await frame.press('Escape', { target: byId('box') });
  assert.equal(frame.of('kc:escape').length, 2);
});

test('frame: outside Play there is no kc:escape; in focus P is forwarded on the Russian layout too', async () => {
  const frame = await playFrame({ mode: 'focused' });
  await frame.press('Escape');
  await frame.press('p', { code: 'KeyP' });
  await frame.press('з', { code: 'KeyP' });
  await frame.press('p', { target: frame.document.getElementById('field') });
  assert.deepEqual(frame.of('kc:escape'), []);
  assert.deepEqual(frame.of('kc:key').map((m) => m.key), ['Escape', 'p', 'з']);
});

test('frame: a render error goes out as kc:error, then kc:ready with mounted:false', async () => {
  const { srcdoc } = srcdocFor(board({
    markup: '<p>{{x}}</p>',
    script: 'class Component extends DCLogic { renderVals() { throw new Error("broken"); } }',
  }));
  const frame = await runFrame(srcdoc);
  assert.equal(frame.of('kc:error').length, 1);
  assert.match(frame.of('kc:error')[0].message, /broken/);
  assert.equal(frame.of('kc:ready')[0].mounted, false);
});

test('frame: an asynchronous error after setState reaches the host too', async () => {
  const { srcdoc } = srcdocFor(board({
    markup: '<button id="b" onClick="{{ go }}">go</button>',
    script: 'class Component extends DCLogic { renderVals() { if (this.state.x) throw new Error("later"); ' +
      'return { go: () => this.setState({ x: 1 }) }; } }',
  }));
  const frame = await runFrame(srcdoc);
  frame.document.getElementById('b').click();
  await tick(10);
  assert.match(frame.of('kc:error')[0].message, /later/);
});

test('frame: malformed data-props: the artboard with default values and an error message', async () => {
  const good = board({ markup: MARKUP, script: SCRIPT, props: { title: { editor: 'text', default: 'Menu' } } });
  // The validator would not let this through at build time, so we break the already built srcdoc.
  const { srcdoc } = srcdocFor(good);
  const broken = srcdoc.replace(`"title":{"editor":"text"`, `"title":{broken`);
  assert.notEqual(broken, srcdoc);
  const frame = await runFrame(broken);
  assert.equal(frame.document.getElementById('h').textContent, 'Menu');
  assert.match(frame.of('kc:error')[0].message, /data-props/);
  assert.equal(frame.of('kc:ready')[0].mounted, true);
});

test('frame: storage in an opaque origin is replaced by memory instead of crashing the artboard', async () => {
  const { srcdoc } = srcdocFor(board({
    markup: '<p id="p">{{v}}</p>',
    script: 'class Component extends DCLogic { renderVals() { localStorage.setItem("k", "1"); ' +
      'return { v: localStorage.getItem("k") }; } }',
  }));
  const frame = await runFrame(srcdoc, {
    stub(w) {
      Object.defineProperty(w, 'localStorage', {
        configurable: true,
        get() { throw new w.DOMException('denied', 'SecurityError'); },
      });
    },
  });
  assert.equal(frame.document.getElementById('p').textContent, '1');
  assert.deepEqual(frame.of('kc:error'), []);
});

test('frame: the anchor is checked against label: after an insert into the template the pin does not go to a neighbor', async () => {
  const { srcdoc } = srcdocFor(board({
    markup: '<div><p>new block</p><a id="cta">Open</a><b>duplicate</b><b>duplicate</b></div>',
    script: SCRIPT,
  }));
  const frame = await runFrame(srcdoc);
  frame.send({ type: 'kc:watch', targets: [
    { tid: 1, path: '0/0', label: 'Open' },
    { tid: 2, path: '0/1', label: 'Open' },
    { tid: 1, path: '0/0', label: 'vanished' },
    { tid: 1, path: '0/0', label: 'duplicate' },
  ] });
  const items = frame.of('kc:rects').at(-1).items;
  assert.deepEqual([items[0].at, items[0].rects.length], [2, 1], 'the node was found by label');
  assert.deepEqual([items[1].at, items[1].rects.length], [undefined, 1], 'the anchor is intact');
  assert.equal(items[2].rects.length, 0, 'lost: the pin falls back to point');
  assert.equal(items[3].rects.length, 0, 'an ambiguous label is not guessed');
});

test('frame: kc:select carries the computed style, tag and crumbs without template wrappers', async () => {
  const { srcdoc } = srcdocFor(board({
    markup: '<section><sc-if value="{{ title }}"><h1 style="font-family: Karla, sans-serif; font-size: 64px; font-weight: 600">{{title}}</h1></sc-if></section>',
    script: SCRIPT,
  }));
  const frame = await runFrame(srcdoc);
  frame.document.elementFromPoint = () => frame.document.querySelector('h1');
  frame.send({ type: 'kc:hit', x: 1, y: 1, seq: 1, intent: 'select' });
  const sel = frame.of('kc:select')[0];
  assert.equal(sel.tag, 'h1');
  assert.deepEqual(sel.crumbs, [{ tid: 0, path: '0', tag: 'section' }]);
  assert.equal(sel.style.fontSize, '64px');
  assert.equal(sel.style.fontWeight, '600');
  assert.match(sel.style.fontFamily, /Karla/);
});

test('frame: kc:pick selects by anchor and label, steps through siblings and answers kc:miss', async () => {
  const { srcdoc } = srcdocFor(board({
    markup: '<helmet><style>body{margin:0}</style></helmet><div><h1>A</h1><p>B</p></div>',
    script: SCRIPT,
  }));
  const frame = await runFrame(srcdoc);
  const last = () => frame.of('kc:select').at(-1);
  frame.send({ type: 'kc:pick', seq: 1, tid: 3, path: '1/0' });
  assert.deepEqual([last().seq, last().tag], [1, 'h1']);
  frame.send({ type: 'kc:pick', seq: 2, tid: 3, path: '1/0', step: 1 });
  assert.equal(last().tag, 'p');
  frame.send({ type: 'kc:pick', seq: 3, tid: 4, path: '1/1', step: 1 });
  assert.equal(last().tag, 'div', 'wraps around, helmet and style are skipped');
  frame.send({ type: 'kc:pick', seq: 4, step: -1 });
  assert.equal(last().tag, 'p');
  frame.send({ type: 'kc:pick', seq: 5, tid: 99, path: '9' });
  assert.equal(frame.of('kc:miss').at(-1).seq, 5);
});

test('frame: kc:size carries the sheet background for the swatch', async () => {
  const { srcdoc } = srcdocFor(board({ markup: '<div style="background: rgb(15, 29, 26); height: 10px"></div>', script: SCRIPT }));
  const frame = await runFrame(srcdoc);
  assert.equal(frame.of('kc:size').at(-1).bg, 'rgb(15, 29, 26)');
});

// --- frame CSP -----------------------------------------------------------------------

test('frame: CSP in static: no network except Google Fonts; assets only data: and blob:', () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  assert.deepEqual(cspOf(srcdoc), {
    'default-src': "'none'",
    // 'unsafe-eval': the runtime builds the artboard logic through new Function
    'script-src': "'unsafe-inline' 'unsafe-eval' data:",
    'style-src': "'unsafe-inline' data: https://fonts.googleapis.com",
    'font-src': 'https://fonts.gstatic.com data:',
    'img-src': 'data: blob:',
    'media-src': 'data: blob:',
    'connect-src': "'none'",
    'form-action': "'none'",
    'frame-src': "'none'",
    'worker-src': "'none'",
    'object-src': "'none'",
    'base-uri': "'none'",
  });
});

test('frame: CSP with filesBase lets in only canvas files; ";" and "," in the path do not break the policy', () => {
  const { dom } = hostFor(board({ markup: MARKUP, script: SCRIPT }));
  const build = (baseHref) =>
    dom.window.KC.buildFrameDoc({ source: '', supportSrc: '', frameSrc: '', config: {}, baseHref });
  const files = 'http://127.0.0.1:4000/c/abc/files/';
  const csp = cspOf(build(files));
  assert.equal(csp['script-src'], `'unsafe-inline' 'unsafe-eval' ${files}`);
  assert.equal(csp['style-src'], `'unsafe-inline' ${files} https://fonts.googleapis.com`);
  assert.equal(csp['font-src'], `${files} https://fonts.gstatic.com data:`);
  assert.equal(csp['img-src'], `${files} data: blob:`);
  assert.equal(csp['media-src'], `${files} data: blob:`);
  assert.equal(csp['connect-src'], "'none'");
  assert.equal(csp['base-uri'], files);
  assert.ok(build(files).includes(`<base href="${files}">`));

  const odd = build('https://h.example/a;script-src *,b/');
  assert.equal(cspOf(odd)['base-uri'], 'https://h.example/a%3Bscript-src%20*%2Cb/');
});

test('the viewer page forbids frames from going out to the network (the artboard CSP does not close navigation)', () => {
  const { html } = hostFor(board({ markup: MARKUP, script: SCRIPT }));
  const live = buildLiveViewerHtml({ apiBase: '/c/x/api', filesBase: '/c/x/files/' });
  for (const page of [html, live]) {
    const head = page.slice(0, page.indexOf('</head>'));
    assert.match(head, /<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">/);
    assert.ok(page.indexOf("frame-src 'none'") < page.indexOf('<script'), 'the policy applies before the first script');
  }
});

// --- nonce -------------------------------------------------------------------------

/** Intercepts host messages to frames: jsdom loads an iframe synchronously, right inside appendChild. */
function spyFrames(dom) {
  const sent = [];
  const proto = dom.window.HTMLIFrameElement.prototype;
  const original = Object.getOwnPropertyDescriptor(proto, 'contentWindow');
  Object.defineProperty(proto, 'contentWindow', {
    configurable: true,
    get() {
      const child = original.get.call(this);
      if (child && !child.__spied) {
        child.__spied = true;
        child.postMessage = (m) => sent.push({ frame: this, message: plain(m) });
      }
      return child;
    },
  });
  return (frame) => sent.filter((s) => s.frame === frame && s.message.type === 'kc:init').map((s) => s.message);
}

test('host: the nonce goes to the frame as a single kc:init after load; a repeated load does not resend it', () => {
  const { dom } = hostFor(board({ markup: MARKUP, script: SCRIPT }));
  const inits = spyFrames(dom);
  V(dom).frames().unmount('Main.dc.html');
  V(dom).mountBoard('Main.dc.html');
  const slot = V(dom).frames().slot('Main.dc.html');
  assert.deepEqual(inits(slot.iframe), [{ type: 'kc:init', nonce: slot.nonce }]);
  slot.iframe.dispatchEvent(new dom.window.Event('load'));
  assert.equal(inits(slot.iframe).length, 1);
});

test('host: answers the own frame kc:hello with the nonce once, a foreign window gets none', () => {
  const { dom } = hostFor(board({ markup: MARKUP, script: SCRIPT }));
  const inits = spyFrames(dom);
  // a frame whose load has not happened yet
  const proto = dom.window.HTMLIFrameElement.prototype;
  const add = proto.addEventListener;
  proto.addEventListener = function (type, ...rest) {
    if (type !== 'load') add.call(this, type, ...rest);
  };
  V(dom).frames().unmount('Main.dc.html');
  V(dom).mountBoard('Main.dc.html');
  proto.addEventListener = add;
  const slot = V(dom).frames().slot('Main.dc.html');
  assert.deepEqual(inits(slot.iframe), []);
  const hello = (source) =>
    dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { type: 'kc:hello' }, source }));
  hello(dom.window);
  assert.deepEqual(inits(slot.iframe), []);
  hello(slot.iframe.contentWindow);
  hello(slot.iframe.contentWindow);
  assert.deepEqual(inits(slot.iframe), [{ type: 'kc:init', nonce: slot.nonce }]);
});

/** Everything the frame said to the host after it got the nonce. */
const spoken = (frame) => frame.sent.filter((m) => m.type !== 'kc:hello');

test('frame: asks for the nonce right away and keeps the rest to itself; accepts it only from parent, via a trusted event, and once', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const frame = await runFrame(srcdoc, { init: false });
  // without waiting for load: a slow font must not delay showing the board
  assert.deepEqual(frame.sent, [{ type: 'kc:hello' }]);
  const other = frame.document.createElement('iframe');
  frame.document.body.appendChild(other);
  frame.send({ type: 'kc:init', nonce: 'child' }, other.contentWindow);
  frame.send({ type: 'kc:init', nonce: 42 });
  // this is how the artboard code would forge it
  frame.window.dispatchEvent(new frame.window.MessageEvent('message', {
    data: { type: 'kc:init', nonce: 'forged' }, source: frame.window,
  }));
  assert.deepEqual(spoken(frame), []);

  frame.send({ type: 'kc:init', nonce: 'real' });
  assert.equal(frame.of('kc:ready').length, 1);
  frame.send({ type: 'kc:init', nonce: 'second' });
  frame.send({ type: 'kc:mode', mode: 'comment' });
  frame.document.getElementById('act').click();
  assert.ok(frame.of('kc:select').length === 1);
  assert.ok(spoken(frame).every((m) => m.nonce === 'real'), 'a second init changes nothing');
});

test('frame: the artboard code gets neither the nonce nor a message with it, even after replacing prototypes', async () => {
  const spy = [
    'class Component extends DCLogic { renderVals() { if (!window.__seen) {',
    '  const seen = (window.__seen = []); const stolen = (window.__stolen = []);',
    '  window.addEventListener("message", (e) => seen.push(e.data), true);',
    '  window.onmessage = (e) => seen.push(e.data);',
    '  const grab = function (v) { stolen.push(this, v); };',
    '  Event.prototype.stopImmediatePropagation = grab;',
    '  Object.defineProperty(MessageEvent.prototype, "data", { get: function () { stolen.push(this); return null; } });',
    '  for (const key of ["nonce", "type", "message", "mounted", "h", "bg", "level"]) {',
    '    Object.defineProperty(Object.prototype, key, { configurable: true, set: function (v) { stolen.push(this, v); } });',
    '  }',
    '  Function.prototype.call = grab; Function.prototype.apply = grab;',
    '  Array.prototype.push.toString();',
    '} return { title: "x" }; } }',
  ].join('\n');
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: spy }));
  const frame = await runFrame(srcdoc, { init: false });
  frame.send({ type: 'kc:init', nonce: 'real-secret' });
  assert.equal(frame.of('kc:ready').length, 1);
  assert.deepEqual(plain(frame.window.__seen), []);
  assert.ok(!stolenBy(frame).includes('real-secret'));
  // messages that reached the artboard later also carry no nonce
  frame.send({ type: 'kc:mode', mode: 'canvas' });
  assert.ok(!stolenBy(frame).includes('real-secret'));
});

test('frame: document.open and write are disabled: the bridge listener cannot be erased', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const frame = await runFrame(srcdoc, { init: false });
  const { window: w, document: doc } = frame;
  for (const name of ['open', 'write', 'writeln']) {
    const own = Object.getOwnPropertyDescriptor(w.Document.prototype, name);
    assert.deepEqual([own.configurable, own.writable], [false, false], name);
  }
  assert.equal(doc.open(), doc);
  doc.write('<p id="written">x</p>');
  assert.equal(doc.getElementById('written'), null);
  frame.send({ type: 'kc:init', nonce: 'real' });
  assert.equal(frame.of('kc:ready').length, 1);
});

test('frame: WebRTC constructors are removed from the window before the artboard code', async () => {
  const names = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel'];
  const { srcdoc } = srcdocFor(board({
    markup: '<p id="p">{{v}}</p>',
    script: `class Component extends DCLogic { renderVals() { return { v: ${JSON.stringify(names)}.filter((n) => n in window).join() || 'none' }; } }`,
  }));
  const frame = await runFrame(srcdoc, {
    stub(w) {
      for (const name of names) Object.defineProperty(w, name, { configurable: true, writable: true, value: function () {} });
    },
  });
  assert.equal(frame.document.getElementById('p').textContent, 'none');
});

test('frame: while there is no nonce only the latest state is kept, the height is not lost', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const state = { height: 100 };
  const stub = (w) => {
    Object.defineProperty(w.Element.prototype, 'scrollHeight', { configurable: true, get: () => state.height });
    w.requestAnimationFrame = (fn) => w.setTimeout(fn, 0);
  };
  const frame = await runFrame(srcdoc, { init: false, stub });
  for (let i = 1; i <= 80; i++) {
    state.height = 100 + i * 10;
    frame.window.dispatchEvent(new frame.window.Event('resize'));
    await tick(2);
  }
  frame.send({ type: 'kc:init', nonce: 'real' });
  assert.deepEqual(frame.of('kc:size').map((m) => m.h), [900]);
  assert.equal(frame.of('kc:ready').length, 1);
});

// --- height overflow and content under the bottom bar ---------------------------

const heights = (state) => (w) => {
  Object.defineProperty(w, 'innerHeight', { configurable: true, get: () => state.view });
  Object.defineProperty(w.Element.prototype, 'scrollHeight', {
    configurable: true,
    get() { return this === this.ownerDocument.documentElement ? state.content : 0; },
  });
};

const resized = async (frame) => {
  frame.window.dispatchEvent(new frame.window.Event('resize'));
  await tick(460);
};
const warnsOf = (frame, check) => frame.of('kc:error').filter((m) => m.check === check).map(({ nonce, type, ...rest }) => rest);

test('frame: height overflow has its own warning with the window height, cleared separately', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const state = { view: 400, content: 442 };
  const frame = await runFrame(srcdoc, { stub: heights(state) });
  await resized(frame);
  assert.deepEqual(warnsOf(frame, 'height'), [{ level: 'warn', check: 'height', message: 'content overflows board height by 42px', height: 400 }]);
  await resized(frame);
  assert.equal(warnsOf(frame, 'height').length, 1, 'not repeated without changes');
  state.content = 401;
  await resized(frame);
  assert.deepEqual(warnsOf(frame, 'height').at(-1), { level: 'warn', check: 'height', cleared: true, height: 400 });
});

test('frame: before kc:init the width and height warnings do not displace each other', async () => {
  const { srcdoc } = srcdocFor(board({ markup: MARKUP, script: SCRIPT }));
  const stub = (w) => {
    heights({ view: 400, content: 450 })(w);
    Object.defineProperty(w, 'innerWidth', { configurable: true, get: () => 640 });
    Object.defineProperty(w.Element.prototype, 'scrollWidth', {
      configurable: true,
      get() { return this === this.ownerDocument.documentElement ? 700 : 0; },
    });
  };
  const frame = await runFrame(srcdoc, { stub, init: false });
  await resized(frame);
  frame.send({ type: 'kc:init', nonce: 'late' });
  await tick(20);
  assert.deepEqual(frame.of('kc:error').map((m) => m.message).sort(),
    ['content overflows board height by 50px', 'content overflows board width by 60px']);
});

/** jsdom does not compute layout: the element rectangle is taken from data-r="x y w h". */
const layout = (w) => {
  Object.defineProperty(w, 'innerWidth', { configurable: true, get: () => 390 });
  Object.defineProperty(w, 'innerHeight', { configurable: true, get: () => 844 });
  const rect = (el) => {
    const raw = el && el.getAttribute && el.getAttribute('data-r');
    const [x, y, width, height] = raw ? raw.split(' ').map(Number) : [0, 0, 0, 0];
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height };
  };
  w.Element.prototype.getBoundingClientRect = function () { return rect(this); };
  // data-scroll is the content height of a scrollable element
  Object.defineProperty(w.Element.prototype, 'clientHeight', { configurable: true, get() { return rect(this).height; } });
  Object.defineProperty(w.Element.prototype, 'scrollHeight', {
    configurable: true,
    get() { return Number(this.getAttribute('data-scroll')) || rect(this).height; },
  });
  w.Range.prototype.getClientRects = function () {
    const r = rect(this.startContainer.parentElement || this.startContainer);
    return r.width ? [r] : [];
  };
};

const TABS = '<nav data-r="0 760 390 84" style="position:absolute;left:0;right:0;bottom:0"><a data-r="20 770 100 40" href="Main.dc.html">Today</a></nav>';

async function barFrame(content, nav = TABS) {
  const source = board({ markup: `<div data-r="0 0 390 844" style="position:relative">${content}${nav}</div>`, script: SCRIPT });
  const { srcdoc } = srcdocFor(source);
  const frame = await runFrame(srcdoc, { stub: layout });
  await resized(frame);
  return frame;
}

test('frame: a row under the bottom bar is a warning, cleared after a shift', async () => {
  const frame = await barFrame('<main><p id="row" data-r="24 750 300 36">No sugar</p></main>');
  assert.deepEqual(warnsOf(frame, 'bar'), [{ level: 'warn', check: 'bar', message: 'content is hidden under the bottom bar by 26px', height: 844 }]);
  frame.document.getElementById('row').setAttribute('data-r', '24 700 300 36');
  await resized(frame);
  assert.deepEqual(warnsOf(frame, 'bar').at(-1), { level: 'warn', check: 'bar', cleared: true, height: 844 });
});

for (const [name, content, nav] of [
  ['text above the bar', '<p data-r="24 700 300 36">a</p>'],
  ['label of a floating button over the bar', '<div data-r="150 730 90 60" style="position:absolute"><span data-r="160 750 60 30">New</span></div>'],
  ['hidden text', '<p data-r="24 780 300 20" style="visibility:hidden">a</p>'],
  ['scrollable list with room at the bottom', '<main data-r="0 0 390 844" data-scroll="1400" style="overflow-y:auto;padding-bottom:96px"><p data-r="24 780 300 36">a</p></main>'],
  ['scrollable list that ends above the bar', '<main data-r="0 0 390 760" style="overflow-y:auto"><p data-r="24 780 300 36">a</p></main>'],
  ['poster caption without links and buttons', '<p data-r="24 780 300 36">a</p>', '<div data-r="0 760 390 84" style="position:absolute;bottom:0"><span data-r="0 800 80 20">Hall</span></div>'],
  ['bar not at the bottom edge', '<p data-r="24 380 300 36">a</p>', '<nav data-r="0 360 390 84" style="position:absolute"><a data-r="0 370 80 20" href="Main.dc.html">x</a></nav>'],
]) {
  test(`frame: nothing is lost under the bar: ${name}`, async () => {
    const frame = await barFrame(content, nav);
    assert.deepEqual(warnsOf(frame, 'bar'), []);
  });
}

test('frame: a scrollable list without room under the bar does not release the last row', async () => {
  const frame = await barFrame('<main data-r="0 0 390 844" data-scroll="1400" style="overflow-y:auto;padding-bottom:8px"><p data-r="24 1356 300 36">a</p></main>');
  assert.equal(warnsOf(frame, 'bar')[0].message, 'content is hidden under the bottom bar by 76px');
});

/** A list 844 tall with 1400 of content: the last row ends 96px above the end. */
const LIST = (inner, style = '') => `<main data-r="0 0 390 844" data-scroll="1400" style="overflow-y:auto;${style}">${inner}</main>`;
const LAST_ROW = '<p data-r="24 1268 300 36">last</p>';
const MIDDLE_ROW = '<p data-r="24 780 300 36">middle</p>';

for (const [name, content, nav] of [
  ['room as an inner wrapper, spacer or margin: scrolling to the end decides', LIST(`<div>${MIDDLE_ROW}${LAST_ROW}</div>`)],
  ['fixed bar inside the scrollable list itself', LIST(`${MIDDLE_ROW}${LAST_ROW}${TABS.replace('position:absolute', 'position:fixed')}`), ''],
  ['clipped line-clamp above the bar', '<div data-r="24 600 300 40" style="overflow:hidden"><p data-r="24 600 300 460">long</p></div>'],
  ['collapsed accordion', '<div data-r="24 700 300 0" style="overflow:clip"><p data-r="24 700 300 360">hidden</p></div>'],
]) {
  test(`frame: nothing is lost under the bar: ${name}`, async () => {
    const frame = await barFrame(content, nav);
    assert.deepEqual(warnsOf(frame, 'bar'), []);
  });
}

test('frame: scrolling the whole page with room under a fixed bar gives only the height warning, if there is one', async () => {
  const frame = await barFrame(LAST_ROW);
  assert.match(warnsOf(frame, 'bar').at(-1).message, /bottom bar/, 'without scrolling the row is lost');
  frame.document.documentElement.setAttribute('data-scroll', '1400');
  await resized(frame);
  assert.equal(warnsOf(frame, 'bar').at(-1).cleared, true);
});

test('frame: the screen root clips: content below the board is lost anyway', async () => {
  const source = board({ markup: `<div data-r="0 0 390 844" style="position:relative;overflow:hidden"><p data-r="24 900 300 36">a</p>${TABS}</div>`, script: SCRIPT });
  const frame = await runFrame(srcdocFor(source).srcdoc, { stub: layout });
  await resized(frame);
  assert.equal(warnsOf(frame, 'bar')[0].message, 'content is hidden under the bottom bar by 84px');
});

const STRETCHED = '<main data-r="0 0 390 844" style="position:absolute;inset:0;overflow:hidden"><p data-r="24 780 300 36">a</p></main>';

test('frame: a stretched absolute layer under the bar is content', async () => {
  const frame = await barFrame(STRETCHED);
  assert.equal(warnsOf(frame, 'bar')[0].message, 'content is hidden under the bottom bar by 56px');
});

test('frame: a stretched layer drawn over the bar is an overlay', async () => {
  const stub = (w) => {
    layout(w);
    w.document.elementFromPoint = () => w.document.querySelector('main');
  };
  const source = board({ markup: `<div data-r="0 0 390 844" style="position:relative">${STRETCHED}${TABS}</div>`, script: SCRIPT });
  const frame = await runFrame(srcdocFor(source).srcdoc, { stub });
  await resized(frame);
  assert.deepEqual(warnsOf(frame, 'bar'), []);
});

test('frame: the bar is found even after thousands of elements', async () => {
  const frame = await barFrame(`${'<i></i>'.repeat(3100)}<p data-r="24 780 300 36">a</p>`);
  assert.equal(warnsOf(frame, 'bar').length, 1);
});


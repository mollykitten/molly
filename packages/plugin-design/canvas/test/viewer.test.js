// Viewer host in static mode: boards, camera, selection, focus, pages,
// inspector, notes, theme. Frames are faked (jsdom does not execute srcdoc).
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  board, makeCanvasDir, buildHtml, bootHtml, V, $, q, qa, section, ui, shield, label,
  click, key, fakeFrame, plain, tick,
} from './viewer-harness.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = buildHtml(join(REPO, 'fixtures', 'spring-menu'));
const MAIN = 'Main.dc.html';
const OPT = 'Option-B.dc.html';

const boot = (opts) => bootHtml(FIXTURE, opts);

function simpleCanvas(canvas, files) {
  const sources = files ?? Object.fromEntries(Object.keys(canvas.boards).map((k) => [k, board({ title: k })]));
  return bootHtml(buildHtml(makeCanvasDir(sources, { v: 3, order: Object.keys(canvas.boards), ...canvas })));
}

const cam = (dom) => plain(V(dom).state.camera);
const screenRect = (dom, name) => {
  const c = cam(dom);
  const s = section(dom, name).style;
  return {
    x: parseFloat(s.left) * c.z + c.x,
    y: parseFloat(s.top) * c.z + c.y,
    w: parseFloat(s.width) * c.z,
    h: parseFloat(s.height) * c.z,
  };
};
const pointer = (dom, node, type, init) =>
  node.dispatchEvent(new dom.window.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, ...init }));
const wheel = (dom, node, init) => {
  const e = new dom.window.WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
  node.dispatchEvent(e);
  return e;
};

// --- boards and isolation ----------------------------------------------------------

test('boards: one frame per boards entry, geometry from canvas.json, z from order', () => {
  const dom = boot();
  const a = section(dom, MAIN);
  const b = section(dom, OPT);
  assert.deepEqual([a.style.left, a.style.top, a.style.width, a.style.height], ['0px', '0px', '640px', '400px']);
  assert.equal(b.style.left, '760px');
  assert.equal(a.style.zIndex, '1');
  assert.equal(b.style.zIndex, '2', 'the second in order sits higher');
  assert.equal(qa(dom, '.kc-frame > iframe').length, 2);
  assert.deepEqual(dom.problems, []);
});

test('isolation: sandbox is exactly "allow-scripts", the document goes through srcdoc, referrer is off', () => {
  const dom = boot();
  for (const frame of qa(dom, 'iframe')) {
    assert.equal(frame.getAttribute('sandbox'), 'allow-scripts');
    assert.equal(frame.getAttribute('referrerpolicy'), 'no-referrer');
    assert.ok(frame.srcdoc.includes('window.__KC_FRAME__='));
    assert.equal(frame.getAttribute('src'), null);
  }
});

test('isolation: artboard markup does not reach the host DOM, the artboard runtime does not run in the host', () => {
  const dom = boot();
  assert.equal(dom.window.ArtRuntime, undefined);
  assert.equal(dom.window.DCLogic, undefined);
  assert.equal(q(dom, 'x-dc'), null);
  assert.equal(qa(dom, 'h1').length, 1, 'only the canvas heading itself');
});

test('host protocol: messages are accepted only from the frame own contentWindow and with its nonce', () => {
  const dom = boot();
  const a = fakeFrame(dom, MAIN);
  const b = fakeFrame(dom, OPT);
  const errors = () => plain(V(dom).frames().slot(MAIN).errors ?? []);

  a.emit('kc:error', { message: 'from a foreign frame' }, { source: b.slot.iframe.contentWindow });
  a.emit('kc:error', { message: 'from the window itself' }, { source: dom.window });
  a.emit('kc:error', { message: 'foreign nonce' }, { nonce: b.slot.nonce });
  dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
    data: { type: 'kc:error', nonce: a.slot.nonce, message: 'no source' },
  }));
  assert.deepEqual(errors(), []);
  assert.deepEqual(plain(V(dom).frames().slot(OPT).errors ?? []), [], 'and the neighbor got nothing either');

  a.emit('kc:error', { message: 'genuine' });
  assert.deepEqual(errors().map((e) => e.message), ['genuine']);
});

test('board error: an overlay with the text on top of its own board; no agent buttons in static', () => {
  const dom = boot();
  const a = fakeFrame(dom, MAIN);
  a.emit('kc:error', { message: '<img src=x onerror=alert(1)> boom' });
  a.ready();
  const card = ui(dom, MAIN).querySelector('.kc-error');
  assert.equal(card.hidden, false);
  assert.equal(card.querySelector('.kc-error-text').textContent, '<img src=x onerror=alert(1)> boom');
  assert.equal(card.querySelector('img'), null, 'the error text is text, not markup');
  assert.equal(card.querySelector('.kc-error-fix'), null);
  assert.ok(card.querySelector('.kc-error-retry'));
  assert.equal(ui(dom, OPT).querySelector('.kc-error').hidden, true);
  assert.deepEqual(plain(V(dom).viewState().erroredArtboards), ['Main.dc.html']);

  click(dom, card.querySelector('.kc-error-retry'));
  assert.equal(ui(dom, MAIN).querySelector('.kc-error').hidden, true, 'remounting clears the old error');
});

// --- camera ----------------------------------------------------------------------

test('camera: on load fit to content with a 64px padding', () => {
  const dom = boot(); // jsdom window 1024×768, panels closed (< 1100)
  const a = screenRect(dom, MAIN);
  const b = screenRect(dom, OPT);
  const left = Math.min(a.x, b.x);
  const right = Math.max(a.x + a.w, b.x + b.w);
  assert.ok(Math.abs(left - 64) < 0.5, `left padding ${left}`);
  assert.ok(Math.abs(right - (1024 - 64)) < 0.5, `right edge ${right}`);
  assert.equal($(dom, 'kc-zoom-label').textContent, `${Math.round(cam(dom).z * 100)}%`);
});

test('camera: wheel and two fingers pan without changing zoom', () => {
  const dom = boot();
  const before = cam(dom);
  const e = wheel(dom, shield(dom, MAIN), { deltaX: 30, deltaY: 50 });
  assert.equal(e.defaultPrevented, true);
  const after = cam(dom);
  assert.equal(after.z, before.z);
  assert.equal(after.x, before.x - 30);
  assert.equal(after.y, before.y - 50);
  wheel(dom, $(dom, 'kc-stage'), { deltaY: 40, shiftKey: true });
  assert.equal(cam(dom).x, after.x - 40, 'Shift+wheel pans horizontally');
});

test('camera: Ctrl/Cmd+wheel and pinch zoom to the cursor, within 2–400%', () => {
  const dom = boot();
  const point = { x: 300, y: 200 };
  const world = () => {
    const c = cam(dom);
    return { x: (point.x - c.x) / c.z, y: (point.y - c.y) / c.z };
  };
  const before = world();
  const z = cam(dom).z;
  wheel(dom, $(dom, 'kc-stage'), { deltaY: -10, ctrlKey: true, clientX: point.x, clientY: point.y });
  assert.ok(cam(dom).z > z);
  assert.ok(Math.abs(world().x - before.x) < 1e-6 && Math.abs(world().y - before.y) < 1e-6, 'the point under the cursor stays put');
  wheel(dom, $(dom, 'kc-stage'), { deltaY: 10, metaKey: true, clientX: point.x, clientY: point.y });
  assert.ok(Math.abs(cam(dom).z - z) < 1e-9);
  V(dom).setZoom(99);
  assert.equal(cam(dom).z, 4);
  V(dom).setZoom(0.0001);
  assert.equal(cam(dom).z, 0.02);
  assert.equal($(dom, 'kc-zoom-label').textContent, '2%');
});

test('camera: Shift+1 fits, Shift+0 is 100%, Shift+2 is the selection; zoom buttons and "Fit"', () => {
  const dom = boot();
  const fit = cam(dom);
  key(dom, ')', { code: 'Digit0', shiftKey: true });
  assert.equal(cam(dom).z, 1);
  key(dom, '!', { code: 'Digit1', shiftKey: true });
  assert.deepEqual(cam(dom), fit);
  V(dom).selectBoard(OPT);
  key(dom, '@', { code: 'Digit2', shiftKey: true });
  const r = screenRect(dom, OPT);
  assert.ok(Math.abs(r.x + r.w / 2 - 512) < 0.5, 'the selected board is centered');
  assert.ok(cam(dom).z > fit.z);
  click(dom, $(dom, 'kc-fit'));
  assert.deepEqual(cam(dom), fit);
  click(dom, $(dom, 'kc-zoom-in'));
  assert.ok(Math.abs(cam(dom).z - fit.z * 1.25) < 1e-9);
  click(dom, $(dom, 'kc-zoom-out'));
  assert.ok(Math.abs(cam(dom).z - fit.z) < 1e-9);
});

test('camera: mouse drag, space+drag and the middle button move the canvas; a click after a drag does not select', async () => {
  const dom = boot();
  const w = dom.window;
  const target = shield(dom, MAIN);
  let before = cam(dom);
  pointer(dom, target, 'pointerdown', { button: 0, clientX: 100, clientY: 100 });
  pointer(dom, w, 'pointermove', { clientX: 102, clientY: 101 });
  assert.deepEqual(cam(dom), before, 'below the threshold it is still a click');
  pointer(dom, w, 'pointermove', { clientX: 160, clientY: 130 });
  assert.ok(w.document.body.classList.contains('kc-panning'));
  pointer(dom, w, 'pointerup', { clientX: 160, clientY: 130 });
  click(dom, target);
  assert.equal(cam(dom).x, before.x + 60);
  assert.equal(cam(dom).y, before.y + 30);
  assert.equal(V(dom).state.selected, null);
  assert.ok(!w.document.body.classList.contains('kc-panning'));
  await tick(5);

  before = cam(dom);
  key(dom, ' ', { code: 'Space' });
  assert.ok(w.document.body.classList.contains('kc-space'));
  pointer(dom, target, 'pointerdown', { button: 0, clientX: 10, clientY: 10 });
  pointer(dom, w, 'pointermove', { clientX: 11, clientY: 12 });
  pointer(dom, w, 'pointerup', {});
  w.dispatchEvent(new w.KeyboardEvent('keyup', { key: ' ', code: 'Space' }));
  assert.equal(cam(dom).x, before.x + 1);
  assert.equal(cam(dom).y, before.y + 2);
  await tick(5);

  before = cam(dom);
  pointer(dom, target, 'pointerdown', { button: 1, clientX: 10, clientY: 10 });
  pointer(dom, w, 'pointermove', { clientX: 20, clientY: 10 });
  pointer(dom, w, 'pointerup', {});
  assert.equal(cam(dom).x, before.x + 10);
});

test('camera: a two-finger pinch zooms around the midpoint', () => {
  const dom = boot();
  const w = dom.window;
  const z = cam(dom).z;
  const stage = $(dom, 'kc-stage');
  pointer(dom, stage, 'pointerdown', { pointerType: 'touch', pointerId: 1, button: 0, clientX: 400, clientY: 400 });
  pointer(dom, stage, 'pointerdown', { pointerType: 'touch', pointerId: 2, button: 0, clientX: 600, clientY: 400 });
  pointer(dom, w, 'pointermove', { pointerType: 'touch', pointerId: 2, clientX: 800, clientY: 400 });
  assert.ok(Math.abs(cam(dom).z - z * 2) < 1e-9);
  pointer(dom, w, 'pointerup', { pointerType: 'touch', pointerId: 1 });
  pointer(dom, w, 'pointerup', { pointerType: 'touch', pointerId: 2 });
});

test('camera: arrows move the canvas, + and - zoom', () => {
  const dom = boot();
  const before = cam(dom);
  key(dom, 'ArrowRight');
  key(dom, 'ArrowDown');
  assert.equal(cam(dom).x, before.x - 64);
  assert.equal(cam(dom).y, before.y - 64);
  key(dom, '+');
  assert.ok(cam(dom).z > before.z);
});

// --- selection ------------------------------------------------------------------

test('selection: a click anywhere on a board, Esc and a click on empty space clear it; Shift adds', () => {
  const dom = boot();
  click(dom, shield(dom, OPT));
  assert.equal(V(dom).state.selected, OPT);
  assert.ok(ui(dom, OPT).classList.contains('kc-selected'));
  assert.equal($(dom, 'kc-panel-title').textContent, 'Night');
  click(dom, shield(dom, MAIN), { shiftKey: true });
  assert.deepEqual(plain(V(dom).state.selection.boards), [OPT, MAIN]);
  key(dom, 'Escape');
  assert.deepEqual(plain(V(dom).state.selection.boards), []);
  assert.equal(qa(dom, '.kc-board-ui.kc-selected').length, 0);
  click(dom, shield(dom, MAIN));
  click(dom, $(dom, 'kc-stage'));
  assert.equal(V(dom).state.selected, null);
});

test('selection: the board label is a button with a title, space/click selects', () => {
  const dom = boot();
  assert.equal(label(dom, MAIN).textContent, 'Menu');
  assert.equal(label(dom, MAIN).tagName, 'BUTTON');
  click(dom, label(dom, MAIN));
  assert.equal(V(dom).state.selected, MAIN);
});

test('selection: a second click on a board selects an element via kc:hit → kc:select; view-state names it', () => {
  const dom = boot();
  const frame = fakeFrame(dom, MAIN);
  frame.ready();
  click(dom, shield(dom, MAIN));
  assert.equal(frame.last('kc:hit'), undefined, 'the first click selects the board');
  const c = cam(dom);
  click(dom, shield(dom, MAIN), { clientX: c.x + 50 * c.z, clientY: c.y + 40 * c.z });
  const hit = frame.last('kc:hit');
  assert.equal(hit.intent, 'select');
  assert.ok(Math.abs(hit.x - 50) < 1e-6 && Math.abs(hit.y - 40) < 1e-6, 'coordinates in artboard px');

  frame.emit('kc:select', { seq: hit.seq, tid: 3, path: '1/0', kind: 'text', label: '{{title}}', rect: { x: 40, y: 30, w: 100, h: 40 } });
  assert.deepEqual(plain(V(dom).viewState().selected), ['Main.dc.html#3:1/0']);
  assert.deepEqual(plain(V(dom).viewState().selection), [{ id: 'Main.dc.html#3:1/0', kind: 'text', label: '{{title}}' }]);
  assert.deepEqual(plain(V(dom).viewState().selectedArtboards), ['Main.dc.html']);
  assert.equal(ui(dom, MAIN).querySelectorAll('.kc-element-ring').length, 1);
  assert.deepEqual(frame.last('kc:watch').targets, [{ tid: 3, path: '1/0', label: '{{title}}' }]);
});

test('selection: Cmd+click selects an element right away', () => {
  const dom = boot();
  const frame = fakeFrame(dom, OPT);
  frame.ready();
  click(dom, shield(dom, OPT), { metaKey: true });
  assert.equal(frame.last('kc:hit').intent, 'select');
  assert.equal(V(dom).state.selected, OPT);
});

test('view-state: visible boards in canvas.json order, only those intersecting the window', () => {
  const dom = boot();
  assert.deepEqual(plain(V(dom).viewState().visibleArtboards), ['Main.dc.html', 'Option-B.dc.html']);
  V(dom).setZoom(4);
  wheel(dom, $(dom, 'kc-stage'), { deltaX: -100000 });
  assert.deepEqual(plain(V(dom).viewState().visibleArtboards), []);
});

// --- focus -----------------------------------------------------------------------

test('focus: a double click opens the board, the label reads "Title · 1/2", the frame gets mode focused', () => {
  const dom = boot();
  const frame = fakeFrame(dom, MAIN);
  frame.ready();
  shield(dom, MAIN).dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  assert.equal(dom.window.document.body.dataset.view, 'focused');
  assert.equal($(dom, 'kc-focus-label').textContent, 'Menu · 1/2');
  assert.equal(frame.last('kc:mode').mode, 'focused');
  assert.ok(section(dom, MAIN).classList.contains('kc-focus-target'));
  assert.equal(dom.window.location.hash, '#artboard-Main.dc.html');
  assert.equal(qa(dom, 'iframe').length, 2, 'the same frame, no second mount');
  assert.equal(frame.slot.iframe.isConnected, true);
});

test('focus: size from $preview, board fitted to the window; ← → page through, Esc restores the previous size and camera', () => {
  const dom = boot();
  const start = cam(dom);
  V(dom).focusBoard(MAIN);
  const s = section(dom, MAIN).style;
  assert.deepEqual([s.width, s.height], ['880px', '560px'], '$preview, not the entry w×h');
  const r = screenRect(dom, MAIN);
  assert.ok(r.x >= 23 && r.x + r.w <= 1001 && r.y >= 64 && r.y + r.h <= 768, 'entirely inside the window below the panel');

  key(dom, 'ArrowRight');
  assert.equal(V(dom).state.focus, OPT);
  assert.equal($(dom, 'kc-focus-label').textContent, 'Night · 2/2');
  assert.equal(section(dom, MAIN).style.width, '640px', 'the previous board got its size back');
  key(dom, 'ArrowRight');
  assert.equal(V(dom).state.focus, MAIN, 'wraps around');
  click(dom, $(dom, 'kc-prev'));
  assert.equal(V(dom).state.focus, OPT);

  key(dom, 'Escape');
  assert.equal(dom.window.document.body.dataset.view, 'canvas');
  assert.equal(section(dom, OPT).style.width, '640px');
  assert.deepEqual(cam(dom), start);
  assert.equal(dom.window.location.hash, '');
});

test('focus: the wheel does not move the camera, Ctrl+wheel does not zoom the page; view-state without selection', () => {
  const dom = boot();
  V(dom).selectBoard(MAIN);
  V(dom).focusBoard(MAIN);
  const before = cam(dom);
  assert.equal(wheel(dom, $(dom, 'kc-stage'), { deltaY: 100 }).defaultPrevented, false);
  assert.equal(wheel(dom, $(dom, 'kc-stage'), { deltaY: 100, ctrlKey: true }).defaultPrevented, true);
  key(dom, '@', { code: 'Digit0', shiftKey: true });
  assert.deepEqual(cam(dom), before);
  const vs = plain(V(dom).viewState());
  assert.equal(vs.mode, 'focused');
  assert.deepEqual(vs.visibleArtboards, ['Main.dc.html']);
  assert.deepEqual(vs.selectedArtboards, []);
});

test('focus: expand "fill" takes the whole window below the panel at scale 1', () => {
  const dom = simpleCanvas({ boards: { 'Page.dc.html': { x: 100, y: 50, w: 1200, h: 2400, expand: 'fill' } } });
  V(dom).focusBoard('Page.dc.html');
  const s = section(dom, 'Page.dc.html').style;
  assert.deepEqual([s.width, s.height], ['1024px', '704px']);
  assert.deepEqual(screenRect(dom, 'Page.dc.html'), { x: 0, y: 64, w: 1024, h: 704 });
});

test('focus: keys and links from the prototype are accepted only from the board in focus', () => {
  const dom = boot();
  const a = fakeFrame(dom, MAIN);
  const b = fakeFrame(dom, OPT);
  a.ready();
  b.ready();
  a.emit('kc:key', { key: 'c' });
  a.emit('kc:navigate', { href: 'Option-B.dc.html' });
  assert.equal(V(dom).state.view, 'canvas', 'outside focus the artboard controls nothing');
  V(dom).focusBoard(MAIN);
  b.emit('kc:key', { key: 'Escape' });
  assert.equal(V(dom).state.view, 'focused');
  a.emit('kc:navigate', { href: './Option-B.dc.html?x=1#top' });
  assert.equal(V(dom).state.focus, OPT);
  b.emit('kc:key', { key: 'ArrowLeft' });
  assert.equal(V(dom).state.focus, MAIN);
  a.emit('kc:key', { key: 'Escape' });
  assert.equal(V(dom).state.view, 'canvas');
});

test('focus: an external link opens only after confirmation; other schemes are ignored', () => {
  const dom = boot();
  const opened = [];
  dom.window.open = (...args) => opened.push(args);
  const a = fakeFrame(dom, MAIN);
  a.ready();
  V(dom).focusBoard(MAIN);
  a.emit('kc:navigate', { href: 'javascript:alert(1)' });
  assert.equal(q(dom, '.kc-toast-action'), null);
  a.emit('kc:navigate', { href: 'https://example.com/x' });
  assert.equal(opened.length, 0);
  assert.match($(dom, 'kc-toast').textContent, /example\.com/);
  click(dom, q(dom, '.kc-toast-action'));
  assert.equal(opened[0][0], 'https://example.com/x');
  assert.match(opened[0][2], /noopener/);
});

test('hash: #artboard-… opens focus, unknown and malformed ones do not crash the viewer', () => {
  const dom = boot();
  const w = dom.window;
  w.location.hash = '#artboard-Main.dc.html';
  V(dom).applyHash();
  assert.equal(w.document.body.dataset.view, 'focused');
  w.location.hash = '#artboard-%E0%A4%A';
  V(dom).applyHash();
  assert.equal(w.document.body.dataset.view, 'canvas');
  w.location.hash = '#artboard-nope.dc.html';
  V(dom).applyHash();
  assert.equal(w.document.body.dataset.view, 'canvas');

  const broken = boot({ hash: '#artboard-%' });
  assert.equal(broken.window.document.body.dataset.view, 'canvas');
  assert.deepEqual(broken.problems, []);
});

test('hash: a name with a space survives encode → decode', () => {
  const dom = simpleCanvas({ boards: { 'Weird Name.dc.html': { x: 0, y: 0, w: 400, h: 300 } } });
  dom.window.location.hash = `#artboard-${encodeURIComponent('Weird Name.dc.html')}`;
  V(dom).applyHash();
  assert.equal(V(dom).state.focus, 'Weird Name.dc.html');
});

test('launch: focused opens the board at start; an explicit hash wins; an unknown file gives the canvas', () => {
  const canvas = {
    launch: { view: 'focused', file: 'Main.dc.html' },
    boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
  };
  const html = buildHtml(makeCanvasDir({ 'Main.dc.html': board() }, { v: 3, order: ['Main.dc.html'], ...canvas }));
  assert.equal(bootHtml(html).window.document.body.dataset.view, 'focused');
  assert.equal(bootHtml(html, { hash: '#artboard-Other.dc.html' }).window.document.body.dataset.view, 'canvas');
  const unknown = simpleCanvas({ launch: { view: 'focused', file: 'Missing.dc.html' }, boards: canvas.boards });
  assert.equal(unknown.window.document.body.dataset.view, 'canvas');
});

// --- pages and notes -------------------------------------------------------------

const PAGED = {
  pages: [{ id: 'a', name: 'Screens' }, { id: 'b', name: 'Posters' }],
  boards: {
    'A.dc.html': { x: 0, y: 0, w: 400, h: 300 },
    'B.dc.html': { x: 2000, y: 0, w: 800, h: 600, page: 'b' },
  },
  notes: {
    t: { x: 0, y: -300, text: 'First', kind: 'title1', maxW: 400 },
    s: { x: 2000, y: 700, text: 'sticky', w: 240, fill: 'blue', page: 'b' },
  },
};

test('pages: tabs when pages[] is non-empty, boards and notes only of their own page', () => {
  const dom = simpleCanvas(PAGED);
  const tabs = qa(dom, '#kc-pages [role="tab"]');
  assert.deepEqual(tabs.map((t) => t.textContent), ['Screens', 'Posters']);
  assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
  assert.equal(section(dom, 'B.dc.html').hidden, true);
  assert.equal(section(dom, 'B.dc.html').querySelector('iframe'), null, 'a hidden page is not mounted ahead of time');
  assert.deepEqual(qa(dom, '.kc-note').map((n) => n.dataset.note), ['t']);
  const first = cam(dom);

  click(dom, tabs[1]);
  assert.equal(section(dom, 'B.dc.html').hidden, false);
  assert.ok(section(dom, 'B.dc.html').querySelector('iframe'));
  assert.equal(section(dom, 'A.dc.html').hidden, true);
  assert.deepEqual(qa(dom, '.kc-note').map((n) => n.dataset.note), ['s']);
  assert.notDeepEqual(cam(dom), first);
  const vs = plain(V(dom).viewState());
  assert.equal(vs.page, 'b');
  assert.equal(vs.pageName, 'Posters');
  assert.deepEqual(vs.visibleArtboards, ['B.dc.html']);

  key(dom, 'ArrowLeft', {}, q(dom, '#kc-pages [aria-selected="true"]'));
  assert.equal(V(dom).state.page, 'a');
});

test('pages: focusing a board from another page switches to it; ← → stay inside the page', () => {
  const dom = simpleCanvas(PAGED);
  V(dom).focusBoard('B.dc.html');
  assert.equal(V(dom).state.page, 'b');
  assert.equal($(dom, 'kc-focus-label').textContent, 'B · 1/1');
  assert.equal($(dom, 'kc-next').disabled, true);
});

test('notes: title1 is bold 72px, a sticky has a fill, width and a height limit; without pages there are no tabs', () => {
  const dom = simpleCanvas({
    boards: { 'A.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
    notes: {
      t: { x: 0, y: -300, text: 'Heading', kind: 'title1' },
      s: { x: 500, y: 0, text: 'long\ntext', w: 240, size: 'l', fill: 'green', italic: true },
    },
  });
  assert.equal($(dom, 'kc-pages').hidden, true);
  const title = q(dom, '[data-note="t"]');
  assert.equal(title.style.fontSize, '72px');
  assert.equal(title.style.fontWeight, '700');
  assert.equal(title.style.top, '-300px');
  const sticky = q(dom, '[data-note="s"]');
  assert.equal(sticky.style.width, '240px');
  assert.equal(sticky.style.fontSize, '24px');
  assert.equal(sticky.style.fontStyle, 'italic');
  assert.equal(sticky.dataset.fill, 'green');
  assert.equal(sticky.style.maxHeight, '960px');
  assert.equal(sticky.textContent, 'long\ntext');
});

test('notes count towards fit', () => {
  const without = simpleCanvas({ boards: { 'A.dc.html': { x: 0, y: 0, w: 400, h: 300 } } });
  const withNote = simpleCanvas({
    boards: { 'A.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
    notes: { s: { x: 3000, y: 0, text: 'far away', w: 240 } },
  });
  assert.ok(cam(withNote).z < cam(without).z);
});

// --- inspector --------------------------------------------------------------------

function selectedMain(opts) {
  const dom = boot(opts);
  const frame = fakeFrame(dom, MAIN);
  frame.ready();
  V(dom).selectBoard(MAIN);
  return { dom, frame };
}
const ctl = (dom, sel) => q(dom, `#kc-controls ${sel}`);
const fire = (dom, node, type) => node.dispatchEvent(new dom.window.Event(type, { bubbles: true }));

test('inspector: controls from data-props by editor, $-metadata hidden, the heading is the board title', () => {
  const { dom } = selectedMain();
  assert.equal($(dom, 'kc-panel-title').textContent, 'Menu');
  assert.equal(ctl(dom, 'input[type="color"][data-prop="accent"]').value, '#b45309');
  assert.equal(ctl(dom, '.kc-hex').value, '#b45309', 'mono hex next to the swatch');
  assert.equal(ctl(dom, 'input[type="text"][data-prop="title"]').value, 'Spring Menu');
  const n = ctl(dom, 'input[type="number"][data-prop="columns"]');
  assert.deepEqual([n.getAttribute('min'), n.getAttribute('max'), n.getAttribute('step')], ['1', '4', '1']);
  assert.deepEqual([...ctl(dom, 'select[data-prop="variant"]').options].map((o) => o.value), ['lunch', 'dinner', 'tasting']);
  assert.equal(ctl(dom, 'input[type="checkbox"][data-prop="dark"]').checked, false);
  assert.equal(ctl(dom, '[data-prop="$preview"]'), null);
  assert.equal($(dom, 'kc-copy').disabled, true, 'nothing changed yet, nothing to copy');
  assert.equal($(dom, 'kc-send-defaults').hidden, true, 'nothing can be sent to the agent in static');
});

test('inspector: edits go to the frame as kc:props with types; dot and reset', () => {
  const { dom, frame } = selectedMain();
  const accent = ctl(dom, 'input[type="color"][data-prop="accent"]');
  accent.value = '#112233';
  fire(dom, accent, 'input');
  const n = ctl(dom, 'input[type="number"][data-prop="columns"]');
  n.value = '3';
  fire(dom, n, 'input');
  const box = ctl(dom, 'input[type="checkbox"][data-prop="dark"]');
  box.checked = true;
  fire(dom, box, 'change');
  assert.deepEqual(
    frame.sent.filter((m) => m.type === 'kc:props').map((m) => m.values),
    [{ accent: '#112233' }, { columns: 3 }, { dark: true }],
  );
  assert.equal(ctl(dom, '.kc-hex').value, '#112233');
  const wrap = ctl(dom, '.kc-prop[data-name="accent"]');
  assert.ok(wrap.classList.contains('kc-dirty'));
  click(dom, wrap.querySelector('.kc-prop-reset'));
  assert.deepEqual(frame.last('kc:props').values, { accent: '#b45309' });
  assert.ok(!ctl(dom, '.kc-prop[data-name="accent"]').classList.contains('kc-dirty'));
});

test('inspector: edits survive focus and remounting', () => {
  const { dom } = selectedMain();
  V(dom).setProp(MAIN, 'accent', '#445566');
  V(dom).focusBoard(MAIN);
  V(dom).exitFocus();
  V(dom).mountBoard(MAIN);
  const rec = V(dom).frames().records.get(MAIN);
  assert.match((rec.pending ?? rec.current).iframe.srcdoc, /"props":\{"accent":"#445566"\}/);
});

test('inspector: "Copy as defaults" puts JSON on the clipboard and shows the "Copied" toast', async () => {
  const written = [];
  const { dom } = selectedMain();
  Object.defineProperty(dom.window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: (t) => { written.push(t); return Promise.resolve(); } },
  });
  V(dom).setProp(MAIN, 'columns', 4);
  assert.equal($(dom, 'kc-copy').disabled, false);
  click(dom, $(dom, 'kc-copy'));
  await tick();
  // only what the human changed: untouched values were written by the artboard, they are not visible in full
  assert.deepEqual(JSON.parse(written[0]), { columns: 4 });
  assert.match($(dom, 'kc-toast').textContent, /Copied/);
  click(dom, ctl(dom, '.kc-prop[data-name="columns"] .kc-prop-reset'));
  assert.equal($(dom, 'kc-copy').disabled, true);
  const n = ctl(dom, 'input[type="number"][data-prop="columns"]');
  n.value = '3';
  fire(dom, n, 'input');
  assert.equal($(dom, 'kc-copy').disabled, false, 'an edit in the panel enables the button');
});

test('sidebar in static: without selection a hint and tokens; ] collapses', () => {
  const dom = boot();
  assert.equal($(dom, 'kc-panel').dataset.open, 'false', 'in a 1024 window the panel is closed by default');
  key(dom, ']', { code: 'BracketRight' });
  assert.equal($(dom, 'kc-panel').dataset.open, 'true');
  assert.equal($(dom, 'kc-panel-toggle').getAttribute('aria-expanded'), 'true');
  assert.equal($(dom, 'kc-panel-title').textContent, 'Canvas');
  assert.equal($(dom, 'kc-panel-hint').hidden, false);
  assert.equal($(dom, 'kc-tokens').hidden, false);
  assert.equal($(dom, 'kc-view-list').hidden, true);
  assert.equal($(dom, 'kc-panel-foot').hidden, true);
  V(dom).selectBoard(MAIN);
  assert.equal($(dom, 'kc-tabs').hidden, true, 'no tabs without comments');
  assert.equal($(dom, 'kc-view-design').hidden, false);
  assert.equal($(dom, 'kc-act-comment').hidden, true);
  key(dom, ']', { code: 'BracketRight' });
  assert.equal($(dom, 'kc-panel').dataset.open, 'false');
});

test('inspector: an artboard without props shows the empty state, nothing to copy', () => {
  const dom = simpleCanvas({ boards: { 'A.dc.html': { x: 0, y: 0, w: 400, h: 300 } } });
  V(dom).selectBoard('A.dc.html');
  assert.match($(dom, 'kc-panel-empty').textContent, /no configurable/);
  assert.equal($(dom, 'kc-copy').disabled, true);
});

test('inspector: on a wide screen the panel is open and fit accounts for it', () => {
  const narrow = boot();
  const wide = boot({ width: 1440, height: 900 });
  assert.equal($(wide, 'kc-panel').dataset.open, 'true');
  const r = screenRect(wide, OPT);
  assert.ok(r.x + r.w <= 1440 - 316 - 63, 'boards do not go under the panel');
  assert.equal($(narrow, 'kc-panel').dataset.open, 'false');
});

test('inspector: malformed data-props, the panel explains, nothing to copy, the viewer survives', () => {
  const tampered = FIXTURE.replaceAll('\\"accent\\": {\\"editor\\": \\"color\\", \\"default\\": \\"#b45309\\"}', '\\"accent\\": broken');
  assert.notEqual(tampered, FIXTURE, 'the tampering took effect');
  const dom = bootHtml(tampered);
  V(dom).selectBoard(MAIN);
  assert.equal(qa(dom, '#kc-controls > *').length, 0);
  assert.match($(dom, 'kc-panel-empty').textContent, /data-props/);
  assert.equal($(dom, 'kc-copy').disabled, true);
  assert.ok(section(dom, MAIN).querySelector('iframe'), 'the board is mounted anyway');
});

test('inspector: the tokens.json palette is read-only', () => {
  const dom = boot();
  const sectionEl = $(dom, 'kc-tokens');
  assert.equal(sectionEl.hidden, false);
  const rows = qa(dom, '.kc-token').map((r) => r.textContent);
  assert.ok(rows.some((t) => t.includes('accent') && t.includes('#b45309')));
  assert.ok(rows.some((t) => t.includes('display') && t.includes('Fraunces, serif')));
  assert.equal(qa(dom, '.kc-token-swatch').length, 3);
  assert.deepEqual(qa(dom, '.kc-token-group').map((g) => g.textContent), ['colors', 'type', 'radius']);
  assert.equal(sectionEl.querySelector('input, select, button'), null);
});

// --- theme, help, static mode ------------------------------------------------------

test('theme: auto → light → dark; the artboard sheet does not depend on the theme', () => {
  const dom = boot();
  const root = dom.window.document.documentElement;
  assert.equal(root.getAttribute('data-theme'), null);
  click(dom, $(dom, 'kc-theme'));
  assert.equal(root.getAttribute('data-theme'), 'light');
  click(dom, $(dom, 'kc-theme'));
  assert.equal(root.getAttribute('data-theme'), 'dark');
  assert.equal(dom.window.localStorage.getItem('kc-theme'), 'dark');
  assert.match($(dom, 'kc-theme').getAttribute('aria-label'), /dark/);
  const css = qa(dom, 'style')[0].textContent;
  const frameRules = css.match(/\.kc-frame[^{]*\{[^}]*\}/g).join('\n');
  assert.match(frameRules, /background: #fff/);
  assert.doesNotMatch(frameRules, /var\(--(bg|solid|surface)/);
  click(dom, $(dom, 'kc-theme'));
  assert.equal(root.getAttribute('data-theme'), null);
});

test('help: ? opens the cheat sheet, Esc closes it and returns focus', () => {
  const dom = boot();
  $(dom, 'kc-help-open').focus();
  key(dom, '?', { shiftKey: true });
  assert.equal($(dom, 'kc-help').hidden, false);
  assert.equal(dom.window.document.activeElement.id, 'kc-help-close');
  key(dom, 'Escape');
  assert.equal($(dom, 'kc-help').hidden, true);
  assert.equal(dom.window.document.activeElement.id, 'kc-help-open');
});

test('static: no comments, no buttons, no C, no live indicator', () => {
  const dom = boot();
  assert.equal(dom.window.document.body.dataset.mode, 'static');
  for (const id of ['kc-comment-toggle', 'kc-comments-open', 'kc-live', 'kc-help-comments']) {
    assert.equal($(dom, id).hidden, true, id);
  }
  key(dom, 'c', { code: 'KeyC' });
  assert.equal(V(dom).state.commentMode, false);
  key(dom, '[', { code: 'BracketLeft' });
  assert.equal($(dom, 'kc-panel').dataset.open, 'false');
});

test('a11y: every button has a name, panels and toolbars are labeled', () => {
  const dom = boot();
  for (const b of qa(dom, 'button')) {
    const name = b.getAttribute('aria-label') || b.textContent.trim() || b.title;
    assert.ok(name, `button without a name: ${b.outerHTML}`);
  }
  assert.equal($(dom, 'kc-stage').getAttribute('role'), 'region');
  assert.ok(qa(dom, '[role="toolbar"]').length >= 3);
  assert.equal($(dom, 'kc-toast').getAttribute('aria-live'), 'polite');
});

test('init is idempotent: a second call does not double the handlers', () => {
  const dom = boot();
  V(dom).init();
  const z = cam(dom).z;
  click(dom, $(dom, 'kc-zoom-in'));
  assert.ok(Math.abs(cam(dom).z - z * 1.25) < 1e-9);
});

test('an empty canvas does not crash the viewer', () => {
  const dom = simpleCanvas({ boards: {} }, {});
  assert.equal($(dom, 'kc-empty').hidden, false);
  assert.deepEqual(dom.problems, []);
  key(dom, '!', { code: 'Digit1', shiftKey: true });
});

test('focus: the keyboard leaves a frame that is hidden when the board changes', () => {
  const dom = boot();
  V(dom).focusBoard(MAIN);
  const frame = V(dom).frames().slot(MAIN).iframe;
  frame.focus();
  assert.equal(dom.window.document.activeElement, frame);
  V(dom).focusBoard(OPT);
  assert.equal(dom.window.document.activeElement.id, 'kc-stage');
  V(dom).frames().slot(OPT).iframe.focus();
  V(dom).exitFocus();
  assert.equal(dom.window.document.activeElement.id, 'kc-stage');
});

test('focus: an open panel does not cover the board; ] during focus recomputes the fit', () => {
  const dom = simpleCanvas({ boards: { 'Page.dc.html': { x: 0, y: 0, w: 1200, h: 2400, expand: 'fill' } } });
  V(dom).focusBoard('Page.dc.html');
  key(dom, ']', { code: 'BracketRight' });
  assert.equal(section(dom, 'Page.dc.html').style.width, `${1024 - 316}px`);
  assert.equal(screenRect(dom, 'Page.dc.html').x, 0);
  key(dom, ']', { code: 'BracketRight' });
  assert.equal(section(dom, 'Page.dc.html').style.width, '1024px');
});

test('frames on the canvas do not take part in hit testing, in focus only the open one does', () => {
  const css = qa(boot(), 'style')[0].textContent;
  assert.match(css, /\.kc-frame iframe \{[^}]*pointer-events: none;/);
  assert.match(css, /\[data-view="focused"\] \.kc-frame\.kc-focus-target iframe[^{]*\{ pointer-events: auto; \}/);
});

test('focus across pages: Esc after switching to another page does not leave an empty canvas', () => {
  const dom = simpleCanvas(PAGED);
  wheel(dom, $(dom, 'kc-stage'), { deltaX: 300 }); // manual pan on the first page
  V(dom).focusBoard('B.dc.html');
  V(dom).exitFocus();
  assert.deepEqual(plain(V(dom).viewState().visibleArtboards), ['B.dc.html']);
});

test('focus: after remounting the new frame is reachable from the keyboard', () => {
  const dom = boot();
  V(dom).focusBoard(MAIN);
  fakeFrame(dom, MAIN).ready();
  V(dom).mountBoard(MAIN);
  const rec = V(dom).frames().records.get(MAIN);
  const slot = rec.pending;
  dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
    data: { type: 'kc:ready', nonce: slot.nonce, mounted: true }, source: slot.iframe.contentWindow,
  }));
  assert.equal(slot.iframe.getAttribute('tabindex'), '0');
});

test('external link: a long host name shows the real domain at the end', () => {
  const dom = boot();
  const a = fakeFrame(dom, MAIN);
  a.ready();
  V(dom).focusBoard(MAIN);
  a.emit('kc:navigate', { href: `https://accounts.google.com.${'a'.repeat(60)}.${'b'.repeat(60)}.evil.example/x` });
  assert.match($(dom, 'kc-toast').textContent, /\.evil\.example$|\.evil\.exampleOpen$/);
  assert.doesNotMatch($(dom, 'kc-toast').textContent, /accounts\.google/);
});

test('tokens and color variants: only colors reach the host style', () => {
  const dir = makeCanvasDir(
    {
      'A.dc.html': board({ props: { accent: { editor: 'color', default: '#000000', options: ['#112233', 'url(https://evil.example/a)', 'var(--a, url(x))'] } } }),
      'tokens.json': JSON.stringify({ colors: { ok: '#fff', bad: '#fff url(https://evil.example/b)' } }),
    },
    { v: 3, boards: { 'A.dc.html': { x: 0, y: 0, w: 400, h: 300 } }, order: ['A.dc.html'] },
  );
  const dom = bootHtml(buildHtml(dir));
  V(dom).selectBoard('A.dc.html');
  assert.equal(qa(dom, '.kc-swatch-option').length, 1);
  assert.equal(qa(dom, '.kc-token-swatch').length, 1);
  for (const node of qa(dom, '[style]')) assert.doesNotMatch(node.getAttribute('style'), /url\(/);
});

test('pins: the scale is not applied to the positioned button', () => {
  const css = qa(boot(), 'style')[0].textContent;
  const rules = css.match(/[^{}]+\{[^{}]*\}/g).filter((r) => /\.kc-pin(?![-\w])[^{]*\{/.test(r));
  assert.ok(rules.length > 0);
  for (const rule of rules) {
    const selector = rule.slice(0, rule.indexOf('{'));
    if (/\.kc-pin-num/.test(selector)) continue;
    assert.doesNotMatch(rule.slice(rule.indexOf('{')), /(^|[;{\s])scale\s*:/, selector.trim());
  }
});

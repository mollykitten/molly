// Play mode (spec §9): enter and exit, address and history, link navigation, Esc,
// full-window layout. Static build, frames are faked.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  board, makeCanvasDir, buildHtml, bootHtml, V, $, qa, section, ui, label, shield,
  click, key, fakeFrame, plain, tick,
} from './viewer-harness.mjs';

const MAIN = 'Main.dc.html';
const CART = 'Cart.dc.html';
const PAGE = 'Page.dc.html';
const STILL = 'Still.dc.html';

const CANVAS = {
  boards: {
    [MAIN]: { x: 0, y: 0, w: 390, h: 844, title: 'Menu', is_interactive: true },
    [CART]: { x: 470, y: 0, w: 390, h: 844, title: 'Cart', is_interactive: true },
    [PAGE]: { x: 940, y: 0, w: 1280, h: 2400, title: 'Landing', expand: 'fill', is_interactive: true },
    [STILL]: { x: 2300, y: 0, w: 400, h: 300, title: 'Poster' },
  },
};

function htmlFor(canvas) {
  const keys = Object.keys(canvas.boards);
  const sources = Object.fromEntries(keys.map((k) => [k, board({ title: k })]));
  return buildHtml(makeCanvasDir(sources, { v: 3, order: keys, ...canvas }));
}
const HTML = htmlFor(CANVAS);
const boot = (opts) => bootHtml(HTML, opts);

const cam = (dom) => plain(V(dom).state.camera);
const view = (dom) => dom.window.document.body.dataset.view;
const hash = (dom) => dom.window.location.hash;
const iframe = (dom, name) => V(dom).frames().slot(name).iframe;
const chip = (dom, name) => ui(dom, name).querySelector('.kc-play');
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
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.5, `${a} ≈ ${b}`);
/**
 * History navigation in jsdom is asynchronous, and a fixed pause is not enough
 * under load: wait for popstate/hashchange itself (with a ceiling), then a short
 * pause for the transitions the viewer makes in response.
 */
const settle = (dom, ms = 2000) => new Promise((resolve) => {
  const w = dom.window;
  const done = () => {
    clearTimeout(timer);
    w.removeEventListener('popstate', done);
    w.removeEventListener('hashchange', done);
    setTimeout(resolve, 40);
  };
  const timer = setTimeout(done, ms);
  w.addEventListener('popstate', done);
  w.addEventListener('hashchange', done);
});
const travel = async (dom, delta) => {
  const moved = settle(dom);
  dom.window.history.go(delta);
  await moved;
};
const frames = (dom) => {
  const out = {};
  for (const name of Object.keys(CANVAS.boards)) {
    out[name] = fakeFrame(dom, name);
    out[name].ready();
  }
  return out;
};

// --- enter ----------------------------------------------------------------------

test('the Play button on the name strip is on every board, the is_interactive flag is not needed', () => {
  const dom = boot();
  assert.equal(chip(dom, MAIN).hidden, false);
  assert.equal(chip(dom, PAGE).hidden, false);
  assert.equal(chip(dom, STILL).hidden, false);
  assert.match(chip(dom, MAIN).getAttribute('aria-label'), /Play.*Menu/);
  assert.equal(chip(dom, MAIN).textContent.trim(), 'Play');
});

test('enter via the button: address #play-, a frame in play mode gets the keyboard, no selection or highlight', () => {
  const dom = boot();
  const f = frames(dom);
  V(dom).selectBoard(CART);
  click(dom, chip(dom, MAIN));
  assert.equal(view(dom), 'play');
  assert.equal(V(dom).state.play, MAIN);
  assert.equal(hash(dom), '#play-Main.dc.html');
  assert.equal(f[MAIN].last('kc:mode').mode, 'play');
  assert.equal(f[CART].last('kc:mode').mode, 'canvas');
  assert.equal(f[MAIN].last('kc:highlight').tid, null);
  assert.ok(section(dom, MAIN).classList.contains('kc-focus-target'));
  assert.equal(section(dom, CART).classList.contains('kc-focus-target'), false);
  assert.deepEqual(plain(V(dom).state.selection), { boards: [], elements: [] });
  assert.equal(iframe(dom, MAIN).getAttribute('tabindex'), '0');
  assert.equal(iframe(dom, CART).getAttribute('tabindex'), '-1');
  assert.equal(dom.window.document.activeElement, iframe(dom, MAIN));
  assert.equal($(dom, 'kc-play-title').textContent, 'Menu');
  assert.equal(qa(dom, 'iframe').length, 4, 'the same frame, no second mount');
});

test('the P key also starts a static board without is_interactive', () => {
  const dom = boot();
  V(dom).selectBoard(STILL);
  key(dom, 'p', { code: 'KeyP' });
  assert.equal(view(dom), 'play');
  assert.equal(V(dom).state.play, STILL);
});

test('enter from the sidebar: the Play action exists for any selected board', () => {
  const dom = boot();
  V(dom).selectBoard(STILL);
  assert.equal($(dom, 'kc-act-play').hidden, false);
  V(dom).selectBoard(CART);
  assert.equal($(dom, 'kc-act-play').hidden, false);
  click(dom, $(dom, 'kc-act-play'));
  assert.equal(view(dom), 'play');
  assert.equal(V(dom).state.play, CART);
});

test('the P key: the selected board, Russian layout; without a selection nothing happens', () => {
  const dom = boot();
  key(dom, 'p', { code: 'KeyP' });
  assert.equal(view(dom), 'canvas');
  V(dom).selectBoard(MAIN);
  key(dom, 'p', { code: 'KeyP', metaKey: true });
  assert.equal(view(dom), 'canvas', 'Cmd+P is the browser print');
  key(dom, 'з', { code: 'KeyP' });
  assert.equal(view(dom), 'play');
  assert.equal(V(dom).state.play, MAIN);
});

test('in Play the editor keys and gestures do not work', () => {
  const dom = boot();
  V(dom).selectBoard(MAIN);
  V(dom).playBoard(MAIN);
  const before = cam(dom);
  const hashBefore = hash(dom);
  key(dom, '!', { code: 'Digit1', shiftKey: true });
  key(dom, '+');
  key(dom, 'ArrowRight');
  key(dom, ']', { code: 'BracketRight' });
  key(dom, '?');
  key(dom, 'f', { code: 'KeyF' });
  key(dom, 'l', { code: 'KeyL' });
  const wheel = new dom.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 80 });
  $(dom, 'kc-stage').dispatchEvent(wheel);
  click(dom, $(dom, 'kc-stage'));
  assert.equal(view(dom), 'play');
  assert.deepEqual(cam(dom), before);
  assert.equal(hash(dom), hashBefore);
  assert.equal($(dom, 'kc-help').hidden, true);
  assert.equal($(dom, 'kc-panel').dataset.open, 'false');
  assert.equal($(dom, 'kc-toast').textContent, '');
});

// --- layout ----------------------------------------------------------------

test('PAGE (expand "fill") fills the window width above the panel at scale 1', () => {
  const dom = boot(); // jsdom window 1024×768, 64px reserved for the panel
  V(dom).playBoard(PAGE);
  const s = section(dom, PAGE).style;
  assert.deepEqual([s.width, s.height], ['1024px', '704px']);
  assert.deepEqual(screenRect(dom, PAGE), { x: 0, y: 0, w: 1024, h: 704 });
  assert.ok(section(dom, PAGE).classList.contains('kc-play-fill'));
});

test('a fixed board is centered, fitted to the window, no larger than 1×; an open panel does not shift it', () => {
  const dom = boot({ width: 1440, height: 900 });
  assert.equal($(dom, 'kc-panel').dataset.open, 'true');
  V(dom).playBoard(MAIN);
  const s = section(dom, MAIN).style;
  assert.deepEqual([s.width, s.height], ['390px', '844px']);
  const r = screenRect(dom, MAIN);
  assert.ok(cam(dom).z <= 1);
  near(r.x + r.w / 2, 720);
  near(r.y + r.h / 2, (900 - 64) / 2);
  assert.ok(r.y >= 0 && r.y + r.h <= 900 - 64, 'the panel does not cover the board');
  assert.equal(section(dom, MAIN).classList.contains('kc-play-fill'), false);

  const small = bootHtml(htmlFor({ boards: { [STILL]: { x: 40, y: 40, w: 200, h: 100 } } }));
  V(small).playBoard(STILL);
  assert.equal(cam(small).z, 1, 'a small one is not blown up');
});

test('Play: resizing the window recomputes the layout', () => {
  const dom = boot();
  V(dom).playBoard(PAGE);
  dom.window.innerWidth = 390;
  dom.window.innerHeight = 844;
  dom.window.dispatchEvent(new dom.window.Event('resize'));
  assert.deepEqual([section(dom, PAGE).style.width, section(dom, PAGE).style.height], ['390px', '780px']);
});

// --- exit ----------------------------------------------------------------------

test('Esc restores the camera, selection and board size as before entering; Back after exit does not re-enter', async () => {
  const dom = boot();
  V(dom).selectBoard(MAIN);
  V(dom).setZoom(0.42);
  const before = cam(dom);
  V(dom).playBoard(MAIN);
  assert.notDeepEqual(cam(dom), before);
  const e = key(dom, 'Escape');
  assert.equal(e.defaultPrevented, true);
  assert.equal(view(dom), 'canvas');
  assert.deepEqual(cam(dom), before);
  assert.deepEqual(plain(V(dom).state.selection.boards), [MAIN]);
  assert.equal(V(dom).state.play, null);
  assert.deepEqual([section(dom, MAIN).style.width, section(dom, MAIN).style.height], ['390px', '844px']);
  assert.equal(iframe(dom, MAIN).getAttribute('tabindex'), '-1');
  assert.equal(dom.window.document.activeElement.id, 'kc-stage');
  await settle(dom);
  assert.equal(hash(dom), '');
  assert.equal(view(dom), 'canvas');
  await travel(dom, -1);
  assert.equal(view(dom), 'canvas', 'Play history entries are rolled back, not accumulated');
});

test('the "Exit" button returns to the canvas with the same camera', async () => {
  const dom = boot();
  const before = cam(dom);
  V(dom).playBoard(PAGE);
  click(dom, $(dom, 'kc-play-exit'));
  assert.equal(view(dom), 'canvas');
  assert.deepEqual(cam(dom), before);
  await settle(dom);
  assert.equal(hash(dom), '');
});

test('the browser "Back" exits Play, "Forward" returns', async () => {
  const dom = boot();
  V(dom).setZoom(0.3);
  const before = cam(dom);
  V(dom).playBoard(MAIN);
  await travel(dom, -1);
  assert.equal(view(dom), 'canvas');
  assert.deepEqual(cam(dom), before);
  await travel(dom, 1);
  assert.equal(view(dom), 'play');
  assert.equal(V(dom).state.play, MAIN);
  key(dom, 'Escape');
  await settle(dom);
  assert.equal(view(dom), 'canvas');
  assert.deepEqual(cam(dom), before);
});

test('Esc from a frame: exits only on a message from the playing board and only in Play', () => {
  const dom = boot();
  const f = frames(dom);
  f[MAIN].emit('kc:escape');
  assert.equal(view(dom), 'canvas');
  V(dom).focusBoard(MAIN);
  f[MAIN].emit('kc:escape');
  assert.equal(view(dom), 'focused', 'focus listens to kc:key, not kc:escape');
  V(dom).playBoard(MAIN);
  f[CART].emit('kc:escape');
  f[MAIN].emit('kc:key', { key: 'Escape' });
  f[MAIN].emit('kc:key', { key: ']' });
  assert.equal(view(dom), 'play');
  f[MAIN].emit('kc:escape');
  assert.equal(view(dom), 'focused', 'back where we came from');
});

test('re-entering while the exit is still animating does not shift the return camera', async () => {
  const dom = boot({ options: { motion: true } });
  await tick(50);
  const before = cam(dom);
  V(dom).playBoard(MAIN);
  await tick(450);
  V(dom).exitPlay();
  await tick(60);
  assert.notDeepEqual(cam(dom), before, 'the exit is still in progress');
  V(dom).playBoard(MAIN);
  await tick(450);
  V(dom).exitPlay();
  await tick(450);
  assert.deepEqual(cam(dom), before);
  dom.window.close();
});

test('entering during the "Fit" animation: exit returns the animation target, not a mid-way frame', async () => {
  const dom = boot({ options: { motion: true } });
  await tick(50);
  const fitted = cam(dom);
  V(dom).setZoom(0.9);
  key(dom, '!', { code: 'Digit1', shiftKey: true });
  await tick(60);
  assert.notDeepEqual(cam(dom), fitted, 'the fit is still in progress');
  V(dom).playBoard(MAIN);
  await tick(450);
  V(dom).exitPlay();
  await tick(450);
  assert.deepEqual(cam(dom), fitted);
  dom.window.close();
});

test('the artboard toast does not move from Play onto the canvas', () => {
  const dom = boot();
  const f = frames(dom);
  V(dom).playBoard(MAIN);
  f[MAIN].emit('kc:navigate', { href: 'https://example.com/x' });
  assert.ok($(dom, 'kc-toast').classList.contains('kc-show'));
  key(dom, 'Escape');
  assert.equal($(dom, 'kc-toast').classList.contains('kc-show'), false);
});

test('deep link: after navigating and exiting, "Back" does not return to Play', async () => {
  const dom = boot({ hash: '#play-Main.dc.html' });
  const f = frames(dom);
  f[MAIN].emit('kc:navigate', { href: CART });
  f[CART].emit('kc:navigate', { href: PAGE });
  key(dom, 'Escape');
  await settle(dom);
  assert.equal(view(dom), 'canvas');
  assert.equal(hash(dom), '');
  await travel(dom, -1);
  assert.equal(view(dom), 'canvas', 'no Play entries are left under the canvas');
  assert.equal(hash(dom), '');
});

test('another board typed into the address during Play: exit still rolls back all entries', async () => {
  const dom = boot();
  V(dom).playBoard(MAIN);
  dom.window.location.hash = '#play-Cart.dc.html';
  await settle(dom);
  assert.equal(V(dom).state.play, CART);
  key(dom, 'Escape');
  await settle(dom);
  assert.equal(view(dom), 'canvas');
  assert.equal(hash(dom), '');
  await travel(dom, -1);
  assert.equal(view(dom), 'canvas');
});

test('P → Esc → P before popstate arrives: the second enter is not closed by a foreign transition', async () => {
  const dom = boot();
  const before = cam(dom);
  V(dom).playBoard(MAIN);
  V(dom).exitPlay();
  V(dom).playBoard(CART);
  await settle(dom);
  assert.equal(view(dom), 'play');
  assert.equal(V(dom).state.play, CART);
  assert.equal(hash(dom), '#play-Cart.dc.html');
  key(dom, 'Escape');
  await settle(dom);
  assert.deepEqual(cam(dom), before);
  assert.equal(hash(dom), '');
});

test('a forward history jump in Play: exit does not leave a focus address on the canvas', async () => {
  for (const leave of ['back', 'esc']) {
    const dom = boot();
    V(dom).focusBoard(CART);
    V(dom).playBoard(CART);
    await travel(dom, -1);
    await travel(dom, -1);
    assert.equal(view(dom), 'canvas');
    await travel(dom, 2);
    assert.equal(view(dom), 'play');
    if (leave === 'back') await travel(dom, -1);
    else {
      key(dom, 'Escape');
      await settle(dom);
    }
    const focused = hash(dom) === '#artboard-Cart.dc.html';
    assert.equal(view(dom), focused ? 'focused' : 'canvas', `${leave}: the view matches the address ${hash(dom)}`);
    assert.notEqual(view(dom), 'play');
  }
});

test('a held Esc exits only Play: auto-repeat closes nothing further', () => {
  const dom = boot();
  V(dom).focusBoard(MAIN);
  V(dom).playBoard(MAIN);
  key(dom, 'Escape');
  key(dom, 'Escape', { repeat: true });
  key(dom, 'Escape', { repeat: true });
  assert.equal(view(dom), 'focused');
});

test('entering focus while the Play exit is still animating: the return camera is the canvas one', async () => {
  const dom = boot({ options: { motion: true } });
  await tick(50);
  V(dom).setZoom(0.4); // its own scale: a fitted canvas would be fitted again and hide the bug
  const before = cam(dom);
  V(dom).playBoard(MAIN);
  await tick(450);
  V(dom).exitPlay();
  await tick(60);
  V(dom).focusBoard(CART);
  await tick(500);
  V(dom).exitFocus();
  await tick(500);
  assert.deepEqual(cam(dom), before);
  dom.window.close();
});

test('in focus and in Play the Play button on the name strip is not visible; the error badge in Play is replaced by a card', () => {
  const css = qa(boot(), 'style')[0].textContent;
  assert.match(css, /\[data-view="focused"\] \.kc-board-ui \.kc-play/);
  assert.match(css, /\[data-view="play"\] \.kc-board-ui\.kc-compact \.kc-error-badge \{ display: none; \}/);
  assert.match(css, /\[data-view="play"\] \.kc-board-ui\.kc-compact \.kc-error-card \{ display: block; \}/);
});

// --- focus ----------------------------------------------------------------------

test('from focus: P from the prototype → Play → Esc back into the same focus → Esc to the canvas with the original camera', async () => {
  const dom = boot();
  const f = frames(dom);
  V(dom).setZoom(0.25);
  const start = cam(dom);
  V(dom).focusBoard(MAIN);
  const focused = cam(dom);
  f[MAIN].emit('kc:key', { key: 'p', code: 'KeyP' });
  assert.equal(view(dom), 'play');
  key(dom, 'Escape');
  await settle(dom);
  assert.equal(view(dom), 'focused');
  assert.equal(V(dom).state.focus, MAIN);
  assert.equal(hash(dom), '#artboard-Main.dc.html');
  assert.deepEqual(cam(dom), focused);
  assert.equal(f[MAIN].last('kc:mode').mode, 'focused');
  key(dom, 'Escape');
  assert.equal(view(dom), 'canvas');
  assert.deepEqual(cam(dom), start);
});

test('from focus: "Back" from Play goes to focus, once more to the canvas', async () => {
  const dom = boot();
  const start = cam(dom);
  V(dom).focusBoard(CART);
  V(dom).playBoard(CART);
  await travel(dom, -1);
  assert.equal(view(dom), 'focused');
  assert.equal(V(dom).state.focus, CART);
  await travel(dom, -1);
  assert.equal(view(dom), 'canvas');
  assert.deepEqual(cam(dom), start);
});

test('a history jump from Play straight to the canvas does not leave focus', async () => {
  const dom = boot();
  const start = cam(dom);
  V(dom).focusBoard(CART);
  V(dom).playBoard(CART);
  await travel(dom, -2);
  assert.equal(view(dom), 'canvas');
  assert.deepEqual(cam(dom), start);
});

test('launch focused (no hash): "Back" from Play returns to focus instead of dropping onto the canvas', async () => {
  const dom = bootHtml(htmlFor({ ...CANVAS, launch: { view: 'focused', file: MAIN } }));
  assert.equal(view(dom), 'focused');
  V(dom).playBoard(MAIN);
  await travel(dom, -1);
  assert.equal(view(dom), 'focused');
  assert.equal(V(dom).state.focus, MAIN);
});

// --- links ----------------------------------------------------------------------

test('a link inside Play opens another board in Play with a history entry; "Back" returns', async () => {
  const dom = boot();
  const f = frames(dom);
  const before = cam(dom);
  V(dom).playBoard(MAIN);
  f[MAIN].emit('kc:navigate', { href: './Cart.dc.html?x=1#top' });
  assert.equal(view(dom), 'play');
  assert.equal(V(dom).state.play, CART);
  assert.equal(hash(dom), '#play-Cart.dc.html');
  assert.equal($(dom, 'kc-play-title').textContent, 'Cart');
  assert.equal(f[CART].last('kc:mode').mode, 'play');
  assert.equal(f[MAIN].last('kc:mode').mode, 'canvas');
  assert.equal(dom.window.document.activeElement, iframe(dom, CART));
  assert.deepEqual([section(dom, MAIN).style.width, section(dom, MAIN).style.height], ['390px', '844px']);

  f[CART].emit('kc:navigate', { href: 'Still.dc.html' });
  assert.equal(V(dom).state.play, STILL, 'the link target does not need the is_interactive flag');

  await travel(dom, -1);
  assert.equal(V(dom).state.play, CART);
  await travel(dom, -1);
  assert.equal(V(dom).state.play, MAIN);
  await travel(dom, -1);
  assert.equal(view(dom), 'canvas');
  assert.deepEqual(cam(dom), before);
});

test('exit after several navigations goes straight to the canvas, and "Back" does not lead back into Play', async () => {
  const dom = boot();
  const f = frames(dom);
  const before = cam(dom);
  V(dom).playBoard(MAIN);
  f[MAIN].emit('kc:navigate', { href: CART });
  f[CART].emit('kc:navigate', { href: PAGE });
  f[PAGE].emit('kc:escape');
  assert.equal(view(dom), 'canvas');
  assert.deepEqual(cam(dom), before);
  await settle(dom);
  assert.equal(hash(dom), '');
  assert.equal(view(dom), 'canvas');
  await travel(dom, -1);
  assert.equal(view(dom), 'canvas');
});

test('Play: links are accepted only from the playing board; an external one needs confirmation, a foreign one is an error', () => {
  const dom = boot();
  const f = frames(dom);
  const opened = [];
  dom.window.open = (...args) => opened.push(args);
  V(dom).playBoard(MAIN);
  f[CART].emit('kc:navigate', { href: PAGE });
  assert.equal(V(dom).state.play, MAIN);
  f[MAIN].emit('kc:navigate', { href: 'javascript:alert(1)' });
  f[MAIN].emit('kc:navigate', { href: 'https://example.com/x' });
  assert.equal(opened.length, 0);
  click(dom, dom.window.document.querySelector('.kc-toast-action'));
  assert.equal(opened[0][0], 'https://example.com/x');
  f[MAIN].emit('kc:navigate', { href: 'Nope.dc.html' });
  assert.match($(dom, 'kc-toast').textContent, /No artboard/);
  assert.equal(V(dom).state.play, MAIN);
});

// --- restart ------------------------------------------------------------------

test('"Restart" mounts a fresh frame in play mode and gives it the keyboard', () => {
  const dom = boot();
  frames(dom);
  V(dom).playBoard(MAIN);
  const old = iframe(dom, MAIN);
  click(dom, $(dom, 'kc-play-restart'));
  const rec = V(dom).frames().records.get(MAIN);
  assert.ok(rec.pending, 'the old one stays on screen until the new one is ready');
  assert.notEqual(rec.pending.iframe, old);
  assert.match(rec.pending.iframe.srcdoc, /"mode":"play"/);
  const slot = rec.pending;
  dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
    data: { type: 'kc:ready', nonce: slot.nonce, mounted: true }, source: slot.iframe.contentWindow,
  }));
  assert.equal(iframe(dom, MAIN), slot.iframe);
  assert.equal(slot.iframe.getAttribute('tabindex'), '0');
  assert.equal(dom.window.document.activeElement, slot.iframe);
  assert.equal(view(dom), 'play');
});

// --- deep link --------------------------------------------------------------------

test('deep link #play- on page open; exit removes the hash and shows the canvas', () => {
  const dom = boot({ hash: '#play-Cart.dc.html' });
  assert.equal(view(dom), 'play');
  assert.equal(V(dom).state.play, CART);
  const f = fakeFrame(dom, CART);
  f.ready();
  assert.equal(f.last('kc:mode').mode, 'play');
  assert.equal(dom.window.document.activeElement, f.slot.iframe);
  key(dom, 'Escape');
  assert.equal(view(dom), 'canvas');
  assert.equal(hash(dom), '', 'there is no previous entry: the address was replaced');
  const r = screenRect(dom, MAIN);
  assert.ok(r.x >= 0 && r.y >= 0, 'the canvas is fitted in full');
});

test('focus given to a frame before it loads is re-applied once the frame is ready', () => {
  const dom = boot({ hash: '#play-Cart.dc.html' });
  const node = iframe(dom, CART);
  assert.equal(dom.window.document.activeElement, node, 'not ready yet, but it already has focus');
  // jsdom sends no focus events from an iframe: the calls themselves are counted
  const calls = [];
  for (const method of ['blur', 'focus']) {
    const real = node[method].bind(node);
    node[method] = (...args) => {
      calls.push(method);
      real(...args);
    };
  }
  const frame = fakeFrame(dom, CART);
  frame.ready();
  // a repeated focus() on an active iframe does not bring the keyboard to the document in a browser
  assert.deepEqual(calls.slice(0, 2), ['blur', 'focus']);
  assert.equal(calls.filter((c) => c === 'blur').length, 1, 'once, after that the frame is left alone');
  assert.equal(dom.window.document.activeElement, node);
});

test('deep link: after navigations exit still leads to the canvas', async () => {
  const dom = boot({ hash: '#play-Main.dc.html' });
  const f = frames(dom);
  f[MAIN].emit('kc:navigate', { href: CART });
  f[CART].emit('kc:escape');
  assert.equal(view(dom), 'canvas');
  await settle(dom);
  assert.equal(hash(dom), '');
  assert.equal(view(dom), 'canvas');
});

test('deep link: unknown and malformed ones do not crash the viewer; #play- wins over launch', () => {
  for (const bad of ['#play-nope.dc.html', '#play-%', '#play-']) {
    const dom = boot({ hash: bad });
    assert.equal(view(dom), 'canvas', bad);
    assert.deepEqual(dom.problems, [], bad);
  }
  const html = htmlFor({ ...CANVAS, launch: { view: 'focused', file: MAIN } });
  const dom = bootHtml(html, { hash: '#play-Cart.dc.html' });
  assert.equal(view(dom), 'play');
  assert.equal(V(dom).state.play, CART);
});

test('a hash typed on an open canvas enters Play; another hash exits', async () => {
  const dom = boot();
  const before = cam(dom);
  dom.window.location.hash = '#play-Page.dc.html';
  await settle(dom);
  assert.equal(view(dom), 'play');
  dom.window.location.hash = '#artboard-Cart.dc.html';
  await settle(dom);
  assert.equal(view(dom), 'focused');
  assert.equal(V(dom).state.focus, CART);
  key(dom, 'Escape');
  assert.deepEqual(cam(dom), before);
});

// --- pages and view-state --------------------------------------------------------

test('navigating to a board on another page and exiting: page and camera as before entering', () => {
  const dom = bootHtml(htmlFor({
    pages: [{ id: 'a', name: 'Screens' }, { id: 'b', name: 'More' }],
    boards: {
      [MAIN]: { x: 0, y: 0, w: 390, h: 844, is_interactive: true },
      [CART]: { x: 3000, y: 0, w: 390, h: 844, page: 'b', is_interactive: true },
    },
  }));
  V(dom).setZoom(0.33);
  const before = cam(dom);
  V(dom).playBoard(MAIN);
  const f = fakeFrame(dom, MAIN);
  f.ready();
  f.emit('kc:navigate', { href: CART });
  assert.equal(V(dom).state.page, 'b');
  assert.equal(section(dom, CART).hidden, false);
  key(dom, 'Escape');
  assert.equal(V(dom).state.page, 'a');
  assert.deepEqual(cam(dom), before);
  assert.equal(section(dom, CART).hidden, true);
});

test('view-state in Play is mode focused (contract §4), the playing board is visible, no selection', () => {
  const dom = boot();
  V(dom).selectBoard(CART);
  V(dom).playBoard(MAIN);
  const vs = plain(V(dom).viewState());
  assert.equal(vs.mode, 'focused');
  assert.deepEqual(vs.visibleArtboards, ['Main.dc.html']);
  assert.deepEqual(vs.selectedArtboards, []);
});

test('focusBoard during Play exits it first; the return camera is the canvas one', () => {
  const dom = boot();
  const start = cam(dom);
  V(dom).playBoard(MAIN);
  V(dom).focusBoard(CART);
  assert.equal(view(dom), 'focused');
  key(dom, 'Escape');
  assert.deepEqual(cam(dom), start);
});

test('Play: the render error is visible, the shield and the board label do not intercept clicks', () => {
  const dom = boot();
  const f = frames(dom);
  V(dom).playBoard(MAIN);
  f[MAIN].emit('kc:error', { message: 'boom' });
  assert.equal(ui(dom, MAIN).querySelector('.kc-error').hidden, false);
  const css = qa(dom, 'style')[0].textContent;
  assert.match(css, /\[data-view="play"\] \.kc-frame\.kc-focus-target iframe[^{]*\{ pointer-events: auto; \}/);
  assert.match(css, /\[data-view="play"\] \.kc-board-ui \.kc-shield/);
  assert.ok(shield(dom, MAIN) && label(dom, MAIN));
});

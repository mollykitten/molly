// The viewer's own client against the real live server (spec §3–§4): the built
// viewer page runs in jsdom and talks real HTTP and server-sent events to
// src/live-server.js. Only two browser behaviours are supplied, because Node
// lacks them: an Origin header on writes, and EventSource over fetch. jsdom
// does not run artboard iframes, so their postMessage side is played by hand.

import test from 'node:test';
import { checkCanvas, formatCheck } from '../src/check.js';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { createLiveServer } from '../src/live-server.js';
import { readComments, resolveComment, readRuntime } from '../src/store.js';
import { makeTmp } from './fixtures-plugin/helpers.js';
import { board, makeCanvasDir, bootHtml, V, $, q, qa, shield, click, key, fakeFrame } from './viewer-harness.mjs';

const MAIN = 'Main.dc.html';

/** What a browser adds to a same-origin write. */
const browserFetch = (origin) => (url, init = {}) => {
  const headers = { ...(init.headers ?? {}) };
  if ((init.method ?? 'GET') !== 'GET') headers.origin = origin;
  return fetch(url, { ...init, headers });
};

/** The part of EventSource the viewer uses, over a real streaming request. */
class StreamingEventSource {
  constructor(url) {
    this.listeners = new Map();
    this.abort = new AbortController();
    this.read(url).catch(() => {
      if (!this.abort.signal.aborted) this.onerror?.();
    });
  }

  async read(url) {
    const response = await fetch(url, { signal: this.abort.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    this.onopen?.();
    let buffer = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      for (let at = buffer.indexOf('\n\n'); at !== -1; at = buffer.indexOf('\n\n')) {
        const block = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        const type = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1] ?? '';
        for (const fn of this.listeners.get(type) ?? []) fn({ data });
      }
    }
    throw new Error('stream ended');
  }

  addEventListener(type, fn) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }

  close() {
    this.abort.abort();
  }
}

async function until(what, check, timeout = 5000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

const page = (title) =>
  board({
    title,
    markup: '<div style="width: 400px; height: 300px"><h1>{{title}}</h1></div>',
    props: { title: { editor: 'text', default: title } },
  });

async function boot(t, { onSend } = {}) {
  const root = makeCanvasDir(
    { [MAIN]: page('Spring') },
    { v: 3, title: 'Contract', boards: { [MAIN]: { x: 0, y: 0, w: 400, h: 300 } }, order: [MAIN] },
  );
  const sent = [];
  const stateDir = makeTmp('contract-state');
  const server = createLiveServer({
    stateDir,
    onSend: onSend ?? ((comments, info) => void sent.push({ comments, info })),
  });
  await server.listen();
  t.after(() => server.close());
  const { canvasId, url } = server.addCanvas(root);
  const origin = `http://127.0.0.1:${server.port}`;
  const html = await (await fetch(url)).text();
  const dom = bootHtml(html, {
    url,
    width: 1280,
    height: 800,
    globals: { fetch: browserFetch(origin), EventSource: StreamingEventSource },
  });
  t.after(() => {
    V(dom).disconnect();
    dom.window.close();
  });
  await until('the canvas', () => V(dom).state.data && V(dom).frames().slot(MAIN));
  await until('the live stream', () => $(dom, 'kc-live').dataset.status === 'live');
  const frame = () => {
    const f = fakeFrame(dom, MAIN);
    f.ready();
    return f;
  };
  return { root, server, canvasId, dom, sent, stateDir, frame: frame() };
}

const HIT = { tid: 3, path: '1/0', kind: 'text', label: '{{title}}', rect: { x: 40, y: 30, w: 100, h: 40 } };

/** C, click on the heading, type, Enter — the way a person does it. */
async function commentOn({ dom, frame }, text) {
  if (!V(dom).state.commentMode) key(dom, 'c', { code: 'KeyC' });
  const c = V(dom).state.camera;
  click(dom, shield(dom, MAIN), { clientX: c.x + 60 * c.z, clientY: c.y + 45 * c.z });
  frame.emit('kc:select', { seq: frame.last('kc:hit').seq, ...HIT });
  const area = $(dom, 'kc-composer-text');
  area.value = text;
  key(dom, 'Enter', {}, area);
}

test('contract: the viewer loads the canvas and follows file changes', async (t) => {
  const ctx = await boot(t);
  const { dom, root, server, canvasId } = ctx;
  assert.equal($(dom, 'kc-title').textContent, 'Contract');
  assert.equal(typeof V(dom).state.data.version, 'number', 'the viewer reads the content version');
  assert.equal(server.clientCount(canvasId), 1);
  writeFileSync(join(root, MAIN), page('Autumn'));
  await until('the new source', () => V(dom).state.data.sources[MAIN].includes('Autumn'));
  assert.deepEqual(dom.problems, []);
});

test('contract: comment, send, agent reply — all visible without reloading', async (t) => {
  const ctx = await boot(t);
  const { dom, root, sent } = ctx;
  await commentOn(ctx, 'bigger headline');
  const [saved] = await until('the stored comment', () => {
    const list = readComments(root);
    return list.length && list;
  });
  assert.equal(saved.target, 'Main.dc.html#3:1/0');
  assert.deepEqual(saved.point, { x: 60, y: 45 });
  await until('the pin', () => qa(dom, '.kc-pin[data-pin]').length === 1);

  click(dom, $(dom, 'kc-send-all'));
  await until('delivery', () => sent.length === 1);
  assert.deepEqual(sent[0].comments.map((c) => [c.id, c.text, c.mac]), [[saved.id, 'bigger headline', undefined]]);
  await until('status sent', () => V(dom).comments().list?.()?.[0]?.status === 'sent' || readComments(root)[0].status === 'sent');

  resolveComment(root, saved.id, 'headline is 72px now');
  await until('the reply in the viewer', () => dom.window.document.body.textContent.includes('headline is 72px now'));
});

test('contract: an unconfirmed delivery and an imported comment look like what they are', async (t) => {
  const ctx = await boot(t, { onSend: () => ({ delivered: true, unconfirmed: true, reason: 'no answer' }) });
  const { dom, root } = ctx;
  await commentOn(ctx, 'bigger headline');
  await until('the pin', () => qa(dom, '.kc-pin[data-pin]').length === 1);
  click(dom, $(dom, 'kc-send-all'));
  await until('the flag', () => readComments(root)[0]?.unconfirmed === true);
  click(dom, q(dom, '[data-filter="sent"]'));
  const card = () => q(dom, '#kc-comment-list .kc-comment');
  await until('the label', () => card()?.textContent.includes('Sent, not confirmed'));

  // the same file as if the folder had been copied from someone else
  const file = join(root, '.state', 'comments.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  Object.assign(data.comments[0], { mac: 'other-machine', status: 'open', unconfirmed: undefined });
  writeFileSync(file, JSON.stringify(data));
  click(dom, q(dom, '[data-filter="open"]'));
  await until('the imported card', () => card()?.dataset.source === 'imported');
  assert.equal(card().querySelector('.kc-act-send'), null);
  assert.equal($(dom, 'kc-send-all').disabled, true);
});

test('contract: render errors and overflow warnings reach canvas state', async (t) => {
  const { dom, root, frame } = await boot(t);
  frame.emit('kc:error', { message: 'boom is not defined', line: 3 });
  await until('the error', () => readRuntime(root).errors[MAIN]);
  assert.deepEqual(readRuntime(root).errors[MAIN].errors, [{ message: 'boom is not defined', line: 3 }]);
  frame.emit('kc:error', { level: 'warn', message: 'content overflows board width by 38px', width: 400 });
  await until('the warning', () => readRuntime(root).errors[MAIN].errors.length === 2);
  assert.equal(readRuntime(root).errors[MAIN].errors[1].level, 'warn');
  assert.match(q(dom, '.kc-error-title').textContent, /Render error/);
  // the viewer's board size comes from canvas.json: the frame reports its height
  const { h } = JSON.parse(readFileSync(join(root, 'canvas.json'), 'utf8')).boards[MAIN];
  frame.emit('kc:error', { level: 'warn', check: 'bar', message: 'content is hidden under the bottom bar by 26px', height: h });
  await until('the bar warning', () => readRuntime(root).errors[MAIN].errors.length === 3);
  assert.match(formatCheck(checkCanvas(root)), /WARN Main\.dc\.html — render warning in the viewer .*bottom bar by 26px/);
});

test('contract: "ask the agent to fix" and "send as defaults" are delivered', async (t) => {
  const ctx = await boot(t);
  const { dom, root, sent, frame } = ctx;
  frame.emit('kc:error', { message: 'boom is not defined' });
  const fix = await until('the fix button', () => q(dom, '.kc-error-fix'));
  click(dom, fix);
  await until('the error comment to arrive', () => sent.length === 1);
  assert.equal(sent[0].comments[0].kind, 'error');
  assert.equal(sent[0].comments[0].error, 'boom is not defined');
  assert.doesNotMatch(sent[0].comments[0].text, /boom/);
  await V(dom).comments().createAndSend(dom.window.KC.defaultsComment(MAIN, { title: 'Summer' }));
  await until('the defaults comment to arrive', () => sent.length === 2);
  assert.deepEqual(sent[1].comments[0].values, { title: 'Summer' });
  assert.equal(sent[1].comments[0].kind, 'props');
  assert.deepEqual(readComments(root).map((c) => c.status), ['sent', 'sent']);
});

test('contract: view state is accepted as the viewer writes it', async (t) => {
  const ctx = await boot(t);
  const { dom, root, frame } = ctx;
  await until('the first view state', () => readRuntime(root).view);
  V(dom).selectBoard(MAIN);
  await until('the selection', () => readRuntime(root).view.selectedArtboards?.length === 1);
  const view = readRuntime(root).view;
  assert.equal(view.mode, 'canvas');
  assert.deepEqual(view.visibleArtboards, [MAIN]);
  await commentOn({ dom, frame }, 'x');
  await until('an element in the view', () => readRuntime(root).view.selected?.length);
  assert.equal(readRuntime(root).view.selected[0], 'Main.dc.html#3:1/0');
});

test('contract: edit, resolve, reopen and delete from the viewer client', async (t) => {
  const ctx = await boot(t);
  const { dom, root } = ctx;
  await commentOn(ctx, 'one');
  const [c] = await until('the comment', () => readComments(root).length && readComments(root));
  const store = V(dom).store();
  assert.equal((await store.patchComment(c.id, { text: 'two' })).text, 'two');
  assert.equal((await store.patchComment(c.id, { status: 'resolved' })).status, 'resolved');
  assert.equal((await store.patchComment(c.id, { status: 'open' })).status, 'open');
  await store.deleteComment(c.id);
  assert.deepEqual(readComments(root), []);
  await until('the pin to go', () => qa(dom, '.kc-pin[data-pin]').length === 0);
});

test('contract: after a server restart on the same port the viewer reconnects and catches up', async (t) => {
  const { dom, root, server, canvasId, stateDir } = await boot(t);
  const { port, token } = server;
  await server.close();
  await until('the lost stream', () => $(dom, 'kc-live').dataset.status !== 'live');
  writeFileSync(join(root, MAIN), page('Winter'));
  // what the plugin does after a hot reload: same state, port and token
  const again = createLiveServer({ stateDir, port, token, retries: 20 });
  await again.listen();
  t.after(() => again.close());
  assert.equal(again.addCanvas(root).canvasId, canvasId);
  await until('the reconnect', () => $(dom, 'kc-live').dataset.status === 'live', 20000);
  await until('the missed change', () => V(dom).state.data.sources[MAIN].includes('Winter'), 10000);
});

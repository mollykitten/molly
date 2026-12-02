// The host-independent half of the plugin: init, the auto-check after a write, the panel target and the demo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { createInstance } from '../plugin/instance.js';
import { request, makeTmp } from './fixtures-plugin/helpers.js';

const POSTER = readFileSync(new URL('../fixtures/spring-menu/Main.dc.html', import.meta.url), 'utf8');

function open(t, options = {}) {
  const directory = makeTmp('project');
  const stateDir = makeTmp('state');
  const instance = createInstance({ directory, stateDir, ...options });
  t.after(() => instance.dispose());
  return { directory, stateDir, instance };
}

const parseUrl = (url) => {
  const m = /^http:\/\/127\.0\.0\.1:(\d+)\/c\/([^/]+)\/\?t=(.+)$/.exec(url);
  return { port: Number(m[1]), id: m[2], token: m[3] };
};

test('init: creates .molly/design, ignores its state folder and tells the agent the panel shows it', async (t) => {
  const seen = [];
  const { directory, instance } = open(t, { onCanvas: (root, info) => seen.push({ root, ...info }) });
  const text = await instance.handlers.init({}, { sessionID: 'ses_1' });
  const root = join(directory, '.molly', 'design');
  assert.match(text, /^Canvas ready\./);
  assert.match(text, /created: true/);
  assert.match(text, /Design panel/);
  assert.doesNotMatch(text, /viewerUrl|127\.0\.0\.1/, 'the agent is not handed a link: the panel shows the canvas');
  assert.ok(existsSync(join(root, 'canvas.json')));
  assert.equal(readFileSync(join(root, '.gitignore'), 'utf8').trim(), '.state/');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].sessionID, 'ses_1');
  assert.match(await instance.handlers.init({}, { sessionID: 'ses_1' }), /created: false/, 'a second init keeps the canvas');
});

test('panel target: none before a canvas exists, then the agent\'s canvas; the viewer serves it', async (t) => {
  const { instance } = open(t);
  assert.equal(await instance.viewerTarget(), null);
  await instance.handlers.init({}, { sessionID: 'ses_1' });
  const target = await instance.viewerTarget();
  assert.ok(target);
  const { port, id, token } = parseUrl(target.url);
  const api = await request(port, { path: `/c/${id}/api/canvas`, headers: { 'x-design-token': token } });
  assert.equal(api.status, 200);
  const page = await request(port, { path: `/c/${id}/?t=${token}` });
  assert.equal(page.status, 200);
  // the app window frames the viewer; nothing else is allowed to
  assert.equal(page.headers['content-security-policy'], 'frame-ancestors * oc:');
  assert.equal(page.headers['x-frame-options'], undefined);
  const stranger = await request(port, { path: `/c/${id}/` });
  assert.equal(stranger.status, 401, 'without the token there is no page');
});

test('panel target: a canvas already on disk at the default folder is shown without any tool call', async (t) => {
  const { directory, instance } = open(t);
  const root = join(directory, '.molly', 'design');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'canvas.json'), JSON.stringify({ v: 3, title: 'Existing', boards: {}, order: [] }));
  const target = await instance.viewerTarget();
  assert.ok(target?.url);
});

test('demo: the spring menu is served from a copy under MOLLY_HOME, so the packaged fixture never gets state files', async (t) => {
  const home = makeTmp('molly-home');
  const before = process.env.MOLLY_HOME;
  process.env.MOLLY_HOME = home;
  t.after(() => {
    if (before === undefined) delete process.env.MOLLY_HOME;
    else process.env.MOLLY_HOME = before;
  });
  const { instance } = open(t);
  const demo = await instance.demoViewer();
  assert.ok(realpathSync(demo.root).startsWith(realpathSync(home)), demo.root);
  assert.ok(demo.root.endsWith(join('design', 'demo', 'spring-menu')));
  const { port, id, token } = parseUrl(demo.url);
  const api = await request(port, { path: `/c/${id}/api/canvas`, headers: { 'x-design-token': token } });
  assert.equal(api.status, 200);
  assert.ok(!existsSync(new URL('../fixtures/spring-menu/.state', import.meta.url).pathname));
});

test('auto-check: a write of an artboard is followed by the check; other writes are left alone', async (t) => {
  const { directory, instance } = open(t);
  await instance.handlers.init({}, { sessionID: 'ses_1' });
  const root = join(directory, '.molly', 'design');
  writeFileSync(join(root, 'Main.dc.html'), POSTER);
  const summary = instance.afterTool('write', { path: '.molly/design/Main.dc.html', content: POSTER });
  assert.match(summary ?? '', /\[design_check Main\.dc\.html\]/);
  assert.equal(instance.afterTool('write', { path: 'README.md', content: 'x' }), null);
  assert.equal(instance.afterTool('read', { path: '.molly/design/Main.dc.html' }), null, 'only writing tools are checked');
  assert.equal(instance.afterTool('write', undefined), null);
});

test('check: a written canvas is checked through the tool handler', async (t) => {
  const { directory, instance } = open(t);
  await instance.handlers.init({}, { sessionID: 'ses_1' });
  const root = join(directory, '.molly', 'design');
  writeFileSync(join(root, 'Main.dc.html'), POSTER);
  const index = JSON.parse(readFileSync(join(root, 'canvas.json'), 'utf8'));
  index.boards['Main.dc.html'] = { x: 0, y: 0, w: 880, h: 560, title: 'Menu' };
  index.order = ['Main.dc.html'];
  writeFileSync(join(root, 'canvas.json'), JSON.stringify(index));
  const text = await instance.handlers.check({});
  assert.match(text, /(OK|FAILED)/);
  assert.doesNotMatch(text, /canvas_/, 'messages name the design_* tools');
});

test('tools fail with a sentence when there is no canvas', async (t) => {
  const { instance } = open(t);
  await assert.rejects(() => instance.handlers.check({}), /no canvas at .*design_init/);
  await assert.rejects(() => instance.handlers.init({ root: 5 }), /"root" must be a folder path/);
});

test('default state folder is under MOLLY_HOME, never under XDG state or data folders', async () => {
  const { defaultStateDir, mollyHome } = await import('../src/trust.js');
  const keep = { state: process.env.MOLLY_DESIGN_STATE_DIR, home: process.env.MOLLY_HOME };
  delete process.env.MOLLY_DESIGN_STATE_DIR;
  process.env.MOLLY_HOME = '/tmp/molly-home-x';
  try {
    assert.equal(mollyHome(), '/tmp/molly-home-x');
    assert.equal(defaultStateDir(), join('/tmp/molly-home-x', 'design', 'state'));
    process.env.MOLLY_DESIGN_STATE_DIR = '/tmp/elsewhere';
    assert.equal(defaultStateDir(), '/tmp/elsewhere', 'the override still wins');
  } finally {
    for (const [name, value] of [['MOLLY_DESIGN_STATE_DIR', keep.state], ['MOLLY_HOME', keep.home]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('init: a canvas that came with a folder gets its state folder ignored too, and an existing .gitignore is kept', async (t) => {
  const { directory, instance } = open(t);
  const root = join(directory, '.molly', 'design');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'canvas.json'), JSON.stringify({ v: 3, title: 'Cloned', boards: {}, order: [] }));
  await instance.handlers.init({}, { sessionID: 'ses_1' });
  assert.equal(readFileSync(join(root, '.gitignore'), 'utf8').trim(), '.state/');
  writeFileSync(join(root, '.gitignore'), 'mine\n');
  await instance.handlers.init({}, { sessionID: 'ses_1' });
  assert.equal(readFileSync(join(root, '.gitignore'), 'utf8'), 'mine\n');
});

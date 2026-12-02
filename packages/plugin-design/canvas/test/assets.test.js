// A compiled binary cannot read the viewer's files or the demo board from disk, so the host embeds them as texts
// (src/assets.ts). These tests keep the embedded copies identical to the files they stand for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildLiveViewerHtml } from '../scripts/build-viewer.mjs';
import { createInstance } from '../plugin/instance.js';
import { all, demo, viewerAssets } from '../../src/assets.ts';
import { makeTmp } from './fixtures-plugin/helpers.js';

const BASES = { apiBase: '/c/abc/api', filesBase: '/c/abc/files/' };
const FIXTURE = new URL('../fixtures/spring-menu/', import.meta.url).pathname;

test('assets: the viewer page built from the embedded texts is the one built from disk', () => {
  assert.equal(buildLiveViewerHtml({ ...BASES, assets: viewerAssets }), buildLiveViewerHtml(BASES));
});

test('assets: the embedded demo board has every file of the fixture, byte for byte', () => {
  const embedded = demo();
  assert.deepEqual(Object.keys(embedded).sort(), readdirSync(FIXTURE).sort());
  for (const [name, file] of Object.entries(embedded)) {
    const disk = readFileSync(join(FIXTURE, name));
    const bytes = typeof file === 'string' ? Buffer.from(file) : Buffer.from(file.base64, 'base64');
    assert.ok(bytes.equals(disk), name);
  }
});

test('assets: an instance given the embedded texts serves the viewer and copies the demo out of them', async (t) => {
  const home = makeTmp('molly-home');
  const before = process.env.MOLLY_HOME;
  process.env.MOLLY_HOME = home;
  t.after(() => {
    if (before === undefined) delete process.env.MOLLY_HOME;
    else process.env.MOLLY_HOME = before;
  });
  const instance = createInstance({ directory: makeTmp('project'), stateDir: makeTmp('state'), assets: all() });
  t.after(() => instance.dispose());
  const shown = await instance.demoViewer();
  const url = new URL(shown.url);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<title>[^<]*<\/title>/);
  assert.equal(html.includes('@@'), false, 'no template token is left in the page');
  for (const name of Object.keys(demo())) {
    assert.ok(readFileSync(join(shown.root, name)).length > 0, name);
  }
  assert.ok(readFileSync(join(shown.root, 'grain.png')).equals(readFileSync(join(FIXTURE, 'grain.png'))));
});

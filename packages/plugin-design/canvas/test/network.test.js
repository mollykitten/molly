// The viewer and the runtime make no network calls of their own. The one external host they know is the font service an
// artboard's own design may link (user content); it appears only in the artboard's CSP.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { buildLiveViewerHtml } from '../scripts/build-viewer.mjs';

const HERE = new URL('.', import.meta.url).pathname;
const SOURCES = ['../src', '../viewer'].flatMap((dir) =>
  readdirSync(join(HERE, dir)).map((name) => join(HERE, dir, name)),
);
const FONT_HOSTS = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];

const externalUrls = (text) =>
  [...text.matchAll(/https?:\/\/[^\s'"`)<>]+/g)].map((m) => m[0]).filter((url) => !url.includes('${') && !/^https?:\/\/(127\.0\.0\.1|localhost)\b/.test(url));

test('network: no source file of the viewer or the engine names an external host except the artboard font CSP', () => {
  for (const file of SOURCES) {
    const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    const found = externalUrls(code).filter((url) => !FONT_HOSTS.some((host) => url.startsWith(host)));
    assert.deepEqual(found, [], file);
  }
});

test('network: the viewer page has no stylesheet, script, font or image from outside, and no @import', () => {
  const html = buildLiveViewerHtml({ apiBase: '/c/x/api', filesBase: '/c/x/files/' });
  assert.doesNotMatch(html, /<(link|script|img)\b[^>]*\b(href|src)=["']https?:/i);
  assert.doesNotMatch(html, /@import/i);
  assert.doesNotMatch(html, /url\(\s*["']?https?:/i);
  for (const url of externalUrls(html)) {
    assert.ok(FONT_HOSTS.some((host) => url.startsWith(host)), `unexpected external host in the viewer page: ${url}`);
  }
});

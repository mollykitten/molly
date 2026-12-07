import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { exportBoards, exportErrors, exportHtml, exportName, renderDocument } from '../src/export.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(REPO, 'fixtures', 'spring-menu');
const SUPPORT = readFileSync(join(REPO, 'src', 'support.js'), 'utf8');

/** A copy of the demo canvas, with canvas.json changed by `edit`. */
function canvas(edit = (index) => index) {
  const dir = mkdtempSync(join(tmpdir(), 'kc-export-'));
  cpSync(FIXTURE, dir, { recursive: true });
  const index = JSON.parse(readFileSync(join(dir, 'canvas.json'), 'utf8'));
  writeFileSync(join(dir, 'canvas.json'), JSON.stringify(edit(index)));
  return dir;
}

test('a render document carries the runtime, a strict CSP and the boot script, and loads no ./support.js', () => {
  const html = renderDocument({
    source: '<!doctype html><html><head><script src="./support.js"></script></head><body><x-dc>hi</x-dc></body></html>',
    support: SUPPORT,
    filename: 'Main.dc.html',
  });
  assert.ok(html.startsWith('<!doctype html><html><head><meta http-equiv="Content-Security-Policy"'));
  // The runtime's own doc comment names the tag; the tag itself is gone.
  assert.ok(!html.includes('<script src="./support.js"></script>'), 'the runtime is inline, not loaded');
  assert.ok(html.includes('window.ArtRuntime'), 'the runtime and the boot script are in');
  assert.ok(html.includes('__MOLLY_RENDER__'));
  assert.equal((html.match(/<!doctype/gi) ?? []).length, 1, 'one doctype: the source loses its own');
  const csp = /content="([^"]*)"/.exec(html)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /frame-src 'none'/);
  // The only hosts: the two Google Fonts ones the canvas frames allow.
  assert.deepEqual([...new Set(csp.match(/https:\/\/[^\s;]+/g))].sort(), ['https://fonts.googleapis.com', 'https://fonts.gstatic.com']);
});

test('a render document refuses a runtime that would close its script element', () => {
  assert.throws(() => renderDocument({ source: '', support: 'x = "</script>"', filename: 'Main.dc.html' }),
    (error) => exportErrors(error).join() === 'support.js: support.js cannot be inlined',
  );
});

test('the artboards come in canvas order with their size, paper and inline assets', () => {
  const dir = canvas((index) => {
    index.order = ['Option-B.dc.html', 'Main.dc.html'];
    index.boards['Main.dc.html'].paper = 'a4';
    index.boards['Main.dc.html'].print = 'flow';
    return index;
  });
  const plan = exportBoards({ canvasDir: dir, support: SUPPORT });
  assert.equal(plan.title, 'Spring Menu');
  assert.deepEqual(
    plan.boards.map(({ key, title, width, height, paper, flow }) => ({ key, title, width, height, paper, flow })),
    [
      { key: 'Option-B.dc.html', title: 'Night', width: 640, height: 400, paper: undefined, flow: false },
      { key: 'Main.dc.html', title: 'Menu', width: 640, height: 400, paper: 'a4', flow: true },
    ],
  );
  // grain.png of the night board is a data: URI now; nothing points at a local file.
  const night = plan.boards[0].html;
  assert.ok(night.includes('data:image/png;base64,'));
  assert.ok(!/src="grain\.png"/.test(night));
});

test('only the artboards asked for; an unknown one is an error that names it', () => {
  const plan = exportBoards({ canvasDir: FIXTURE, support: SUPPORT, boards: ['Option-B.dc.html'] });
  assert.deepEqual(plan.boards.map((board) => board.key), ['Option-B.dc.html']);
  assert.throws(
    () => exportBoards({ canvasDir: FIXTURE, support: SUPPORT, boards: ['Nope.dc.html'] }),
    (error) => exportErrors(error).join() === 'Nope.dc.html: no artboard "Nope.dc.html" in canvas.json',
  );
});

test('a broken canvas cannot be exported, and says why', () => {
  const dir = canvas((index) => {
    index.boards['Main.dc.html'].w = 'wide';
    return index;
  });
  assert.throws(() => exportBoards({ canvasDir: dir, support: SUPPORT }), (error) => exportErrors(error).length > 0);
});

test('the HTML export is the static viewer: every artboard inline, no server, no host but Google Fonts', () => {
  const { html, title } = exportHtml({ canvasDir: FIXTURE });
  assert.equal(title, 'Spring Menu');
  assert.match(html, /"mode":"static"/);
  assert.ok(html.includes('Main.dc.html') && html.includes('Option-B.dc.html'));
  assert.ok(html.includes('data:image/png;base64,'), 'the local asset is inline');
  assert.ok(!/127\.0\.0\.1|localhost/.test(html), 'it names no local server');
  const hosts = new Set([...html.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1].toLowerCase()));
  for (const host of hosts) assert.ok(/(^|\.)(googleapis|gstatic)\.com$|^www\.w3\.org$/.test(host), `unexpected host ${host}`);
});

test('export names keep words and drop path characters', () => {
  assert.equal(exportName('Main.dc.html'), 'Main');
  assert.equal(exportName('Menu: spring/summer'), 'Menu spring summer');
  assert.equal(exportName('  ..hidden '), 'hidden');
  assert.equal(exportName(''), 'Design');
  assert.equal(exportName('Меню весны'), 'Меню весны');
  assert.equal(exportName('CON.dc.html'), 'CON_');
  assert.equal(exportName('com1.draft'), 'com1.draft_');
  assert.equal(exportName('Console'), 'Console');
  assert.equal(exportName('Menu. '), 'Menu');
});

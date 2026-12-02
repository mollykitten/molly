import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync, symlinkSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

import { buildViewer, buildLiveViewerHtml } from '../scripts/build-viewer.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(REPO, 'fixtures', 'spring-menu');

// The 1x1 PNG used for asset-inlining cases (same bytes as the fixture's grain.png).
const PNG_1PX_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG_1PX = Buffer.from(PNG_1PX_BASE64, 'base64');

let tmpCounter = 0;
function makeTmp() {
  return mkdtempSync(join(tmpdir(), `kc-build-${++tmpCounter}-`));
}

/**
 * Writes a minimal but valid canvas into a fresh tmp dir:
 * two boards, tokens.json; extra tweaks per case via the hooks.
 */
function makeCanvas({ boardA, boardB, canvas } = {}) {
  const dir = makeTmp();
  const boardAHtml = boardA ?? simpleBoard('Main', 'MAIN-MARKER');
  const boardBHtml = boardB ?? simpleBoard('Option B', 'OPTION-MARKER');
  writeFileSync(join(dir, 'Main.dc.html'), boardAHtml);
  writeFileSync(join(dir, 'Option-B.dc.html'), boardBHtml);
  writeFileSync(join(dir, 'tokens.json'), JSON.stringify({ colors: { accent: '#b45309' } }));
  writeFileSync(
    join(dir, 'canvas.json'),
    JSON.stringify(
      canvas ?? {
        v: 3,
        title: 'Test Canvas',
        boards: {
          'Main.dc.html': { x: 0, y: 0, w: 640, h: 400, title: 'Main' },
          'Option-B.dc.html': { x: 760, y: 0, w: 640, h: 400, title: 'Option B' },
        },
        order: ['Main.dc.html', 'Option-B.dc.html'],
        pages: [{ id: 'main', name: 'Main' }],
      },
    ),
  );
  return dir;
}

function simpleBoard(title, marker) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title><script src="./support.js"></${'script'}></head>
<body>
<x-dc><helmet><style>body { margin: 0; }</style></helmet>
<div><h1>${marker}</h1><p style="color: {{accent}}">{{title}}</p></div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"accent":{"editor":"color","default":"#b45309"},"title":{"editor":"text","default":"${title}"}}'>
class Component extends DCLogic { renderVals() { return { accent: this.props.accent ?? '#b45309', title: this.props.title ?? '${title}' }; } }
</${'script'}>
</body>
</html>`;
}

function jsonScript(html, id) {
  const el = new JSDOM(html).window.document.getElementById(id);
  assert.ok(el, `built viewer carries <script id="${id}">`);
  return JSON.parse(el.textContent);
}

/** {canvas, tokens, sources, title} inlined into a static or hosted page. */
const dataOf = (html) => jsonScript(html, 'kc-canvas-data');

// --- happy path ---------------------------------------------------------

test('build: one self-contained HTML with canvas.json data, both artboards, support.js and viewer js inlined', () => {
  const dir = makeCanvas();
  const out = join(makeTmp(), 'viewer.html');
  buildViewer({ canvasDir: dir, outPath: out });

  const html = readFileSync(out, 'utf8');
  assert.match(html, /<script type="text\/plain" id="kc-support-src">/, 'support.js inlined, inert in the host');
  assert.match(html, /global\.ArtRuntime = ArtRuntime/);
  assert.match(html, /<script type="text\/plain" id="kc-frame-src">/, 'frame bridge inlined, inert in the host');
  assert.match(html, /DesignViewer/, 'viewer js is inlined');
  assert.match(html, /<title>Test Canvas<\/title>/);
  assert.deepEqual(jsonScript(html, 'kc-config'), { mode: 'static' });

  const data = dataOf(html);
  assert.equal(data.title, 'Test Canvas');
  assert.equal(data.canvas.v, 3);
  assert.deepEqual(data.canvas.order, ['Main.dc.html', 'Option-B.dc.html']);
  assert.deepEqual(Object.keys(data.sources), ['Main.dc.html', 'Option-B.dc.html']);
  assert.match(data.sources['Main.dc.html'], /MAIN-MARKER/, 'board A source is inlined');
  assert.match(data.sources['Option-B.dc.html'], /OPTION-MARKER/, 'board B source is inlined');
});

test('build: output parses in jsdom with zero errors — smoke over fixtures/spring-menu', () => {
  const out = join(makeTmp(), 'viewer.html');
  buildViewer({ canvasDir: FIXTURE, outPath: out });
  const html = readFileSync(out, 'utf8');

  const problems = [];
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    resources: undefined, // no network, no resource loading — file://-like
  });
  dom.window.addEventListener('error', (e) => problems.push(String(e.error ?? e.message)));
  assert.equal(dom.window.ArtRuntime, undefined, 'artboard runtime never runs in the host page');
  assert.deepEqual(Object.keys(dataOf(html).sources), ['Main.dc.html', 'Option-B.dc.html']);
  assert.deepEqual(problems, [], 'no uncaught errors while the viewer boots');
});

test('build: inlines local image/font assets as data: URIs (ledger ruling — the ban applies to sources, not the artifact)', () => {
  const dir = makeTmp();
  writeFileSync(
    join(dir, 'Main.dc.html'),
    simpleBoard('Main', 'MAIN-MARKER')
      .replace('<div>', '<div>')
      .replace(
        '<h1>MAIN-MARKER</h1>',
        '<h1>MAIN-MARKER</h1><img src="dot.png" alt=""><div class="tex"></div>',
      )
      .replace(
        '<style>body { margin: 0; }</style>',
        '<style>body { margin: 0; } .tex { background-image: url(dot.png); }</style>',
      ),
  );
  writeFileSync(join(dir, 'dot.png'), PNG_1PX);
  writeFileSync(join(dir, 'canvas.json'), JSON.stringify({
    v: 3,
    boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
    order: ['Main.dc.html'],
  }));
  const out = join(makeTmp(), 'viewer.html');
  buildViewer({ canvasDir: dir, outPath: out });

  const source = dataOf(readFileSync(out, 'utf8')).sources['Main.dc.html'];
  assert.match(source, /src="data:image\/png;base64,/, 'img src inlined as data: URI');
  assert.match(source, /url\(data:image\/png;base64,/, 'css url() inlined as data: URI');
  assert.doesNotMatch(source, /src="dot\.png"/, 'the relative asset reference is gone');
  assert.doesNotMatch(source, /url\(dot\.png\)/, 'the css asset reference is gone');
});

test('build: a relative asset whose file is missing fails the build with the path', () => {
  const dir = makeTmp();
  writeFileSync(
    join(dir, 'Main.dc.html'),
    simpleBoard('Main', 'MAIN-MARKER').replace('<h1>MAIN-MARKER</h1>', '<img src="missing.png" alt="">'),
  );
  writeFileSync(join(dir, 'canvas.json'), JSON.stringify({
    v: 3,
    boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
    order: ['Main.dc.html'],
  }));

  assert.throws(
    () => buildViewer({ canvasDir: dir, outPath: join(makeTmp(), 'v.html') }),
    (err) => {
      assert.ok(Array.isArray(err.errors), 'carries an errors list');
      assert.match(err.errors[0].message, /missing\.png/);
      assert.equal(err.errors[0].path, 'Main.dc.html');
      return true;
    },
  );
});

test('build: artboard text that looks like closing tags cannot break out of the inline data', () => {
  const dir = makeCanvas({
    boardA: simpleBoard('Main', 'MAIN-MARKER').replace(
      '<h1>MAIN-MARKER</h1>',
      '<p>use </' + 'template> and </' + 'script><' + 'script>window.__escaped = 1</' + 'script><!-- here</p>',
    ),
  });
  const out = join(makeTmp(), 'viewer.html');
  buildViewer({ canvasDir: dir, outPath: out });
  const html = readFileSync(out, 'utf8');
  const dom = new JSDOM(html, { runScripts: 'dangerously' });
  assert.equal(dom.window.__escaped, undefined);
  assert.match(dataOf(html).sources['Main.dc.html'], /window\.__escaped = 1/, 'the source survives byte for byte');
});

// --- refusals -----------------------------------------------------------

test('build: invalid canvas.json (v !== 3) fails with the validator error list', () => {
  const dir = makeCanvas({ canvas: { v: 2, boards: {}, order: [] } });
  assert.throws(
    () => buildViewer({ canvasDir: dir, outPath: join(makeTmp(), 'v.html') }),
    (err) => {
      assert.ok(Array.isArray(err.errors) && err.errors.length >= 1);
      assert.match(err.errors[0].message, /"v" must be 3/);
      return true;
    },
  );
});

test('build: invalid artboard (hole expression) fails with the validator error list', () => {
  const dir = makeCanvas({
    boardA: simpleBoard('Main', 'MAIN-MARKER').replace('{{title}}', '{{title + 1}}'),
  });
  assert.throws(
    () => buildViewer({ canvasDir: dir, outPath: join(makeTmp(), 'v.html') }),
    (err) => {
      assert.ok(Array.isArray(err.errors) && err.errors.length >= 1);
      assert.match(err.errors[0].message, /title \+ 1/);
      return true;
    },
  );
});

test('build: missing board file fails; unreadable canvas.json fails', () => {
  const dir = makeCanvas();
  rmSync(join(dir, 'Option-B.dc.html'));
  assert.throws(
    () => buildViewer({ canvasDir: dir, outPath: join(makeTmp(), 'v.html') }),
    (err) => err.errors.some((e) => /Option-B\.dc\.html/.test(e.message)),
  );

  const dir2 = makeTmp();
  writeFileSync(join(dir2, 'canvas.json'), '{nope');
  assert.throws(
    () => buildViewer({ canvasDir: dir2, outPath: join(makeTmp(), 'v.html') }),
    (e) => e.errors.some((x) => /canvas\.json/.test(x.message)),
  );
});

test('build: board keys and asset refs cannot escape the canvas directory', () => {
  // Board key traversal — the index is authored data; reading outside the
  // canvas dir is never legitimate (flat layout, files next to canvas.json).
  const dir = makeCanvas({
    canvas: {
      v: 3,
      boards: { '../outside.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
      order: ['../outside.dc.html'],
    },
  });
  assert.throws(
    () => buildViewer({ canvasDir: dir, outPath: join(makeTmp(), 'v.html') }),
    (e) => e.errors.some((x) => /flat file name|canvas directory/.test(x.message)),
  );

  // Asset ref traversal — an arbitrary local file must not leak into the
  // published artifact as a data: URI.
  const base = mkdtempSync(join(tmpdir(), 'kc-trav-'));
  const dir2 = join(base, 'canvas');
  mkdirSync(dir2);
  try {
    writeFileSync(join(dir2, 'Main.dc.html'), simpleBoard('Main', 'MAIN-MARKER').replace(
      '<h1>MAIN-MARKER</h1>',
      '<img src="../secret.png" alt="">',
    ));
    writeFileSync(join(dir2, 'canvas.json'), JSON.stringify({
      v: 3,
      boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
      order: ['Main.dc.html'],
    }));
    writeFileSync(join(base, 'secret.png'), PNG_1PX); // outside the canvas dir
    assert.throws(
      () => buildViewer({ canvasDir: dir2, outPath: join(makeTmp(), 'v.html') }),
      (e) => e.errors.some((x) => x.path === 'Main.dc.html' && /escapes the canvas directory/.test(x.message)),
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('build: unquoted attribute values count too — missing file fails, present file inlines', () => {
  const dir = makeTmp();
  const withImgs = (imgs) =>
    simpleBoard('Main', 'MAIN-MARKER').replace('<h1>MAIN-MARKER</h1>', imgs);
  writeFileSync(join(dir, 'Main.dc.html'), withImgs('<img src=dot.png alt=""><img src=missing.png alt="">'));
  writeFileSync(join(dir, 'dot.png'), PNG_1PX);
  writeFileSync(join(dir, 'canvas.json'), JSON.stringify({
    v: 3,
    boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
    order: ['Main.dc.html'],
  }));

  // Unquoted src=missing.png — a valid board that silently kept a dead
  // reference before — must fail the build like its quoted sibling.
  assert.throws(
    () => buildViewer({ canvasDir: dir, outPath: join(makeTmp(), 'v.html') }),
    (err) => {
      assert.ok(err.errors.some((e) => /missing\.png/.test(e.message) && e.path === 'Main.dc.html'));
      return true;
    },
  );

  // Present unquoted refs inline as data: URIs — src, poster and link href.
  writeFileSync(join(dir, 'poster.png'), PNG_1PX);
  writeFileSync(join(dir, 'theme.css'), 'body { margin: 0; }');
  writeFileSync(
    join(dir, 'Main.dc.html'),
    withImgs('<img src=dot.png alt=""><video poster=poster.png></video><link rel=stylesheet href=theme.css>'),
  );
  const out = join(makeTmp(), 'viewer.html');
  buildViewer({ canvasDir: dir, outPath: out });
  const source = dataOf(readFileSync(out, 'utf8')).sources['Main.dc.html'];
  assert.match(source, /src="data:image\/png;base64,/, 'unquoted img src inlined');
  assert.match(source, /poster="data:image\/png;base64,/, 'poster attribute handled');
  assert.match(source, /href="data:text\/css;base64,/, 'unquoted link href inlined');
  assert.doesNotMatch(source, /"dot\.png"|"poster\.png"|href=theme\.css/, 'relative refs gone');
});

test('build: symlinked assets and board files cannot point outside the canvas directory', () => {
  const base = mkdtempSync(join(tmpdir(), 'kc-sym-'));
  const dir = join(base, 'canvas');
  mkdirSync(dir);
  try {
    // An asset inside the canvas dir that is a symlink to a file OUTSIDE:
    // readFileSync would happily follow it and leak the file's bytes.
    writeFileSync(join(base, 'secret.png'), PNG_1PX);
    symlinkSync(join(base, 'secret.png'), join(dir, 'leak.png'));
    writeFileSync(
      join(dir, 'Main.dc.html'),
      simpleBoard('Main', 'MAIN-MARKER').replace('<h1>MAIN-MARKER</h1>', '<img src="leak.png" alt="">'),
    );
    writeFileSync(join(dir, 'canvas.json'), JSON.stringify({
      v: 3,
      boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
      order: ['Main.dc.html'],
    }));
    assert.throws(
      () => buildViewer({ canvasDir: dir, outPath: join(makeTmp(), 'v.html') }),
      (e) =>
        e.errors.some(
          (x) => x.path === 'Main.dc.html' && /symlink/.test(x.message) && /outside the canvas directory/.test(x.message),
        ),
      'symlinked asset refused',
    );

    // Same rule for a symlinked BOARD file: its whole source would be inlined.
    rmSync(join(dir, 'Main.dc.html'));
    writeFileSync(join(base, 'outside.dc.html'), simpleBoard('Main', 'MAIN-MARKER'));
    symlinkSync(join(base, 'outside.dc.html'), join(dir, 'Main.dc.html'));
    assert.throws(
      () => buildViewer({ canvasDir: dir, outPath: join(makeTmp(), 'v.html') }),
      (e) => e.errors.some((x) => x.path === 'Main.dc.html' && /symlink/.test(x.message)),
      'symlinked board file refused',
    );

    // A symlink that stays INSIDE the canvas dir is fine.
    rmSync(join(dir, 'Main.dc.html'));
    writeFileSync(join(dir, 'real.dc.html'), simpleBoard('Main', 'MAIN-MARKER'));
    symlinkSync(join(dir, 'real.dc.html'), join(dir, 'Main.dc.html'));
    writeFileSync(join(dir, 'dot.png'), PNG_1PX);
    symlinkSync(join(dir, 'dot.png'), join(dir, 'alias.png'));
    writeFileSync(
      join(dir, 'Main.dc.html'),
      simpleBoard('Main', 'MAIN-MARKER').replace('<h1>MAIN-MARKER</h1>', '<img src="alias.png" alt="">'),
    );
    const out = join(makeTmp(), 'viewer.html');
    buildViewer({ canvasDir: dir, outPath: out });
    assert.match(dataOf(readFileSync(out, 'utf8')).sources['Main.dc.html'], /src="data:image\/png;base64,/, 'internal symlink resolves and inlines');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('build: hidden canvas files (.env, .state) do not get into the artifact in any mode', () => {
  const base = mkdtempSync(join(tmpdir(), 'kc-hidden-'));
  const dir = join(base, 'canvas');
  mkdirSync(join(dir, '.state'), { recursive: true });
  try {
    writeFileSync(join(dir, '.env'), 'SECRET=1');
    writeFileSync(join(dir, '.state', 'comments.json'), '{"colors":{"secret":"#000"}}');
    symlinkSync(join(dir, '.env'), join(dir, 'alias.png'));
    const index = { v: 3, boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } }, order: ['Main.dc.html'] };
    const attempt = (markup, extra = {}) => {
      writeFileSync(join(dir, 'canvas.json'), JSON.stringify({ ...index, ...extra }));
      writeFileSync(join(dir, 'Main.dc.html'), simpleBoard('Main', 'MARK').replace('<h1>MARK</h1>', markup));
      return ['static', 'hosted'].map((mode) => () =>
        buildViewer({ canvasDir: dir, outPath: join(makeTmp(), mode === 'hosted' ? 'site' : 'v.html'), mode }));
    };
    for (const markup of [
      '<img src=".env" alt="">',
      '<link rel="stylesheet" href="./.state/comments.json">',
      '<style>h1{background:url(.state/comments.json)}</style>',
      '<img src="alias.png" alt="">',
    ]) {
      for (const run of attempt(markup)) {
        assert.throws(run, (e) => e.errors.some((x) => /hidden file or directory/.test(x.message)), markup);
      }
    }
    symlinkSync(join(dir, '.state', 'comments.json'), join(dir, 'tokens.json'));
    for (const run of attempt('<h1>ok</h1>')) {
      assert.throws(run, (e) => e.errors.some((x) => /hidden file or directory/.test(x.message)), 'tokens');
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// --- tokens.json ---------------------------------------------------------

test('build: tokens.json is inlined into the data for the viewer palette', () => {
  const dir = makeCanvas(); // carries tokens.json {colors:{accent:'#b45309'}}
  const out = join(makeTmp(), 'viewer.html');
  buildViewer({ canvasDir: dir, outPath: out });
  assert.equal(dataOf(readFileSync(out, 'utf8')).tokens.colors.accent, '#b45309');
});

test('build: tokens.json read from the index field; refusals for missing, broken, escaping files', () => {
  // Named in the index but absent → build error naming the file.
  const dir = makeCanvas({ canvas: {
    v: 3,
    tokens: 'palette.json',
    boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
    order: ['Main.dc.html'],
  } });
  assert.throws(
    () => buildViewer({ canvasDir: dir, outPath: join(makeTmp(), 'v.html') }),
    (e) => e.errors.some((x) => /palette\.json/.test(x.message) && x.path === 'tokens'),
  );

  // Present but broken JSON (default name) → build error.
  const dir2 = makeCanvas();
  writeFileSync(join(dir2, 'tokens.json'), '{nope');
  assert.throws(
    () => buildViewer({ canvasDir: dir2, outPath: join(makeTmp(), 'v.html') }),
    (e) => e.errors.some((x) => x.path === 'tokens' && /invalid JSON/.test(x.message)),
  );

  // The index field cannot point outside the canvas dir.
  const dir3 = makeCanvas({ canvas: {
    v: 3,
    tokens: '../secret.json',
    boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
    order: ['Main.dc.html'],
  } });
  assert.throws(
    () => buildViewer({ canvasDir: dir3, outPath: join(makeTmp(), 'v.html') }),
    (e) => e.errors.some((x) => x.path === 'tokens' && /flat file name/.test(x.message)),
  );

  // tokens.json symlinked outside → refused like any other asset.
  const base = mkdtempSync(join(tmpdir(), 'kc-sym-tok-'));
  const dir4 = join(base, 'canvas');
  mkdirSync(dir4);
  try {
    writeFileSync(join(dir4, 'Main.dc.html'), simpleBoard('Main', 'MAIN-MARKER'));
    writeFileSync(join(dir4, 'canvas.json'), JSON.stringify({
      v: 3,
      boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } },
      order: ['Main.dc.html'],
    }));
    writeFileSync(join(base, 'palette.json'), '{"colors":{}}');
    symlinkSync(join(base, 'palette.json'), join(dir4, 'tokens.json'));
    assert.throws(
      () => buildViewer({ canvasDir: dir4, outPath: join(makeTmp(), 'v.html') }),
      (e) => e.errors.some((x) => x.path === 'tokens' && /symlink/.test(x.message)),
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// --- CLI surface --------------------------------------------------------

function cli(args) {
  return spawnSync(process.execPath, ['scripts/build-viewer.mjs', ...args], { cwd: REPO });
}

test('CLI: node scripts/build-viewer.mjs <canvasDir> -o <out.html> exits 0 and writes the file', () => {
  const dir = makeCanvas();
  const out = join(makeTmp(), 'viewer.html');
  const r = cli([dir, '-o', out]);
  assert.equal(r.status, 0, `stderr: ${r.stderr.toString()}`);
  assert.ok(readFileSync(out, 'utf8').includes('MAIN-MARKER'));
});

test('CLI: --mode hosted --out <dir> writes the bundle', () => {
  const dir = makeCanvas();
  const out = join(makeTmp(), 'bundle');
  const r = cli([dir, '--mode', 'hosted', '--out', out]);
  assert.equal(r.status, 0, `stderr: ${r.stderr.toString()}`);
  assert.ok(existsSync(join(out, 'index.html')));
});

test('CLI: unknown mode is a usage error', () => {
  const r = cli([makeCanvas(), '--mode', 'live', '--out', join(makeTmp(), 'x')]);
  assert.equal(r.status, 2);
  assert.match(r.stderr.toString(), /usage/i);
});

test('CLI: invalid canvas exits non-zero and lists validator errors on stderr', () => {
  const dir = makeCanvas({ canvas: { v: 9, boards: {}, order: [] } });
  const r = cli([dir, '-o', join(makeTmp(), 'v.html')]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr.toString(), /"v" must be 3|v.*must be 3/);
});

test('CLI: usage error when arguments are missing', () => {
  const r = cli([]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr.toString(), /usage/i);
});

// --- live ----------------------------------------------------------------

test('live: buildLiveViewerHtml — mode live, no canvas data inline, paths in the config', () => {
  const html = buildLiveViewerHtml({ apiBase: '/c/abc/api/', filesBase: '/c/abc/files/' });
  assert.equal(typeof html, 'string');
  assert.match(html, /<body data-view="canvas" data-mode="live">/);
  assert.deepEqual(jsonScript(html, 'kc-config'), { mode: 'live', apiBase: '/c/abc/api/', filesBase: '/c/abc/files/' });
  assert.equal(new JSDOM(html).window.document.getElementById('kc-canvas-data'), null);
  assert.doesNotMatch(html, /@@[A-Z_]+@@(?![^<]*<\/script>)/);
});

test('live: buildLiveViewerHtml requires both bases and cannot be injected through them', () => {
  assert.throws(() => buildLiveViewerHtml({ apiBase: '/a/' }), /filesBase/);
  assert.throws(() => buildLiveViewerHtml(), /apiBase/);
  const html = buildLiveViewerHtml({ apiBase: '/</script><script>alert(1)</script>', filesBase: '/f/', title: '<b>' });
  assert.doesNotMatch(html, /<script>alert\(1\)/);
  assert.match(html, /<title>&lt;b&gt;<\/title>/);
});

// --- hosted bundle (spec §6.1) --------------------------------------------

function hostedCanvas() {
  const dir = makeCanvas({
    boardA: simpleBoard('Main', 'MAIN-MARKER').replace('<h1>MAIN-MARKER</h1>', '<h1>MAIN-MARKER</h1><img src="img/dot.png" alt="">'),
  });
  mkdirSync(join(dir, 'img'));
  writeFileSync(join(dir, 'img', 'dot.png'), PNG_1PX);
  writeFileSync(join(dir, 'support.js'), '// local copy, never shipped');
  mkdirSync(join(dir, '.state'));
  writeFileSync(join(dir, '.state', 'comments.json'), '[{"text":"SECRET-COMMENT"}]');
  writeFileSync(join(dir, '.env'), 'SECRET');
  return dir;
}

function tree(dir, rel = '') {
  return readdirSync(join(dir, rel), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? tree(dir, join(rel, e.name)) : [join(rel, e.name)]))
    .sort();
}

test('hosted: index.html with inline data plus assets by relative path; no .state, dotfiles or .dc.html copies', () => {
  const out = join(makeTmp(), 'bundle');
  const res = buildViewer({ canvasDir: hostedCanvas(), outPath: out, mode: 'hosted' });
  assert.deepEqual(tree(out), ['.kc-bundle.json', 'img/dot.png', 'index.html']);
  assert.deepEqual(res.files.sort(), ['img/dot.png', 'index.html']);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  assert.match(html, /data-mode="hosted"/);
  assert.deepEqual(jsonScript(html, 'kc-config'), { mode: 'hosted', apiBase: 'api/', filesBase: './' });
  const data = dataOf(html);
  assert.match(data.sources['Main.dc.html'], /src="img\/dot\.png"/, 'assets stay relative');
  assert.equal(data.tokens.colors.accent, '#b45309');
  assert.doesNotMatch(html, /SECRET-COMMENT/);
});

test('hosted: a missing asset fails the build; a symlink out of the canvas or into .state is refused', () => {
  const dir = hostedCanvas();
  rmSync(join(dir, 'img', 'dot.png'));
  assert.throws(
    () => buildViewer({ canvasDir: dir, outPath: join(makeTmp(), 'b'), mode: 'hosted' }),
    (e) => e.errors.some((x) => /dot\.png/.test(x.message)),
  );

  const dir2 = hostedCanvas();
  const outside = join(makeTmp(), 'secret.txt');
  writeFileSync(outside, 'secret');
  symlinkSync(outside, join(dir2, 'leak.txt'));
  assert.throws(
    () => buildViewer({ canvasDir: dir2, outPath: join(makeTmp(), 'b'), mode: 'hosted' }),
    (e) => e.errors.some((x) => x.path === 'leak.txt' && /outside/.test(x.message)),
  );

  const dir3 = hostedCanvas();
  symlinkSync(join(dir3, '.state', 'comments.json'), join(dir3, 'public.json'));
  assert.throws(
    () => buildViewer({ canvasDir: dir3, outPath: join(makeTmp(), 'b'), mode: 'hosted' }),
    (e) => e.errors.some((x) => x.path === 'public.json' && /hidden/.test(x.message)),
  );
});

test('hosted: rebuild replaces our own bundle (stale assets go), foreign or source directories are left alone', () => {
  const dir = hostedCanvas();
  writeFileSync(join(dir, 'img', 'old.png'), PNG_1PX);
  const out = join(makeTmp(), 'bundle');
  buildViewer({ canvasDir: dir, outPath: out, mode: 'hosted' });
  rmSync(join(dir, 'img', 'old.png'));
  buildViewer({ canvasDir: dir, outPath: out, mode: 'hosted' });
  assert.deepEqual(tree(out), ['.kc-bundle.json', 'img/dot.png', 'index.html']);

  const refused = (target) => assert.throws(
    () => buildViewer({ canvasDir: dir, outPath: target, mode: 'hosted' }),
    (e) => e.errors.some((x) => x.path === 'out'),
    target,
  );
  // A bundle of its own, where a person put their stuff: nothing is deleted.
  writeFileSync(join(out, 'precious.txt'), 'mine');
  mkdirSync(join(out, '.git'));
  writeFileSync(join(out, '.git', 'HEAD'), 'ref');
  refused(out);
  assert.deepEqual(tree(out), ['.git/HEAD', '.kc-bundle.json', 'img/dot.png', 'index.html', 'precious.txt']);

  // A foreign page with the same marker in its text is not our bundle.
  const lookalike = makeTmp();
  writeFileSync(join(lookalike, 'index.html'), '<p>docs mention data-mode="hosted"</p>');
  refused(lookalike);
  assert.match(readFileSync(join(lookalike, 'index.html'), 'utf8'), /docs mention/);

  // The manifest does not lead deletion outside the directory.
  const outside = join(makeTmp(), 'victim.txt');
  writeFileSync(outside, 'keep');
  const crafted = join(makeTmp(), 'b');
  mkdirSync(crafted);
  writeFileSync(join(crafted, '.kc-bundle.json'), JSON.stringify({ files: ['index.html', outside, `../${outside}`] }));
  writeFileSync(join(crafted, 'index.html'), 'x');
  buildViewer({ canvasDir: dir, outPath: crafted, mode: 'hosted' });
  assert.equal(readFileSync(outside, 'utf8'), 'keep');

  const foreign = makeTmp();
  writeFileSync(join(foreign, 'keep.txt'), 'mine');
  for (const target of [foreign, dir, dirname(dir), join(dir, 'dist'), join(dir, '.state')]) refused(target);
  assert.equal(readFileSync(join(foreign, 'keep.txt'), 'utf8'), 'mine');
  assert.ok(existsSync(join(dir, 'canvas.json')));
  assert.ok(existsSync(join(dir, '.state', 'comments.json')));
  buildViewer({ canvasDir: dir, outPath: join(dir, '.state', 'bundle'), mode: 'hosted' });
});

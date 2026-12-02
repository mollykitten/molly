import test from 'node:test';
import assert from 'node:assert/strict';

import { validateArtboard, validateCanvas } from '../src/validate.js';

// --- fixtures ----------------------------------------------------------

const artboard = ({ body = '<div>Hello</div>', script = '' } = {}) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>T</title>
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
${body}
</x-dc>
${script}
</body>
</html>`;

const dcScript = (props, code = 'class Component extends DCLogic { renderVals() { return {}; } }') =>
  props === null
    ? `<script type="text/x-dc" data-dc-script>${code}</script>`
    : `<script type="text/x-dc" data-dc-script data-props='${props}'>${code}</script>`;

const errs = (r) => r.errors.map((e) => e.message);

// --- holes -------------------------------------------------------------

test('holes: {{a+b}} is rejected', () => {
  const r = validateArtboard(artboard({ body: '<div>{{a+b}}</div>' }), 'A.dc.html');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /\{\{a\+b\}\}/);
  assert.equal(r.errors[0].path, 'A.dc.html');
});

test('holes: {{items[0]}} is rejected', () => {
  const r = validateArtboard(artboard({ body: '<div>{{items[0]}}</div>' }), 'A.dc.html');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /items\[0\]/);
});

test('holes: {{fn()}} is rejected', () => {
  const r = validateArtboard(artboard({ body: '<div>{{fn()}}</div>' }), 'A.dc.html');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /fn\(\)/);
});

test('holes: dotted path {{a.b.c}} is ok', () => {
  const r = validateArtboard(artboard({ body: '<div>{{a.b.c}}</div>' }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('holes: no holes at all is ok', () => {
  const r = validateArtboard(artboard(), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('holes: {{ title }}, {{ $index }}, {{ item.label }} and {{ true }} are ok', () => {
  const body = `<h1>{{ title }}</h1><sc-for list="{{ items }}" as="item" hint-placeholder-count="3">
    <div data-i="{{ $index }}">{{ item.label }} {{ true }}</div></sc-for>`;
  const r = validateArtboard(artboard({ body }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('holes: expressions inside the dc script are not hole-scanned', () => {
  // `${{ a: 1 }}`-style braces and JS code in the script body must not be holes
  const code = 'class Component extends DCLogic { renderVals() { const o = `${{ k: 1 }}`; return { o }; } }';
  const r = validateArtboard(artboard({ script: dcScript(null, code) }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('holes: error carries offset + line/column in the object and the message', () => {
  const html = artboard({ body: '<div>{{a+b}}</div>' });
  const r = validateArtboard(html, 'A.dc.html');
  assert.equal(r.errors.length, 1);
  const e = r.errors[0];
  // `${body}` lands on line 10 of the fixture and "{{" starts in column 6.
  assert.equal(e.line, 10);
  assert.equal(e.column, 6);
  assert.equal(e.offset, html.indexOf('{{a+b}}'));
  assert.match(e.message, /line 10, column 6/);
});

test('holes: hole-like JS right after the dc script open tag is not a hole', () => {
  const script = '<script type="text/x-dc" data-dc-script>{{ k: 1 }} let x = `${{ a: 2 }}`;</script>';
  const r = validateArtboard(artboard({ script }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('holes: script body is masked from its very first char (off-by-9)', () => {
  // The mask used to start 9 chars late ('</script>'.length), leaking the
  // beginning of the body to the hole scanner. Only visible when the
  // script sits inside <x-dc>, where the scoped scan otherwise looks.
  const script = '<script type="text/x-dc" data-dc-script>{{a+b}} let x = 1;</script>';
  const html = [
    '<!doctype html>',
    '<html>',
    '<head><script src="./support.js"></script></head>',
    '<body>',
    '<x-dc>',
    script,
    '</x-dc>',
    '</body>',
    '</html>',
  ].join('\n');
  const r = validateArtboard(html, 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('holes: literal {{}} in <helmet><style> CSS is data, not a hole', () => {
  const body = '<helmet><style>.x::after { content: "{{}}" }</style></helmet><div>Hi</div>';
  const r = validateArtboard(artboard({ body }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('holes: literal {{a+b}} in a data-props default is data, not a hole', () => {
  const props = '{"s":{"editor":"select","default":"{{a+b}}"}}';
  const r = validateArtboard(artboard({ script: dcScript(props) }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('holes: data-props on a script inside <x-dc> stays out of the hole scan', () => {
  const script = dcScript('{"s":{"editor":"select","default":"{{a+b}}"}}');
  const r = validateArtboard(artboard({ body: `<div>{{ title }}</div>${script}` }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

// --- data-props --------------------------------------------------------

test('data-props: invalid JSON is an error with path', () => {
  const r = validateArtboard(artboard({ script: dcScript('{bad') }), 'A.dc.html');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /data-props/);
  assert.match(r.errors[0].message, /JSON/);
  assert.equal(r.errors[0].path, 'A.dc.html');
});

test('data-props: a JSON array is an error', () => {
  const r = validateArtboard(artboard({ script: dcScript('[1,2]') }), 'A.dc.html');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /object/);
});

test('data-props: editor outside the allowed set is an error', () => {
  const r = validateArtboard(
    artboard({ script: dcScript('{"x":{"editor":"slider","default":1}}') }),
    'A.dc.html',
  );
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /data-props\.x\.editor/);
});

test('data-props: missing default is an error', () => {
  const r = validateArtboard(artboard({ script: dcScript('{"x":{"editor":"text"}}') }), 'A.dc.html');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /data-props\.x/);
  assert.match(r.errors[0].message, /default/);
});

test('data-props: editor null (callbacks/objects) is ok', () => {
  const r = validateArtboard(
    artboard({ script: dcScript('{"cb":{"editor":null,"default":null}}') }),
    'A.dc.html',
  );
  assert.deepEqual(errs(r), []);
});

test('data-props: $-prefixed metadata keys (e.g. $preview) are not editable props', () => {
  // Ledger ruling (T6 concern 1): $preview stays inside data-props (their
  // contract); the viewer reads it from there. Metadata carries no editor/default.
  const props =
    '{"accent":{"editor":"color","default":"#b45309"},"$preview":{"width":880,"height":560}}';
  const r = validateArtboard(artboard({ script: dcScript(props) }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('data-props: valid props produce no errors', () => {
  const props =
    '{"accent":{"editor":"color","default":"#b45309"},"title":{"editor":"text","default":"Hi"},"n":{"editor":"number","default":2},"b":{"editor":"boolean","default":false},"s":{"editor":"select","default":"a"},"z":{"editor":"size","default":8}}';
  const r = validateArtboard(artboard({ script: dcScript(props) }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('data-props: HTML entities decode before JSON.parse', () => {
  const props = `{"label":{"editor":"text","default":"A &amp; B &#39;q&#39;"}}`;
  const r = validateArtboard(artboard({ script: dcScript(props) }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

// --- forbidden patterns ------------------------------------------------

const forbiddenSnippet = {
  innerHTML: 'el.innerHTML = s',
  appendChild: 'root.appendChild(node)',
  'document.write': 'document.write(s)',
  'new Function': 'new Function("return 1")',
  'eval(': 'eval(x)',
};

for (const [pat, snippet] of Object.entries(forbiddenSnippet)) {
  test(`forbidden: ${pat} in script text is an error`, () => {
    const code = `class Component extends DCLogic { renderVals() { return { v: ${snippet} }; } }`;
    const r = validateArtboard(artboard({ script: dcScript(null, code) }), 'A.dc.html');
    assert.equal(r.errors.length, 1, `expected 1 error for ${pat}`);
    assert.match(r.errors[0].message, new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.equal(r.errors[0].path, 'A.dc.html');
  });
}

test('forbidden: data: URI in src is an error', () => {
  const body = '<img src="data:image/png;base64,AAA">';
  const r = validateArtboard(artboard({ body }), 'A.dc.html');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /data: URI in src/);
});

test('forbidden: data: URI in url() is an error', () => {
  const body = '<style>.x { background: url(data:image/gif;base64,AAA); }</style>';
  const r = validateArtboard(artboard({ body }), 'A.dc.html');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /data: URI in url\(\)/);
});

test('forbidden: script src other than ./support.js and Google Fonts is an error', () => {
  const head = '<script src="./evil.js"></script>';
  const r = validateArtboard(artboard({ body: head }), 'A.dc.html');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /\.\/evil\.js/);
});

test('forbidden: ./support.js and Google Fonts script srcs are ok', () => {
  const body = '<script src="https://fonts.googleapis.com/css2?family=Inter"></script>';
  const r = validateArtboard(artboard({ body }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('forbidden: data-src-style attributes do not trip the src check', () => {
  const body = '<div data-src="data:x"></div>';
  const r = validateArtboard(artboard({ body }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('forbidden: unquoted attribute values are still checked', () => {
  const r = validateArtboard(artboard({ body: '<img src=data:image/png;base64,AAA>' }), 'A.dc.html');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /data: URI in src/);
});

test('forbidden: script src bypass via unquoted value is an error', () => {
  const r = validateArtboard(
    artboard({ body: '<script src=https://evil.test/x.js></script>' }),
    'A.dc.html',
  );
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /evil\.test/);
});

test('forbidden: uppercase SRC on a script is matched case-insensitively', () => {
  const r = validateArtboard(
    artboard({ body: '<script SRC="https://evil.test/x.js"></script>' }),
    'A.dc.html',
  );
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /evil\.test/);
});

test('forbidden: unquoted allowed src (./support.js) is still ok', () => {
  const r = validateArtboard(artboard({ body: '<script src=./support.js></script>' }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

// --- validateCanvas ----------------------------------------------------

const canvas = (over = {}) => ({
  v: 3,
  createdOnFiles: { v: 1, at: '2026-11-27T00:00:00Z' },
  title: 'C',
  launch: { view: 'canvas' },
  boards: {
    'Main.dc.html': { x: 0, y: 0, w: 880, h: 560 },
  },
  order: ['Main.dc.html'],
  pages: [{ id: 'main', name: 'Main' }],
  notes: {},
  designSystems: [],
  ...over,
});

test('canvas: valid canvas has no errors or warnings', () => {
  const r = validateCanvas(canvas(), ['Main.dc.html']);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test('canvas: "v" other than 3 is an error', () => {
  const r = validateCanvas(canvas({ v: 2 }));
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].path, 'v');
});

test('canvas: w/h outside 40–8000 is an error', () => {
  const boards = {
    'A.dc.html': { x: 0, y: 0, w: 10, h: 560 },
    'B.dc.html': { x: 0, y: 0, w: 880, h: 9001 },
  };
  const r = validateCanvas(canvas({ boards, order: ['A.dc.html', 'B.dc.html'] }));
  assert.equal(r.errors.length, 2);
  assert.equal(r.errors[0].path, 'boards/A.dc.html/w');
  assert.equal(r.errors[1].path, 'boards/B.dc.html/h');
});

test('canvas: order not covering all boards is an error', () => {
  const boards = {
    'A.dc.html': { x: 0, y: 0, w: 880, h: 560 },
    'B.dc.html': { x: 0, y: 0, w: 880, h: 560 },
  };
  const r = validateCanvas(canvas({ boards, order: ['A.dc.html'] }));
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /B\.dc\.html/);
  assert.match(r.errors[0].message, /order/);
});

test('canvas: order entry without a board is an error', () => {
  const r = validateCanvas(canvas({ order: ['Main.dc.html', 'Ghost.dc.html'] }));
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].path, 'order/1');
});

test('canvas: page id without a pages entry is an error', () => {
  const boards = { 'Main.dc.html': { x: 0, y: 0, w: 880, h: 560, page: 'nope' } };
  const r = validateCanvas(canvas({ boards }));
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].path, 'boards/Main.dc.html/page');
});

test('canvas: board entry with a declared page id is ok', () => {
  const boards = { 'Main.dc.html': { x: 0, y: 0, w: 880, h: 560, page: 'main' } };
  const r = validateCanvas(canvas({ boards }));
  assert.deepEqual(r.errors, []);
});

test('canvas: boards key without a matching file is an error', () => {
  const boards = {
    'Main.dc.html': { x: 0, y: 0, w: 880, h: 560 },
    'Ghost.dc.html': { x: 0, y: 0, w: 880, h: 560 },
  };
  const r = validateCanvas(
    canvas({ boards, order: ['Main.dc.html', 'Ghost.dc.html'] }),
    ['Main.dc.html'],
  );
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].path, 'boards/Ghost.dc.html');
  assert.match(r.errors[0].message, /Ghost\.dc\.html/);
  assert.deepEqual(r.warnings, []);
});

test('canvas: file check is skipped when no file list is given', () => {
  const r = validateCanvas(canvas());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

// --- required structure ------------------------------------------------

test('structure: a missing support.js line is an error', () => {
  const r = validateArtboard('<!doctype html><x-dc><div></div></x-dc>', 'A.dc.html');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /support\.js/);
  assert.ok(r.errors[0].fix, 'carries a fix recipe');
});

test('structure: a missing <x-dc> is an error, and so is a second one', () => {
  const head = '<script src="./support.js"></script>';
  assert.match(errs(validateArtboard(`${head}<div></div>`, 'A.dc.html')).join(), /<x-dc>/);
  assert.match(errs(validateArtboard(`${head}<x-dc></x-dc><x-dc></x-dc>`, 'A.dc.html')).join(), /one <x-dc>/);
});

test('structure: <x-dc> mentioned only in a comment or a script does not count', () => {
  const head = '<script src="./support.js"></script>';
  const r = validateArtboard(`${head}<!-- <x-dc></x-dc> -->`, 'A.dc.html');
  assert.match(errs(r).join(), /<x-dc>/);
});

// --- network and embedding ---------------------------------------------

for (const tag of ['iframe', 'object', 'embed']) {
  test(`network: <${tag}> is an error`, () => {
    const r = validateArtboard(artboard({ body: `<${tag} src="x.html"></${tag}>` }), 'A.dc.html');
    assert.equal(r.errors.length, 1);
    assert.match(r.errors[0].message, new RegExp(`<${tag}>`));
    assert.equal(r.errors[0].line, 10);
  });
}

const networkSnippet = {
  'fetch()': 'fetch("/x")',
  XMLHttpRequest: 'new XMLHttpRequest()',
  WebSocket: 'new WebSocket("wss://x")',
  EventSource: 'new EventSource("/x")',
  sendBeacon: 'navigator.sendBeacon("/x")',
  'import()': 'import("./x.js")',
};

for (const [name, snippet] of Object.entries(networkSnippet)) {
  test(`network: ${name} in a script is an error`, () => {
    const code = `class Component extends DCLogic { renderVals() { return { v: ${snippet} }; } }`;
    const r = validateArtboard(artboard({ script: dcScript(null, code) }), 'A.dc.html');
    assert.equal(r.errors.length, 1, errs(r).join('; '));
    assert.ok(r.errors[0].message.includes(name), r.errors[0].message);
  });
}

test('network: inline JavaScript event handlers and javascript: links are errors', () => {
  const r = validateArtboard(
    artboard({ body: '<button onclick="location=1">a</button><a href="JavaScript:alert(1)">b</a>' }),
    'A.dc.html',
  );
  assert.equal(r.errors.length, 2, errs(r).join('; '));
});

test('network: a hole event handler is the normal form and passes', () => {
  const r = validateArtboard(artboard({ body: '<button onClick="{{ pick }}">a</button>' }), 'A.dc.html');
  assert.deepEqual(errs(r), []);
});

test('network: <meta http-equiv="refresh"> is an error', () => {
  const r = validateArtboard(artboard({ body: '<meta http-equiv="Refresh" content="0;url=https://x">' }), 'A.dc.html');
  assert.equal(r.errors.length, 1);
});

test('assets: subfolder references are allowed', () => {
  const body = '<img src="img/hero.png"><div style="background-image: url(textures/a/grain.png)"></div>';
  assert.deepEqual(errs(validateArtboard(artboard({ body }), 'A.dc.html')), []);
});

// --- names (view-state.md grammar) -------------------------------------

const oneBoard = (key) => canvas({ boards: { [key]: { x: 0, y: 0, w: 100, h: 100 } }, order: [key] });

test('names: spaces and non-latin letters are fine (they percent-encode)', () => {
  for (const key of ['Coffee & Deck.dc.html', 'Меню.dc.html']) {
    assert.deepEqual(validateCanvas(oneBoard(key)).errors, [], key);
  }
});

test('names: not .dc.html, subfolder, hidden, control characters and over-long names are errors', () => {
  const bad = ['Main.html', 'sub/Main.dc.html', 'a\\b.dc.html', '.hidden.dc.html', 'a\nb.dc.html', '.dc.html', `${'я'.repeat(40)}.dc.html`];
  for (const key of bad) {
    const r = validateCanvas(oneBoard(key));
    assert.equal(r.errors.length, 1, `${JSON.stringify(key)}: ${r.errors.map((e) => e.message).join('; ')}`);
  }
});

test('names: page ids follow ^[A-Za-z0-9_-]{1,40}$', () => {
  const r = validateCanvas(canvas({ pages: [{ id: 'ok_1', name: 'A' }, { id: 'no spaces', name: 'B' }] }));
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].path, 'pages/1');
});

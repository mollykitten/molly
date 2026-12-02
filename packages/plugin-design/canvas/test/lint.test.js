// Design linter (src/lint.js, spec §8.3).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

import { lintArtboard } from '../src/lint.js';
import { validateArtboard } from '../src/validate.js';
import { renderValsKeys } from '../src/js-scan.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const CLEAN = readFileSync(join(HERE, 'fixtures-plugin', 'clean', 'Main.dc.html'), 'utf8');
const BOARD = { x: 0, y: 0, w: 640, h: 480 };

/** A minimal artboard around `body`; headings get an expressive face by default. */
function artboard({
  body = '',
  css = '',
  props = '{}',
  vals = '{}',
  script = null,
} = {}) {
  const code = script ?? `class Component extends DCLogic { renderVals() { return ${vals}; } }`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title><script src="./support.js"></${'script'}></head>
<body><x-dc><helmet><style>body{margin:0}${css}</style></helmet>
${body}
</x-dc><script type="text/x-dc" data-dc-script data-props='${props}'>${code}</${'script'}></body></html>`;
}

const lint = (opts, extra = {}) => lintArtboard(artboard(opts), { path: 'A.dc.html', ...extra });
const warnings = (opts, extra) => lint(opts, extra).warnings.map((w) => w.message);
const matching = (list, re) => list.filter((m) => re.test(m));

test('lint: the clean fixture has no errors and no warnings', () => {
  assert.deepEqual(validateArtboard(CLEAN, 'Main.dc.html').errors, []);
  const r = lintArtboard(CLEAN, { path: 'Main.dc.html', board: BOARD });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test('lint: every finding carries path, message and a fix recipe', () => {
  const r = lint({ body: '<div style="font-size: 9px">x 🚀</div><span>' });
  const all = [...r.errors, ...r.warnings];
  assert.ok(all.length >= 3);
  for (const f of all) {
    assert.equal(f.path, 'A.dc.html');
    assert.ok(f.message && f.fix, JSON.stringify(f));
  }
});

// --- holes without a value ---------------------------------------------------

test('lint regression: {{paper}} without a value in the spring-menu example warns', () => {
  const copy = readFileSync(join(REPO, 'examples', 'e2e-spring-menu', 'Main.dc.html'), 'utf8')
    // the example may be fixed later: keep the regression about the pattern itself
    .replace(/paper: this\.props\.paper[^\n]*\n/g, '')
    .replace(/"paper":\{[^}]*\},?/g, '');
  assert.match(copy, /\{\{paper\}\}/);
  const r = lintArtboard(copy, { path: 'Main.dc.html' });
  const hit = r.warnings.find((w) => w.message.includes('{{paper}}'));
  assert.ok(hit, r.warnings.map((w) => w.message).join('\n'));
  assert.ok(hit.line > 1);
});

test('lint holes: loop variables, $index, keywords and returned keys resolve', () => {
  const w = warnings({
    body: '<sc-for list="{{ rows }}" as="row"><p>{{row.name}} {{$index}} {{ true }} {{ total }}</p></sc-for>',
    vals: '{ rows: [], total: 1 }',
  });
  assert.deepEqual(matching(w, /\{\{/), []);
});

test('lint holes: a loop variable does not leak outside its loop', () => {
  const w = warnings({
    body: '<sc-for list="{{ rows }}" as="row"><p>x</p></sc-for><p>{{ row.name }}</p>',
    vals: '{ rows: [] }',
  });
  assert.equal(matching(w, /\{\{row\}\}/).length, 1);
});

test('lint holes: a data-props key renderVals() does not return warns with the fix', () => {
  const r = lint({
    body: '<p>{{ tone }}</p>',
    props: '{"tone":{"editor":"text","default":"x"}}',
    vals: '{}',
  });
  const hit = r.warnings.find((x) => x.message.includes('{{tone}}'));
  assert.ok(hit);
  assert.match(hit.fix, /this\.props\.tone/);
});

test('lint holes: spread of this.props passes props through; unknown spreads skip the check', () => {
  const props = '{"tone":{"editor":"text","default":"x"}}';
  assert.deepEqual(matching(warnings({ body: '<p>{{ tone }}</p>', props, vals: '{ ...this.props }' }), /\{\{/), []);
  assert.deepEqual(matching(warnings({ body: '<p>{{ any }}</p>', vals: '{ ...this.state }' }), /\{\{/), []);
  assert.equal(matching(warnings({ body: '<p>{{ any }}</p>', props, vals: '{ ...this.props }' }), /\{\{any\}\}/).length, 1);
});

test('renderValsKeys: nested returns, strings with braces, comments and arrows', () => {
  const r = renderValsKeys(`class Component extends DCLogic {
    renderVals() {
      // return { ghost: 1 }
      const s = "return { ghost2: 1 }"; const re = /\\}\\{/; const t = \`\${ { a: 1 }.a }}\`;
      const items = [1].map(function (x) { return { inner: x }; });
      if (s) { return { a: 1, 'b': 2, c, d() { return { nested: 1 }; }, e: { f: 1 } }; }
      return ({ g: items });
    }
  }`);
  assert.equal(r.unknown, false);
  assert.deepEqual([...r.keys].sort(), ['a', 'b', 'c', 'd', 'e', 'g']);
});

test('renderValsKeys: returning a variable or a computed key is unknown', () => {
  assert.equal(renderValsKeys('class C { renderVals() { const v = {}; return v; } }').unknown, true);
  assert.equal(renderValsKeys('class C { renderVals() { return { [k]: 1 }; } }').unknown, true);
  assert.equal(renderValsKeys('class C { }').found, false);
  const arrow = renderValsKeys('class C { renderVals = () => ({ a: 1 }); }');
  assert.deepEqual([...arrow.keys], ['a']);
});

// --- contrast ----------------------------------------------------------------

const contrast = (opts) => matching(warnings(opts), /contrast/);

test('lint contrast: low inline pair warns with the ratio', () => {
  const w = contrast({ body: '<div style="background: #ffffff; color: #999999; font-size: 14px">hi</div>' });
  assert.equal(w.length, 1);
  assert.match(w[0], /2\.8\d?:1/);
});

test('lint contrast: helmet class rules and inherited background are used', () => {
  const css = '.card{background:#222}.dim{color:#555}';
  assert.equal(contrast({ css, body: '<div class="card"><span class="dim">hi</span></div>' }).length, 1);
});

test('lint contrast: data-props values resolve holes', () => {
  const props = '{"bg":{"editor":"color","default":"#ffffff"},"fg":{"editor":"color","default":"#ffe000"}}';
  const vals = '{ bg: this.props.bg, fg: this.props.fg }';
  assert.equal(contrast({ props, vals, body: '<div style="background: {{bg}}; color: {{fg}}">hi</div>' }).length, 1);
});

test('lint contrast: translucent text blends over the background', () => {
  assert.equal(
    contrast({ body: '<div style="background:#000; color: rgba(255,255,255,.3)">hi</div>' }).length,
    1,
  );
  assert.equal(
    contrast({ body: '<div style="background:#000; color: rgba(255,255,255,.8)">hi</div>' }).length,
    0,
  );
});

test('lint contrast: large text needs only 3:1', () => {
  const body = '<div style="background:#fff; color:#888; font-size: 32px">hi</div>';
  assert.equal(contrast({ body }).length, 0);
});

test('lint contrast: unknown colors stay silent (hole, gradient, image, var())', () => {
  for (const style of [
    'background: {{x}}; color: #fff',
    'background: linear-gradient(red, blue); color: #fff',
    'background: url(a.png); color: #fff',
    'background: var(--bg); color: #fff',
    'color: var(--fg); background: #fff',
  ]) {
    assert.deepEqual(contrast({ body: `<div style="${style}">hi</div>`, vals: '{ x: 1 }' }), [], style);
  }
});

test('lint contrast: complex selectors that set colors silence default-background guesses', () => {
  const css = '.card .title{background:#000}';
  assert.deepEqual(contrast({ css, body: '<div class="card"><p class="title" style="color:#fff">hi</p></div>' }), []);
});

// --- typography --------------------------------------------------------------

test('lint type: font-size below 12px warns (inline, rule and shorthand)', () => {
  const w = warnings({ css: '.s{font-size:11px}', body: '<p style="font-size: 10px">a</p><p style="font: 600 9px/1.2 Karla">b</p>' });
  assert.equal(matching(w, /below 12px/).length, 3);
  assert.deepEqual(matching(warnings({ body: '<p style="font-size:12px">a</p>' }), /below 12px/), []);
});

test('lint type: more than 3 font families warns', () => {
  const body = ['Karla', 'Fraunces', 'Syne', 'Lora'].map((f) => `<p style="font-family: '${f}', serif">x</p>`).join('');
  assert.equal(matching(warnings({ body }), /font families/).length, 1);
});

test('lint type: headings on a system or Inter stack warn; an expressive heading face passes', () => {
  const plain = '<div style="font-family: Inter, system-ui, sans-serif"><h1>Title</h1></div>';
  assert.equal(matching(warnings({ body: plain }), /heading/i).length, 1);
  assert.equal(matching(warnings({ body: '<h1>Bare</h1>' }), /heading/i).length, 1);
  const expressive = `<div style="font-family: Inter, sans-serif"><h1 style="font-family: 'Space Grotesk', sans-serif">T</h1></div>`;
  assert.deepEqual(matching(warnings({ body: expressive }), /heading/i), []);
  assert.deepEqual(matching(warnings({ body: '<p>no headings at all</p>' }), /heading/i), []);
});

// --- slop tropes -------------------------------------------------------------

test('lint tropes: emoji in text, data and defaults; typographic marks are fine', () => {
  assert.equal(matching(warnings({ body: '<p>Launch 🚀</p>' }), /emoji/i).length, 1);
  assert.equal(matching(warnings({ body: '<p>{{t}}</p>', vals: "{ t: 'Done ✅' }" }), /emoji/i).length, 1);
  assert.deepEqual(matching(warnings({ body: '<p>© 2026 ™ → ✓ ★</p>' }), /emoji/i), []);
});

test('lint tropes: linear-gradient on a large background warns, small accents and patterns do not', () => {
  const big = '<div style="width: 640px; height: 480px; background: linear-gradient(#fff, #eee)"></div>';
  assert.equal(matching(warnings({ body: big }), /gradient/).length, 1);
  assert.equal(matching(warnings({ css: 'body{background:linear-gradient(#fff,#000)}' }), /gradient/).length, 1);
  const small = '<div><div><div><div style="width: 80px; height: 4px; background: linear-gradient(#fff, #000)"></div></div></div></div>';
  assert.deepEqual(matching(warnings({ body: small }), /gradient/), []);
  const pattern = '<div style="background: repeating-linear-gradient(#fff 0 1px, #eee 1px 2px)"></div>';
  assert.deepEqual(matching(warnings({ body: pattern }), /gradient/), []);
});

test('lint tropes: a card with a left accent border warns; a plain divider does not', () => {
  const card = '<div style="border-left: 4px solid #e55; padding: 16px; background: #fafafa">x</div>';
  assert.equal(matching(warnings({ body: card }), /left.*border/i).length, 1);
  const divider = '<div style="border-left: 1px solid #ddd; padding: 16px">x</div>';
  assert.deepEqual(matching(warnings({ body: divider }), /left.*border/i), []);
  const boxed = '<div style="border: 2px solid #333; border-left: 4px solid #333; padding: 8px">x</div>';
  assert.deepEqual(matching(warnings({ body: boxed }), /left.*border/i), []);
});

// --- behaviour and structure -------------------------------------------------

test('lint markup: unclosed and mismatched tags warn with lines', () => {
  const r = lint({ body: '<div>\n<span>a</div>' });
  assert.deepEqual(r.errors, []);
  const hit = r.warnings.filter((w) => /<span>/.test(w.message));
  assert.equal(hit.length, 1);
  assert.ok(hit[0].line > 1);
});

test('lint markup: unquoted attributes warn', () => {
  assert.equal(matching(warnings({ body: '<div id=main></div>' }), /quote/).length, 1);
});

test('lint keyboard: a global keydown without a focus check warns', () => {
  const bad = "class Component extends DCLogic { componentDidMount() { window.addEventListener('keydown', (e) => this.go(e.key)); } renderVals() { return {}; } }";
  assert.equal(matching(warnings({ script: bad }), /keydown/).length, 1);
  const ok = "class Component extends DCLogic { componentDidMount() { window.addEventListener('keydown', (e) => { if (e.target.closest('input')) return; }); } renderVals() { return {}; } }";
  assert.deepEqual(matching(warnings({ script: ok }), /keydown/), []);
});

test('lint structure: a missing data-dc-script block warns', () => {
  const src = '<script src="./support.js"></script><x-dc><p>a</p></x-dc>';
  const r = lintArtboard(src, { path: 'A.dc.html' });
  assert.equal(r.warnings.filter((w) => /data-dc-script/.test(w.message)).length, 1);
});

test('lint assets: external resources warn, local references are listed', () => {
  const r = lint({
    css: '.a{background:url("img/grain.png")}',
    body: '<img src="https://example.com/a.png" alt=""><img src="img/b.png" alt="">',
  });
  assert.equal(r.warnings.filter((w) => /external/i.test(w.message)).length, 1);
  assert.deepEqual(r.assets.map((a) => a.ref).sort(), ['img/b.png', 'img/grain.png']);
});

test('lint board: $preview that differs from the boards entry warns', () => {
  const props = '{"$preview":{"width":640,"height":500}}';
  assert.equal(matching(warnings({ props }, { board: BOARD }), /\$preview/).length, 1);
  const same = '{"$preview":{"width":640,"height":480}}';
  assert.deepEqual(matching(warnings({ props: same }, { board: BOARD }), /\$preview/), []);
});

// --- sc-if used as if it had an else -------------------------------------------

const twins = (body) => lint({ body, vals: '{ done: true, empty: false }' }).warnings.filter((w) => /same value/.test(w.message));

test('lint sc-if: two neighbours with the same value warn, with the else recipe', () => {
  const found = twins('<div>\n<sc-if value="{{ done }}" hint-placeholder-val="{{ true }}"><i>a</i></sc-if>\n  <!-- else -->\n<sc-if value="{{done}}" hint-placeholder-val="{{ false }}"><i>b</i></sc-if>\n</div>');
  assert.equal(found.length, 1);
  assert.match(found[0].message, /\{\{done\}\}/);
  assert.match(found[0].fix, /showEmpty/);
  assert.match(found[0].fix, /ternary/);
  const lines = artboard({ body: '' }).split('\n');
  assert.ok(found[0].line > lines.findIndex((l) => l.startsWith('<body>')) + 1);
});

test('lint sc-if: directly in <x-dc> too', () => {
  assert.equal(twins('<sc-if value="{{ done }}">a</sc-if>\n<sc-if value="{{ done }}">b</sc-if>').length, 1);
});

test('lint sc-if: inside a loop too', () => {
  assert.equal(twins('<sc-for list="{{ rows }}" as="r"><sc-if value="{{ r.ok }}"><b>1</b></sc-if><sc-if value="{{ r.ok }}"><b>2</b></sc-if></sc-for>').length, 1);
});

test('lint sc-if: different values, separated or nested branches are fine', () => {
  for (const body of [
    '<sc-if value="{{ done }}">a</sc-if><sc-if value="{{ empty }}">b</sc-if>',
    '<sc-if value="{{ done }}">a</sc-if><hr><sc-if value="{{ done }}">b</sc-if>',
    '<sc-if value="{{ done }}">a</sc-if> and <sc-if value="{{ done }}">b</sc-if>',
    '<sc-if value="{{ done }}"><sc-if value="{{ done }}">a</sc-if></sc-if>',
    '<div><sc-if value="{{ done }}">a</sc-if></div><div><sc-if value="{{ done }}">b</sc-if></div>',
  ]) assert.deepEqual(twins(body), [], body);
});

// --- a bar pinned over the bottom of a screen -----------------------------------

const SCREEN = { path: 'A.dc.html', board: { x: 0, y: 0, w: 390, h: 844 } };
const NAV = '<nav style="position:absolute;left:0;right:0;bottom:0;height:84px;display:flex"><a href="A.dc.html">One</a><a href="B.dc.html">Two</a></nav>';
const screen = (content, nav = NAV, root = '') => `<div style="position:relative;width:390px;height:844px;overflow:hidden;${root}">\n${content}\n${nav}\n</div>`;
const covered = (body, css = '') => lint({ body, css }, SCREEN).warnings.filter((w) => /bottom bar/.test(w.message));

test('lint bar: a bar pinned over a scrolling list with no room kept under it warns', () => {
  const found = covered(screen('<main style="height:100%;overflow:auto;padding:56px 20px 8px"><p>row</p></main>'));
  assert.equal(found.length, 1);
  assert.match(found[0].message, /84px/);
  assert.match(found[0].fix, /padding-bottom/);
  assert.match(found[0].fix, /overflow:auto/);
});

test('lint bar: stylesheet rules, a tab row without <nav>, a floating dock and sc-if wrappers count', () => {
  const css = '.tabs{position:fixed;left:16px;right:16px;bottom:16px;height:64px;display:flex}';
  const row = '<div class="tabs"><button>a</button><button>b</button><button>c</button></div>';
  assert.equal(covered(screen('<main style="overflow-y:auto;padding-bottom:64px"><p>row</p></main>', row), css).length, 1, 'the offset from the edge counts');
  assert.deepEqual(covered(screen('<main style="overflow-y:auto;padding-bottom:80px"><p>row</p></main>', row), css), []);
  const loop = '<div style="position:absolute;bottom:0;width:100%;display:flex"><sc-for list="{{ tabs }}" as="t"><div><svg></svg>{{ t }}</div></sc-for></div>';
  assert.equal(covered(screen('<main style="overflow:auto"><p>row</p></main>', loop)).length, 1);
  assert.equal(covered(screen('<main style="overflow:hidden auto"><p>row</p></main>', `<sc-if value="{{ show }}">${NAV}</sc-if>`)).length, 1);
});

test('lint bar: every honest way of keeping room is accepted', () => {
  for (const [content, root] of [
    ['<main style="height:100%;overflow:auto;padding:56px 20px 96px"><p>row</p></main>', ''],
    ['<main style="padding-bottom:84px;overflow:auto"><p>row</p></main>', ''],
    ['<main style="overflow:auto;padding: 56px 20px; padding-bottom: 100px"><p>row</p></main>', ''],
    ['<main style="overflow:auto"><div style="padding-bottom:90px"><p>row</p></div></main>', ''],
    ['<main style="overflow:auto;margin-bottom:84px"><p>row</p></main>', ''],
    ['<main style="overflow:auto;height:calc(100% - 84px)"><p>row</p></main>', ''],
    ['<main style="position:absolute;top:0;left:0;right:0;bottom:84px;overflow:auto"><p>row</p></main><header>h</header>', ''],
    ['<main style="overflow:auto"><p>row</p><div style="height:96px"></div></main>', ''],
    ['<main style="overflow:auto"><p>row</p></main>', 'padding-bottom:84px'],
    ['<main style="overflow:auto;padding-bottom:{{ gap }}"><p>row</p></main>', ''],
    ['<main style="overflow:auto;padding:var(--pad)"><p>row</p></main>', ''],
    // nothing scrolls down: whether the content reaches the bar only the viewer sees
    ['<main style="height:100%;padding:56px 20px 8px"><p>row</p></main>', ''],
    ['<main><div style="display:flex;overflow:auto"><i>a</i></div></main>', ''],
    ['<main><div style="overflow-x:auto"><i>a</i></div></main>', ''],
  ]) assert.deepEqual(covered(screen(content, NAV, root)), [], content + root);
});

test('lint bar: a stretched absolute layer under the bar is content, one painted over it is not', () => {
  const layer = '<main style="position:absolute;inset:0;overflow:auto"><p>row</p></main>';
  assert.equal(covered(screen(layer)).length, 1);
  assert.equal(covered(screen('<main style="position:absolute;top:0;bottom:0;overflow:auto"><p>row</p></main>')).length, 1);
  assert.deepEqual(covered(screen('', `${NAV}${layer}`)), [], 'comes after the bar: painted over it');
  assert.deepEqual(covered(screen('<main style="position:absolute;inset:0;z-index:9;overflow:auto"><p>row</p></main>')), []);
});

test('lint bar: only the end of a list keeps room, and a picture is not a spacer', () => {
  for (const content of [
    '<main style="overflow:auto"><img style="height:220px" src="a.png" alt=""><p>row</p></main>',
    '<main style="overflow:auto"><div style="height:200px"></div><p>row</p></main>',
    '<main style="overflow:auto"><p style="margin-bottom:96px">a</p><p>row</p></main>',
    '<main style="overflow:auto"><p>row</p><input style="height:96px"></main>',
  ]) assert.equal(covered(screen(content)).length, 1, content);
  for (const content of [
    '<main style="overflow:auto"><p>row</p><div style="height:96px">  \n </div></main>',
    '<main style="overflow:auto"><p>row</p></main><div style="height:96px"></div>',
    '<main style="overflow:auto"><div><p>row</p><div><div style="height:96px"></div></div></div></main>',
    '<main style="overflow:auto"><p>a</p><p style="margin-bottom:96px">row</p></main>',
  ]) assert.deepEqual(covered(screen(content)), [], content);
});

test('lint bar: a box that cannot reach the bar, scrolls sideways or is hidden is no list', () => {
  for (const content of [
    '<pre style="height:120px;overflow:auto">x</pre>',
    '<div style="max-height:500px;overflow:auto"><p>x</p></div>',
    '<div style="height:600px;overflow:auto"><p>x</p></div>',
    '<pre style="overflow:auto">x</pre>',
    '<textarea style="overflow:auto">x</textarea>',
    '<div style="overflow:auto;white-space:nowrap"><i>a</i></div>',
    '<div style="display:inline-flex;overflow:auto"><i>a</i></div>',
    '<div style="display:grid;grid-auto-flow:column;overflow:auto"><i>a</i></div>',
    '<div style="display:none;overflow:auto"><i>a</i></div>',
  ]) assert.deepEqual(covered(screen(`<main>${content}</main>`)), [], content);
  assert.equal(covered(screen('<main style="height:844px;overflow:auto"><p>row</p></main>')).length, 1, 'a full-screen list');
});

test('lint bar: what is not a bar over content stays silent', () => {
  const main = '<main style="overflow:auto"><p>row</p></main>';
  for (const [content, nav] of [
    // in the normal flow of a flex column
    [main, '<nav style="height:84px;display:flex"><a href="A.dc.html">a</a></nav>'],
    // a side rail
    [main, '<nav style="position:absolute;left:0;top:0;bottom:0;width:72px"><a href="A.dc.html">a</a></nav>'],
    // a sheet
    [main, '<nav style="position:absolute;left:0;right:0;bottom:0;height:360px"><a href="A.dc.html">a</a></nav>'],
    // a poster's caption line
    [main, '<div style="position:absolute;left:0;right:0;bottom:0;display:flex"><span>12 May</span><span>Hall</span><span>Free</span></div>'],
    // pinned far from the edge
    [main, '<nav style="position:absolute;left:0;right:0;bottom:300px"><a href="A.dc.html">a</a></nav>'],
    // nothing flows above it
    ['', NAV],
    ['<div style="position:absolute;inset:0"></div>', NAV],
  ]) assert.deepEqual(covered(screen(content, nav)), [], nav);
});

test('lint bar: the shipped examples are clean', () => {
  for (const dir of ['skill/examples/mobile-app', 'skill/examples/landing', 'skill/examples/poster', 'fixtures/spring-menu']) {
    const index = JSON.parse(readFileSync(join(REPO, dir.startsWith('skill/') ? '../' + dir : dir, 'canvas.json'), 'utf8'));
    for (const [name, entry] of Object.entries(index.boards)) {
      const found = lintArtboard(readFileSync(join(REPO, dir.startsWith('skill/') ? '../' + dir : dir, name), 'utf8'), { path: name, board: entry })
        .warnings.filter((w) => /bottom bar|same value/.test(w.message));
      assert.deepEqual(found, [], `${dir}/${name}`);
    }
  }
});

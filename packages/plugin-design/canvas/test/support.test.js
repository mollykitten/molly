import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const SOURCE = readFileSync(new URL('../src/support.js', import.meta.url), 'utf8');

/**
 * Builds a jsdom with an artboard, runs support.js in the window's realm
 * (like a classic <script src="./support.js"> in a browser) and
 * returns ArtRuntime from that realm.
 */
function boot(bodyHtml) {
  const dom = new JSDOM(
    '<!doctype html><html><head><title>t</title></head><body>' + bodyHtml + '</body></html>',
    { runScripts: 'outside-only' }
  );
  dom.window.eval(SOURCE);
  const ArtRuntime = dom.window.ArtRuntime;
  assert.ok(ArtRuntime, 'support.js must expose the global window.ArtRuntime');
  return { dom, window: dom.window, document: dom.window.document, ArtRuntime };
}

function dc(markup, scriptSrc, propsJson) {
  return (
    '<x-dc>' + markup + '</x-dc>' +
    '<script type="text/x-dc" data-dc-script' +
    (propsJson ? ' data-props=\'' + propsJson + '\'' : '') +
    '>' + scriptSrc + '</script>'
  );
}

const SIMPLE_SCRIPT =
  'class Component extends DCLogic {' +
  '  renderVals() {' +
  '    window.__renderCalls = (window.__renderCalls || 0) + 1;' +
  '    return {' +
  '      accent: this.props.accent ?? "#b45309",' +
  '      title: this.props.title ?? "Hello"' +
  '    };' +
  '  }' +
  '}';

test('mount: static render: {{hole}} in text and in the style attribute is replaced from renderVals()', () => {
  const { document, ArtRuntime, window } = boot(
    dc(
      '<div id="card" style="color: {{accent}}"><span id="t">{{accent}}</span><span id="ttl">{{title}}</span><span id="miss">{{missing.path}}</span></div>',
      SIMPLE_SCRIPT,
      '{"accent":{"editor":"color","default":"#b45309"},"title":{"editor":"text","default":"Hello"}}'
    )
  );

  const handle = ArtRuntime.mount({ root: document.body, props: { accent: '#ff0000' } });
  assert.equal(typeof handle.setProps, 'function', 'mount mount returns setProps');
  assert.equal(typeof handle.destroy, 'function', 'mount mount returns destroy');

  const card = document.getElementById('card');
  assert.equal(card.getAttribute('style'), 'color: #ff0000', 'hole in style is replaced');
  assert.equal(document.getElementById('t').textContent, '#ff0000', 'hole in text is replaced');
  assert.equal(document.getElementById('ttl').textContent, 'Hello', 'renderVals fallback ?? default');
  assert.equal(window.__renderCalls, 1, 'renderVals called once on mount');
  // An unresolved dotted path renders empty (not as an error)
  assert.equal(document.getElementById('miss').textContent, '', 'unresolved path → empty string');
});

test('setProps: targeted re-render (saved handle)', () => {
  const { document, ArtRuntime, window } = boot(
    dc(
      '<div id="wrap"><span id="a">{{accent}}</span><span id="ttl">{{title}}</span></div>',
      SIMPLE_SCRIPT
    )
  );

  const handle = ArtRuntime.mount({ root: document.body, props: { accent: '#ff0000', title: 'Hi' } });
  assert.equal(window.__renderCalls, 1, 'renderVals: 1 call on mount');

  const accentNode = document.getElementById('a').firstChild;
  const titleNode = document.getElementById('ttl').firstChild;

  handle.setProps({ accent: 'green' });

  assert.equal(window.__renderCalls, 2, 'renderVals called exactly once on setProps');
  assert.equal(document.getElementById('a').textContent, 'green', 'the node with accent was redrawn');
  assert.equal(document.getElementById('ttl').textContent, 'Hi', 'title did not change');
  assert.equal(document.getElementById('ttl').firstChild, titleNode, 'the title node is the same object (not recreated)');
  assert.equal(document.getElementById('a').firstChild, accentNode, 'the accent node is the same object, updated in place');
});

test('sc-for: expands into N copies with {{item.label}} and {{ $index }}, re-expands on setProps', () => {
  const { document, ArtRuntime } = boot(
    dc(
      '<div id="list-wrap"><sc-for list="{{items}}" as="item">' +
      '<div class="row"><span class="idx">{{$index}}</span><span class="lbl">{{item.label}}</span></div>' +
      '</sc-for></div>',
      'class Component extends DCLogic { renderVals() { return { items: this.props.items ?? [] }; } }'
    )
  );

  ArtRuntime.mount({
    root: document.body,
    props: { items: [{ label: 'One' }, { label: 'Two' }, { label: 'Three' }] },
  });

  const wrap = document.getElementById('list-wrap');
  let rows = wrap.querySelectorAll('.row');
  assert.equal(rows.length, 3, 'three copies of the template');
  assert.deepEqual(
    [...rows].map((r) => r.querySelector('.lbl').textContent),
    ['One', 'Two', 'Three']
  );
  assert.deepEqual(
    [...rows].map((r) => r.querySelector('.idx').textContent),
    ['0', '1', '2'],
    '$index in the loop scope'
  );
});

test('sc-for: re-expansion on setProps({items}): old copies removed, new ones rendered', () => {
  const { document, ArtRuntime } = boot(
    dc(
      '<div id="list-wrap"><sc-for list="{{items}}" as="item">' +
      '<div class="row">{{item.label}}</div>' +
      '</sc-for></div>',
      'class Component extends DCLogic { renderVals() { return { items: this.props.items ?? [] }; } }'
    )
  );

  const handle = ArtRuntime.mount({
    root: document.body,
    props: { items: [{ label: 'One' }, { label: 'Two' }] },
  });
  const wrap = document.getElementById('list-wrap');
  assert.equal(wrap.querySelectorAll('.row').length, 2);

  handle.setProps({ items: [{ label: 'Four' }, { label: 'Five' }, { label: 'Six' }] });

  const rows = wrap.querySelectorAll('.row');
  assert.equal(rows.length, 3, 'new number of copies');
  assert.deepEqual([...rows].map((r) => r.textContent), ['Four', 'Five', 'Six']);
});

test('sc-if: the branch is shown/hidden by flag', () => {
  const { document, ArtRuntime } = boot(
    dc(
      '<div><sc-if value="{{flag}}"><p id="branch">visible</p></sc-if></div>',
      'class Component extends DCLogic { renderVals() { return { flag: this.props.flag ?? false }; } }'
    )
  );

  const handle = ArtRuntime.mount({ root: document.body, props: { flag: true } });
  assert.ok(document.getElementById('branch'), 'flag=true → branch in the DOM');

  handle.setProps({ flag: false });
  assert.equal(document.getElementById('branch'), null, 'flag=false → branch removed from the DOM');

  handle.setProps({ flag: true });
  assert.ok(document.getElementById('branch'), 'back to flag=true → branch restored');

  handle.setProps({ flag: false });
  assert.equal(document.getElementById('branch'), null, 'hiding again works');
});

test('hole-expression {{a+b}} → ArtRuntimeError {path, message} + .x-dc-error banner, render rejected', () => {
  const { document, ArtRuntime } = boot(
    dc(
      '<span>{{a+b}}</span>',
      'class Component extends DCLogic { renderVals() { return { x: 1 }; } }'
    )
  );
  const ArtRuntimeError = ArtRuntime.ArtRuntimeError;
  assert.ok(typeof ArtRuntimeError === 'function', 'ArtRuntimeError is exported');

  assert.throws(
    () => ArtRuntime.mount({ root: document.body, props: {} }),
    (err) => {
      assert.ok(err instanceof ArtRuntimeError, 'instance of ArtRuntimeError');
      assert.equal(err.path, 'a+b', 'path = the hole source');
      assert.match(err.message, /a\+b/);
      return true;
    },
    'mount throws ArtRuntimeError on an expression in a hole'
  );

  const banner = document.body.querySelector('.x-dc-error');
  assert.ok(banner, 'banner with class x-dc-error is shown in root');
  assert.match(banner.textContent, /a\+b/);
  // Render rejected: the original markup is untouched
  const xdc = document.body.querySelector('x-dc');
  assert.equal(xdc.querySelector('span').textContent, '{{a+b}}', 'the storage markup was not replaced');
});

test('bans: a foreign <script> in markup is not executed and is removed; only data-dc-script is executed; HTML in a hole value is escaped', () => {
  const { document, ArtRuntime, window } = boot(
    dc(
      '<div id="safe">{{title}}</div><script>window.__strayExecuted = true;</script>',
      'class Component extends DCLogic { renderVals() { return { title: this.props.title ?? "clean" }; } }'
    )
  );

  ArtRuntime.mount({ root: document.body, props: { title: '<b>hi</b>&<script>' } });

  assert.equal(window.__strayExecuted, undefined, 'foreign JS was not executed');
  assert.equal(document.body.querySelector('x-dc').querySelectorAll('script').length, 0, '<script> removed from the live tree');
  assert.equal(document.getElementById('safe').textContent, '<b>hi</b>&<script>', 'hole-value landed as TEXT (escaped)');
  assert.equal(document.getElementById('safe').querySelector('b'), null, 'HTML from the value did not become markup');
  assert.equal(document.getElementById('safe').querySelectorAll('script').length, 0, 'script from the value did not become an element');
});

test('bans: network and script-built DOM in data-dc-script are rejected', () => {
  const banned = [
    'class Component extends DCLogic { renderVals() { fetch("https://x").then(() => {}); return {}; } }',
    'class Component extends DCLogic { renderVals() { document.body.innerHTML = "<i>x</i>"; return {}; } }',
    'class Component extends DCLogic { renderVals() { return eval("1+1"); } }',
  ];
  for (const src of banned) {
    const { document, ArtRuntime } = boot(dc('<b>{{x}}</b>', src));
    assert.throws(
      () => ArtRuntime.mount({ root: document.body, props: {} }),
      (err) => err instanceof ArtRuntime.ArtRuntimeError && err.message.length > 0,
      'forbidden source rejected: ' + src.slice(40, 80)
    );
    assert.ok(document.body.querySelector('.x-dc-error'), 'banner for the forbidden source');
  }
});

test('destroy: restores the storage markup; setProps after destroy throws; destroy is idempotent', () => {
  const { document, ArtRuntime } = boot(dc('<span>{{title}}</span>', SIMPLE_SCRIPT));

  const handle = ArtRuntime.mount({ root: document.body, props: {} });
  assert.equal(document.querySelector('x-dc span').textContent, 'Hello');

  handle.destroy();
  const xdc = document.querySelector('x-dc');
  assert.equal(xdc.querySelector('span').textContent, '{{title}}', 'the original markup is restored');

  assert.throws(() => handle.setProps({ title: 'x' }), ArtRuntime.ArtRuntimeError, 'setProps after destroy → ArtRuntimeError');
  handle.destroy(); // idempotent: does not throw
});

test('mount validates arguments: no root / no <x-dc> → ArtRuntimeError', () => {
  const { document, ArtRuntime } = boot('<div></div>');
  assert.throws(() => ArtRuntime.mount({}), ArtRuntime.ArtRuntimeError);
  assert.throws(() => ArtRuntime.mount({ root: document.body }), ArtRuntime.ArtRuntimeError, 'no <x-dc>');
  assert.ok(document.body.querySelector('.x-dc-error'), 'banner on the mount error');
});

test('renderVals error on setProps → ArtRuntimeError + banner', () => {
  const { document, ArtRuntime } = boot(
    dc(
      '<span>{{x}}</span>',
      'class Component extends DCLogic { renderVals() { if (this.props.boom) throw new Error("boom"); return { x: this.props.x ?? 1 }; } }'
    )
  );

  const handle = ArtRuntime.mount({ root: document.body, props: {} });
  assert.equal(document.querySelector('span').textContent, '1');

  assert.throws(
    () => handle.setProps({ boom: true }),
    (err) => err instanceof ArtRuntime.ArtRuntimeError && err.path === 'renderVals'
  );
  assert.ok(document.body.querySelector('.x-dc-error'), 'banner after the setProps error');
});

test('filename reaches errors inside the runtime: renderVals on setProps, setProps guard', () => {
  const { document, ArtRuntime } = boot(
    dc(
      '<span>{{x}}</span>',
      'class Component extends DCLogic { renderVals() { if (this.props.boom) throw new Error("boom"); return { x: this.props.x ?? 1 }; } }'
    )
  );
  const ArtRuntimeError = ArtRuntime.ArtRuntimeError;

  const handle = ArtRuntime.mount({ root: document.body, props: {}, filename: 'board.dc.html' });

  // renderVals() failed inside setProps → the caught error and the banner carry filename
  assert.throws(
    () => handle.setProps({ boom: true }),
    (err) => {
      assert.ok(err instanceof ArtRuntimeError, 'instance of ArtRuntimeError');
      assert.equal(err.path, 'renderVals');
      assert.equal(err.filename, 'board.dc.html', 'filename from the mount option on the error');
      return true;
    },
    'renderVals error on setProps carries filename'
  );
  const banner = document.body.querySelector('.x-dc-error');
  assert.ok(banner, 'banner after the setProps error');
  assert.match(
    banner.textContent,
    /ArtRuntime \[renderVals\] board\.dc\.html(?::\d+:\d+)?: renderVals\(\) failed: boom/,
    'banner includes filename'
  );

  // guard setProps (after destroy) also with filename
  handle.destroy();
  assert.throws(
    () => handle.setProps({ x: 2 }),
    (err) => {
      assert.ok(err instanceof ArtRuntimeError);
      assert.equal(err.filename, 'board.dc.html', 'filename on the setProps guard error');
      return true;
    },
    'setProps after destroy carries filename'
  );
});

test('sc-if → sc-for: hiding the branch removes the expanded rows from the DOM, showing restores them', () => {
  const { document, ArtRuntime } = boot(
    dc(
      '<div id="w"><sc-if value="{{flag}}"><sc-for list="{{items}}" as="item">' +
      '<div class="row">{{item.label}}</div>' +
      '</sc-for></sc-if></div>',
      'class Component extends DCLogic { renderVals() { return { flag: this.props.flag ?? false, items: this.props.items ?? [] }; } }'
    )
  );

  const handle = ArtRuntime.mount({
    root: document.body,
    props: { flag: true, items: [{ label: 'One' }, { label: 'Two' }] },
  });
  const wrap = document.getElementById('w');
  assert.equal(wrap.querySelectorAll('.row').length, 2, 'flag=true → two rows');

  handle.setProps({ flag: false });
  assert.equal(wrap.querySelectorAll('.row').length, 0, 'flag=false → 0 rows in the DOM');

  handle.setProps({ flag: true });
  const rows = wrap.querySelectorAll('.row');
  assert.equal(rows.length, 2, 'back to flag=true → rows restored');
  assert.deepEqual([...rows].map((r) => r.textContent), ['One', 'Two']);

  handle.setProps({ flag: false });
  assert.equal(wrap.querySelectorAll('.row').length, 0, 'hiding again works');
});

test('sc-if → sc-if: outer hiding removes the nested branch, the inner flag lives its own life', () => {
  const { document, ArtRuntime } = boot(
    dc(
      '<div id="w"><sc-if value="{{outer}}"><sc-if value="{{inner}}"><p id="deep">x</p></sc-if></sc-if></div>',
      'class Component extends DCLogic { renderVals() { return { outer: this.props.outer ?? false, inner: this.props.inner ?? false }; } }'
    )
  );

  const handle = ArtRuntime.mount({ root: document.body, props: { outer: true, inner: true } });
  assert.ok(document.getElementById('deep'), 'both flags true → nested branch in the DOM');

  handle.setProps({ outer: false });
  assert.equal(document.getElementById('deep'), null, 'outer=false → nested branch removed');

  handle.setProps({ outer: true });
  assert.ok(document.getElementById('deep'), 'outer=true → nested branch restored');

  handle.setProps({ inner: false });
  assert.equal(document.getElementById('deep'), null, 'inner=false with outer=true → removed');

  handle.setProps({ inner: true });
  assert.ok(document.getElementById('deep'), 'inner=true → restored');

  handle.setProps({ outer: false });
  assert.equal(document.getElementById('deep'), null, 'repeated outer hiding works');

  handle.setProps({ outer: true });
  assert.ok(document.getElementById('deep'), 'and the return after the cycle');
});

test('sc-for: holes of the template are validated on mount even with an empty list', () => {
  const { document, ArtRuntime } = boot(
    dc(
      '<div><sc-for list="{{items}}" as="item"><span>{{a+b}}</span></sc-for></div>',
      'class Component extends DCLogic { renderVals() { return { items: this.props.items ?? [] }; } }'
    )
  );
  const ArtRuntimeError = ArtRuntime.ArtRuntimeError;

  assert.throws(
    () => ArtRuntime.mount({ root: document.body, props: { items: [] } }),
    (err) => {
      assert.ok(err instanceof ArtRuntimeError, 'instance of ArtRuntimeError');
      assert.equal(err.path, 'a+b', 'path = the hole source from the template');
      return true;
    },
    'mount rejects an expression in the sc-for template with an empty list'
  );
  assert.ok(document.body.querySelector('.x-dc-error'), 'banner shown');
  assert.equal(
    document.querySelector('x-dc span').textContent,
    '{{a+b}}',
    'the storage markup was not replaced'
  );
});

test('hole error contains filename (mount option) and the position in the text node', () => {
  const { document, ArtRuntime } = boot(
    dc('<span>{{a+b}}</span>', 'class Component extends DCLogic { renderVals() { return {}; } }')
  );
  const ArtRuntimeError = ArtRuntime.ArtRuntimeError;

  assert.throws(
    () => ArtRuntime.mount({ root: document.body, props: {}, filename: 'board.dc.html' }),
    (err) => {
      assert.ok(err instanceof ArtRuntimeError, 'instance of ArtRuntimeError');
      assert.equal(err.filename, 'board.dc.html', 'filename from the mount option');
      assert.equal(err.offset, 0, 'offset hole inside the text node');
      assert.equal(err.line, 1, 'line');
      assert.equal(err.column, 1, 'column');
      return true;
    },
    'mount throws an error with filename and position'
  );

  const banner = document.body.querySelector('.x-dc-error');
  assert.match(banner.textContent, /board\.dc\.html:1:1/, 'banner contains filename:line:column');
});

test('setProps: write precision: only the nodes of the changed hole are written', () => {
  const { document, ArtRuntime, window } = boot(
    dc(
      '<div><span id="hit">{{accent}}</span><span id="same">{{accent}}</span>' +
      '<span id="untouched">{{title}}</span><span id="ghost">{{maybe}}</span></div>',
      'class Component extends DCLogic {' +
      '  renderVals() {' +
      '    return {' +
      '      accent: this.props.accent ?? "#ff0000",' +
      '      title: this.props.title ?? "Hi",' +
      '      maybe: this.props.maybe' +
      '    };' +
      '  }' +
      '}'
    )
  );

  const handle = ArtRuntime.mount({ root: document.body, props: {} });

  // spy on CharacterData.data: record the actual writes into text nodes
  let owner = null;
  let desc = null;
  for (const proto of [window.CharacterData.prototype, window.Text.prototype]) {
    const d = Object.getOwnPropertyDescriptor(proto, 'data');
    if (d && d.set) {
      owner = proto;
      desc = d;
      break;
    }
  }
  assert.ok(owner, 'jsdom exposes the CharacterData.data accessor');
  const writes = [];
  Object.defineProperty(owner, 'data', {
    get() {
      return desc.get.call(this);
    },
    set(v) {
      writes.push(this);
      desc.set.call(this, v);
    },
    configurable: true,
  });

  const hitNode = document.getElementById('hit').firstChild;
  const sameNode = document.getElementById('same').firstChild;
  const untouchedNode = document.getElementById('untouched').firstChild;

  // one hole changed: writes go exactly to the nodes of this hole, neighbors untouched
  handle.setProps({ accent: 'green' });
  assert.deepEqual(writes.slice(), [hitNode, sameNode], 'writes only to the nodes of the accent hole');
  assert.equal(document.getElementById('untouched').textContent, 'Hi');
  assert.equal(document.getElementById('ghost').textContent, '');

  // hole changed (undefined → null) but the display matches (''): 0 writes
  writes.length = 0;
  handle.setProps({ maybe: null });
  assert.deepEqual(writes.slice(), [], 'display did not change → no writes');
  assert.equal(document.getElementById('ghost').textContent, '');

  // same values → bindings are not even called
  writes.length = 0;
  handle.setProps({ accent: 'green' });
  assert.deepEqual(writes.slice(), [], 'same values → 0 writes');

  // another hole → a write only to its node
  writes.length = 0;
  handle.setProps({ title: 'New' });
  assert.deepEqual(writes.slice(), [untouchedNode], 'a write only to the title node');
});

// --- template anchors (view-state.md) ----------------------------------------

// A minimal file from the format reference (clean-room rewrite pending).
const MINIMAL =
  '<x-dc>\n<helmet>\n  <style>\n    body { margin: 0; }\n  </style>\n</helmet>\n' +
  '<div style="padding: 32px">\n  <h1>{{title}}</h1>\n' +
  '  <sc-for list="{{items}}" as="item">\n    <div>{{item.label}}</div>\n  </sc-for>\n' +
  '</div>\n</x-dc>' +
  '<script type="text/x-dc" data-dc-script>class Component extends DCLogic { renderVals() { ' +
  'return { title: this.props.title ?? "Hello", items: this.props.items ?? [{ label: "One" }, { label: "Two" }] }; } }</script>';

const tidOf = (el) => el.getAttribute('data-kc-tid') + ':' + el.getAttribute('data-kc-path');

test('anchors: tid and path match the view-state.md example (0:0, 1:0/0, 2:1, 3:1/0, 4:1/1, 5:1/1/0)', () => {
  const { document, ArtRuntime } = boot(MINIMAL);
  const handle = ArtRuntime.mount({ root: document.body });

  assert.equal(tidOf(document.querySelector('helmet')), '0:0');
  assert.equal(tidOf(document.querySelector('style')), '1:0/0');
  assert.equal(tidOf(document.querySelector('x-dc > div')), '2:1');
  assert.equal(tidOf(document.querySelector('h1')), '3:1/0');
  // sc-for is replaced by a placeholder in the DOM, but it has a number: look at the description.
  assert.equal(handle.templateInfo[4].tag, 'sc-for');
  assert.equal(handle.templateInfo[4].path, '1/1');
  const rows = [...document.querySelectorAll('x-dc > div > div')];
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(tidOf), ['5:1/1/0', '5:1/1/0'], 'sc-for copies get the tid of the template node');
});

test('anchors: sc-for copies keep their tid after setProps; nested sc-for/sc-if are numbered by the template', () => {
  const { document, ArtRuntime } = boot(
    dc(
      '<ul><sc-for list="{{groups}}" as="g"><li><sc-if value="{{g.open}}"><b>{{g.name}}</b></sc-if></li></sc-for></ul><p>after</p>',
      'class Component extends DCLogic { renderVals() { return { groups: this.props.groups ?? [] }; } }'
    )
  );
  const handle = ArtRuntime.mount({ root: document.body, props: { groups: [{ name: 'a', open: true }] } });
  handle.setProps({ groups: [{ name: 'b', open: true }, { name: 'c', open: true }] });
  assert.deepEqual([...document.querySelectorAll('b')].map(tidOf), ['4:0/0/0/0/0', '4:0/0/0/0/0']);
  assert.equal(tidOf(document.querySelector('p')), '5:1', 'document order, not render order');
});

test('anchors: <script> in the markup counts in the numbering even though it is removed', () => {
  const { document, ArtRuntime } = boot(
    dc('<script>window.__no = 1</script><div id="x">ok</div>', 'class Component extends DCLogic { renderVals() { return {}; } }')
  );
  ArtRuntime.mount({ root: document.body });
  assert.equal(tidOf(document.getElementById('x')), '1:1');
});

test('anchors: the node description takes label from the TEMPLATE (hole as written), kind by tag, alt of an image', () => {
  const { document, ArtRuntime } = boot(
    dc(
      '<section><h1>{{title}}</h1><img src="a.png" alt="Menu photo"><hr><div><span>Price </span><b>9</b></div><div></div></section>',
      'class Component extends DCLogic { renderVals() { return { title: "Ready" }; } }'
    )
  );
  const info = ArtRuntime.mount({ root: document.body }).templateInfo;
  assert.deepEqual(
    JSON.parse(JSON.stringify(info.map((i) => [i.tag, i.kind, i.label ?? null]))), // objects from the jsdom realm
    [
      ['section', 'shape', '{{title}} Price 9'],
      ['h1', 'text', '{{title}}'],
      ['img', 'image', 'Menu photo'],
      ['hr', 'line', null],
      ['div', 'shape', 'Price 9'],
      ['span', 'text', 'Price'],
      ['b', 'text', '9'],
      ['div', 'shape', null],
    ]
  );
});

test('anchors: label is truncated to 60 characters; destroy returns the unmarked storage', () => {
  const long = 'x'.repeat(200);
  const { document, ArtRuntime } = boot(
    dc('<p>' + long + '</p>', 'class Component extends DCLogic { renderVals() { return {}; } }')
  );
  const handle = ArtRuntime.mount({ root: document.body });
  assert.equal(handle.templateInfo[0].label.length, 60);
  handle.destroy();
  assert.equal(document.querySelector('p').hasAttribute('data-kc-tid'), false);
});

test('onError: mount errors and async re-render errors reach the observer', async () => {
  const seen = [];
  const { document, ArtRuntime, window } = boot(
    dc(
      '<p>{{v}}</p>',
      'class Component extends DCLogic { renderVals() { if (this.state.boom) throw new Error("later"); window.__c = this; return { v: 1 }; } }'
    )
  );
  ArtRuntime.mount({ root: document.body, onError: (e) => seen.push(e.message) });
  window.__c.setState({ boom: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(seen.length, 1);
  assert.match(seen[0], /later/);

  const bad = boot(dc('<p>{{a+b}}</p>', 'class Component extends DCLogic { renderVals() { return {}; } }'));
  assert.throws(() => bad.ArtRuntime.mount({ root: bad.document.body, onError: (e) => seen.push(e.message) }));
  assert.equal(seen.length, 2);
});

// --- events ---------------------------------------------------------------

test('events: onClick="{{ fn }}" fires after HTML parsing (the attribute name is lowercase), including in sc-for', async () => {
  const { document, ArtRuntime, window } = boot(
    dc(
      '<button id="one" onClick="{{ tap }}">x</button>' +
      '<sc-for list="{{items}}" as="item"><button class="row" onClick="{{ item.pick }}">{{item.label}}</button></sc-for>' +
      '<p id="out">{{picked}}</p>' +
      '<div id="dbl" onDoubleClick="{{ tap }}"></div><input id="in" onChange="{{ typed }}">' +
      '<input id="box" type="checkbox" onChange="{{ tap }}">',
      'class Component extends DCLogic { renderVals() { return { picked: this.state.p ?? "-", ' +
      'tap: () => { window.__taps = (window.__taps || 0) + 1; }, typed: (e) => { window.__typed = e.target.value; }, ' +
      'items: ["a", "b"].map((x) => ({ label: x, pick: () => this.setState({ p: x }) })) }; } }'
    )
  );
  ArtRuntime.mount({ root: document.body });
  const one = document.getElementById('one');
  assert.equal(one.hasAttribute('onclick'), false, 'the attribute placeholder was removed');
  one.click();
  document.getElementById('dbl').dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  document.getElementById('box').click();
  assert.equal(window.__taps, 3);
  const input = document.getElementById('in');
  input.value = 'ab';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(window.__typed, 'ab', 'onChange on an input field fires on every input, as in React');
  document.querySelectorAll('.row')[1].click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(document.getElementById('out').textContent, 'b');
});

test('events: an expression around a hole in an on-attribute is rejected', () => {
  const { document, ArtRuntime } = boot(
    dc('<button onClick="go({{ tap }})">x</button>', 'class Component extends DCLogic { renderVals() { return {}; } }')
  );
  assert.throws(() => ArtRuntime.mount({ root: document.body }), ArtRuntime.ArtRuntimeError);
});

// --- boolean attributes and field values -------------------------------------

/** Mounts markup with a component: vals = state over props; component and rerender are exposed. */
function bind(markup, body = '') {
  const env = boot(
    dc(
      markup,
      'class Component extends DCLogic { renderVals() { window.__c = this; ' +
      'const v = Object.assign({}, this.props, this.state); ' + body + ' return v; } }'
    )
  );
  const tick = () => new Promise((r) => setTimeout(r, 10));
  return Object.assign(env, {
    tick,
    mount: (props) => env.ArtRuntime.mount({ root: env.document.body, props }),
    // user input: the property changes first, then the event arrives
    type(el, text) {
      el.value = text;
      el.dispatchEvent(new env.window.Event('input', { bubbles: true }));
    },
  });
}

test('boolean attributes: false does not disable the button, truthy sets an empty attribute, as in React', () => {
  const { document, mount } = bind('<button id="b" disabled="{{ off }}">go</button>');
  const handle = mount({ off: false });
  const b = document.getElementById('b');
  assert.equal(b.hasAttribute('disabled'), false);
  assert.equal(b.disabled, false);

  for (const on of [true, 1, 'false', {}]) {
    handle.setProps({ off: on });
    assert.equal(b.getAttribute('disabled'), '', 'truthy: ' + JSON.stringify(on));
    for (const off of [false, 0, '', null, undefined]) {
      handle.setProps({ off });
      assert.equal(b.hasAttribute('disabled'), false, 'falsy: ' + String(off));
      handle.setProps({ off: on });
    }
  }
});

test('boolean attributes: the whole list (JSX camelCase names too); other attributes and interpolation are strings', () => {
  const names = ['disabled', 'checked', 'selected', 'readOnly', 'required', 'hidden', 'open', 'multiple', 'autoFocus', 'noValidate', 'formNoValidate'];
  const { document, mount } = bind(
    '<div id="x" ' + names.map((n) => n + '="{{ f }}"').join(' ') + '></div>' +
    '<div id="y" data-on="{{ f }}" aria-hidden="{{ f }}" title="is {{ f }}"></div>'
  );
  const handle = mount({ f: false });
  const x = document.getElementById('x');
  for (const n of names) assert.equal(x.hasAttribute(n.toLowerCase()), false, n + ' when false');
  const y = document.getElementById('y');
  assert.equal(y.getAttribute('data-on'), 'false');
  assert.equal(y.getAttribute('aria-hidden'), 'false');
  assert.equal(y.getAttribute('title'), 'is false');
  handle.setProps({ f: true });
  for (const n of names) assert.equal(x.getAttribute(n.toLowerCase()), '', n + ' when true');
});

test('value: textarea shows the initial text from state and follows it; the value attribute is not set', () => {
  const { document, mount } = bind(
    '<textarea id="t" value="{{ draft }}"></textarea><textarea id="m" value="{{ a }} + {{ b }}"></textarea>'
  );
  const handle = mount({ draft: 'draft', a: 'x', b: 'y' });
  const t = document.getElementById('t');
  assert.equal(t.value, 'draft');
  assert.equal(t.hasAttribute('value'), false);
  assert.equal(document.getElementById('m').value, 'x + y', 'interpolation goes to the property too');
  t.value = 'typed';
  handle.setProps({ draft: 'from state', b: 'z' });
  assert.equal(t.value, 'from state');
  assert.equal(document.getElementById('m').value, 'x + z');
});

test('value: input after user input is still controlled by the value; type=file does not break mount', () => {
  const { document, mount } = bind('<input id="i" value="{{ x }}"><input type="file" value="{{ x }}">');
  const handle = mount({ x: 'one' });
  const i = document.getElementById('i');
  assert.equal(i.value, 'one');
  i.value = 'typed';
  handle.setProps({ x: 'two' });
  assert.equal(i.value, 'two');
});

test('value: the property is not rewritten when the value is already the same (cursor stays)', async () => {
  const { document, window, mount, type, tick } = bind(
    '<input id="i" value="{{ x }}" onChange="{{ on }}"><textarea id="t" value="{{ x }}" onChange="{{ on }}"></textarea>',
    'v.x = this.state.x ?? "ab"; v.on = (e) => this.setState({ x: e.target.value });'
  );
  mount({});
  const i = document.getElementById('i');
  const t = document.getElementById('t');
  type(i, 'aXb');
  await tick();
  assert.equal(t.value, 'aXb', 'the second field of the same state catches up');

  const writes = [];
  for (const el of [i, t]) {
    const proto = Object.getPrototypeOf(el);
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    Object.defineProperty(el, 'value', {
      configurable: true,
      get: () => desc.get.call(el),
      set: (v) => { writes.push([el.id, v]); desc.set.call(el, v); },
    });
  }
  window.__c.setState({ x: 'aXb' });
  await tick();
  window.__c.forceUpdate();
  await tick();
  assert.deepEqual(writes, []);
});

test('value: the handler rejected the input (state did not change): the field is restored, like controlled in React', async () => {
  const { document, mount, type, tick } = bind(
    '<input id="i" value="{{ x }}" onChange="{{ on }}">',
    'v.x = this.state.x ?? "1"; v.on = (e) => this.setState({ x: e.target.value.replace(/\\D/g, "") });'
  );
  mount({});
  const i = document.getElementById('i');
  type(i, '1a');
  await tick();
  assert.equal(i.value, '1');
});

test('value: null clears a controlled field; while there is no value, user input is left alone', () => {
  const { document, mount } = bind('<input id="i" value="{{ x }}"><textarea id="t" value="{{ none }}"></textarea>');
  const handle = mount({ x: 'abc', other: 0 });
  const i = document.getElementById('i');
  const t = document.getElementById('t');
  i.value = 'typed';
  t.value = 'free input';
  handle.setProps({ x: null });
  assert.equal(i.value, '');
  assert.equal(t.value, 'free input');
  i.value = 'again';
  handle.setProps({ other: 1 });
  assert.equal(i.value, 'again');
});

test('value: type=number does not rewrite the same quantity in a different notation', () => {
  const { document, mount } = bind('<input id="n" type="number" value="{{ n }}">');
  const handle = mount({ n: 1 });
  const n = document.getElementById('n');
  n.value = '1.50';
  handle.setProps({ n: 1.5 });
  assert.equal(n.value, '1.50');
  handle.setProps({ n: 2 });
  assert.equal(n.value, '2');
  n.value = '0';
  handle.setProps({ n: '' });
  assert.equal(n.value, '');
});

test('value: range is not clamped by old bounds, even if max comes after value', () => {
  const { document, mount } = bind('<input id="r" type="range" value="{{ v }}" max="{{ max }}">');
  const handle = mount({ v: 150, max: 200 });
  const r = document.getElementById('r');
  assert.equal(r.value, '150');
  r.value = '10'; // the property diverged from state (in a browser a new max does this too)
  handle.setProps({ max: 300 });
  assert.equal(r.value, '150');
});

test('value: select is set after the <option> values and holds when they change', () => {
  // <sc-for> inside <select> is not tested: the jsdom parser drops the tag already during parsing
  const { document, mount } = bind(
    '<select id="s" value="{{ pick }}"><option value="{{ a }}">1</option>' +
    '<option value="{{ b }}">2</option><option value="{{ c }}">3</option></select>'
  );
  const handle = mount({ pick: 'b', a: 'a', b: 'b', c: 'c' });
  const s = document.getElementById('s');
  assert.equal(s.value, 'b');
  assert.equal(s.hasAttribute('value'), false);
  handle.setProps({ pick: 'c' });
  assert.equal(s.value, 'c');
  handle.setProps({ b: 'c', c: 'z' });
  assert.equal(s.selectedIndex, 1, 'the selection moved along with the value');
});

test('value: select multiple accepts an array', () => {
  const { document, mount } = bind(
    '<select id="s" multiple="{{ yes }}" value="{{ picks }}"><option value="a">a</option><option value="b">b</option><option value="c">c</option></select>'
  );
  const handle = mount({ yes: true, picks: ['a', 'c'] });
  const picked = () => Array.from(document.getElementById('s').options).filter((o) => o.selected).map((o) => o.value);
  assert.deepEqual(picked(), ['a', 'c']);
  handle.setProps({ picks: ['b'] });
  assert.deepEqual(picked(), ['b']);
});

test('checked: the property follows state, also after a user click', () => {
  const { document, mount } = bind('<input id="c" type="checkbox" checked="{{ on }}">');
  const handle = mount({ on: false });
  const c = document.getElementById('c');
  assert.equal(c.checked, false);
  c.click();
  c.click();
  c.click();
  assert.equal(c.checked, true);
  handle.setProps({ on: true });
  handle.setProps({ on: false });
  assert.equal(c.checked, false);
  handle.setProps({ on: true });
  assert.equal(c.checked, true);
});

test('checked: a rejected toggle is rolled back: for a checkbox and for the whole radio group', async () => {
  const { document, mount, tick } = bind(
    '<input id="c" type="checkbox" checked="{{ no }}" onChange="{{ keep }}">' +
    '<input id="a" type="radio" name="g" checked="{{ yes }}" onChange="{{ keep }}">' +
    '<input id="b" type="radio" name="g" checked="{{ no }}" onChange="{{ keep }}">',
    'v.yes = true; v.no = false; v.keep = () => this.forceUpdate();'
  );
  mount({});
  const [a, b, c] = ['a', 'b', 'c'].map((id) => document.getElementById(id));
  c.click();
  await tick();
  assert.equal(c.checked, false);
  b.click();
  await tick();
  assert.deepEqual([a.checked, b.checked], [true, false]);
});

test('checked: a re-render without a value change does not roll back the mark in the middle of an event', async () => {
  // In a browser a checkbox toggles BEFORE click/change, and microtasks run between handlers:
  // someone else's setState must not restore the mark before onChange has run.
  const { document, window, mount, tick } = bind('<input id="c" type="checkbox" checked="{{ on }}">');
  mount({ on: false });
  const c = document.getElementById('c');
  c.checked = true;
  window.__c.forceUpdate();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(c.checked, true, 'right after the re-render the mark is still in place');
  await tick();
  assert.equal(c.checked, false, 'after the event it follows state');
});

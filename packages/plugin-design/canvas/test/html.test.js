// Tokenizer behind the validator and the design linter (src/html.js).

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseHtml, walk } from '../src/html.js';

function elements(source) {
  const { root } = parseHtml(source);
  const out = [];
  walk(root, (n) => {
    if (n.type === 'element') out.push(n);
  });
  return out;
}

const problems = (source) => parseHtml(source).errors.map((e) => `${e.kind}:${e.name}`);

test('html: well-formed markup parses without problems', () => {
  const src = '<!doctype html><html><head><meta charset="utf-8"><title>T</title></head><body><x-dc><div><br><img src="a.png"></div></x-dc></body></html>';
  assert.deepEqual(problems(src), []);
});

test('html: an unclosed element is reported with its own line', () => {
  const src = '<x-dc>\n<div>\n  <span>text\n</div>\n</x-dc>';
  const { errors } = parseHtml(src);
  assert.deepEqual(errors.map((e) => [e.kind, e.name, e.line]), [['unclosed', 'span', 3]]);
});

test('html: elements left open at end of file are reported', () => {
  assert.deepEqual(problems('<x-dc><div><p>a</p>'), ['unclosed:x-dc', 'unclosed:div']); // document order
});

test('html: html/head/body may stay open', () => {
  assert.deepEqual(problems('<html><head></head><body><div></div>'), []);
});

test('html: a stray end tag is reported', () => {
  assert.deepEqual(problems('<div></span></div>'), ['stray-end:span']);
});

test('html: self-closing a non-void HTML element is reported, SVG self-closing is fine', () => {
  assert.deepEqual(problems('<div><span/></div>'), ['self-closing:span']);
  assert.deepEqual(problems('<div><svg><path d="M0 0"/><g><rect/></g></svg><br/></div>'), []);
});

test('html: script and style bodies are raw text — markup inside them is not parsed', () => {
  const src = '<style>.a::after{content:"<div>"}</style><script>const s = "<span>";</script>';
  assert.deepEqual(problems(src), []);
  assert.deepEqual(elements(src).map((e) => e.name), ['style', 'script']);
});

test('html: attributes — quoted with ">", unquoted, boolean, entities, case', () => {
  const [el] = elements(`<DIV Data-X="a > b" title='x &amp; y' id=main hidden></DIV>`);
  assert.equal(el.name, 'div');
  assert.deepEqual(
    el.attrs.map((a) => [a.name, a.value, a.quoted]),
    [
      ['data-x', 'a > b', true],
      ['title', 'x & y', true],
      ['id', 'main', false],
      ['hidden', '', true],
    ],
  );
});

test('html: unterminated comment, tag and attribute quote are reported', () => {
  assert.ok(problems('<div></div><!-- open').includes('unterminated:comment'));
  assert.ok(problems('<div class="a></div>').some((p) => p.startsWith('unterminated:')));
  assert.ok(problems('<script>let a = 1;').includes('unclosed:script'));
});

test('html: comments are skipped, "<" before a non-letter stays text', () => {
  const src = '<p>1 < 2 <!-- <div> --> ok</p>';
  assert.deepEqual(problems(src), []);
  assert.deepEqual(elements(src).map((e) => e.name), ['p']);
});

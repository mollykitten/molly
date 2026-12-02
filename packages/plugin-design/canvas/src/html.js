// A small HTML tokenizer + tree builder for the format validator and the
// design linter. It is deliberately STRICTER than a browser: the authoring
// format requires every non-void element to be closed, so instead of silently
// repairing markup the way an HTML parser does, it records what is wrong.
// No dependencies — the plugin is loaded through a symlink and cannot count on
// node_modules being installed.

export const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'frame', 'hr', 'img', 'input', 'keygen',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/** Elements whose content is text up to the matching end tag. */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes']);

/** Elements a document may leave open without changing its meaning. */
const OPTIONAL_END = new Set(['html', 'head', 'body']);

/** Real artboards nest a few dozen levels; the limit bounds work and recursion. */
export const MAX_DEPTH = 400;

// Start tags that end an open sibling the way a browser does (<li><li>): the
// sibling is still reported as unclosed, but a long list does not nest.
const CELLS = { closes: ['td', 'th'], within: ['tr', 'table'] };
const TERMS = { closes: ['dt', 'dd'], within: ['dl'] };
const IMPLIED_END = {
  li: { closes: ['li'], within: ['ul', 'ol', 'menu'] },
  dt: TERMS,
  dd: TERMS,
  tr: { closes: ['tr'], within: ['table', 'tbody', 'thead', 'tfoot'] },
  td: CELLS,
  th: CELLS,
  option: { closes: ['option'], within: ['select', 'optgroup', 'datalist'] },
  p: { closes: ['p'], within: ['div', 'section', 'article', 'main', 'aside', 'header', 'footer', 'nav', 'li', 'td', 'th', 'blockquote', 'button', 'x-dc', 'sc-for', 'sc-if', 'body'] },
};

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, ref) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    const named = NAMED_ENTITIES[ref.toLowerCase()];
    return named === undefined ? m : named;
  });
}

/** offset → 1-based line number. */
export function lineIndex(source) {
  const breaks = [];
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) breaks.push(i);
  return (offset) => {
    let lo = 0;
    let hi = breaks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (breaks[mid] < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo + 1;
  };
}

const NAME_START = /[A-Za-z]/;
const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';

/**
 * @returns {{root: {type: 'root', children: any[]}, errors: {kind: string, name: string, line: number, offset: number}[]}}
 *   Element nodes: {type:'element', name, attrs:[{name, value, quoted, offset, line}],
 *   children, offset, line}. Text nodes: {type:'text', value, offset, line}
 *   (entities decoded, except inside raw-text elements).
 *   Error kinds: unclosed, stray-end, self-closing, unterminated, too-deep
 *   (parsing stops there).
 */
export function parseHtml(input) {
  const source = String(input ?? '');
  const lineAt = lineIndex(source);
  const root = { type: 'root', children: [] };
  const stack = [];
  const errors = [];
  const report = (kind, name, offset) => errors.push({ kind, name, offset, line: lineAt(offset) });
  const parent = () => (stack.length ? stack[stack.length - 1].node : root);
  const inForeign = () => (stack.length ? stack[stack.length - 1].foreignChildren : false);
  const addText = (from, to, raw = false) => {
    if (to <= from) return;
    const value = source.slice(from, to);
    parent().children.push({ type: 'text', value: raw ? value : decodeEntities(value), offset: from, line: lineAt(from) });
  };

  let pos = 0;
  let textStart = 0;
  let tooDeep = false;
  while (pos < source.length) {
    const lt = source.indexOf('<', pos);
    if (lt === -1) break;
    const next = source[lt + 1] ?? '';

    if (source.startsWith('<!--', lt)) {
      addText(textStart, lt);
      const end = source.indexOf('-->', lt + 4);
      if (end === -1) {
        report('unterminated', 'comment', lt);
        pos = textStart = source.length;
        break;
      }
      pos = textStart = end + 3;
      continue;
    }
    if (next === '!' || next === '?') {
      addText(textStart, lt);
      const end = source.indexOf('>', lt + 2);
      pos = textStart = end === -1 ? source.length : end + 1;
      continue;
    }

    if (next === '/' && NAME_START.test(source[lt + 2] ?? '')) {
      addText(textStart, lt);
      let i = lt + 2;
      while (i < source.length && !isSpace(source[i]) && source[i] !== '/' && source[i] !== '>') i++;
      const name = source.slice(lt + 2, i).toLowerCase();
      const end = source.indexOf('>', i);
      if (end === -1) {
        report('unterminated', name, lt);
        pos = textStart = source.length;
        break;
      }
      let at = stack.length - 1;
      while (at >= 0 && stack[at].node.name !== name) at--;
      if (at === -1) {
        report('stray-end', name, lt);
      } else {
        for (let j = stack.length - 1; j > at; j--) {
          const open = stack[j].node;
          if (!OPTIONAL_END.has(open.name)) report('unclosed', open.name, open.offset);
        }
        stack.length = at;
      }
      pos = textStart = end + 1;
      continue;
    }

    if (!NAME_START.test(next)) {
      pos = lt + 1; // a lone "<" is text
      continue;
    }

    // Start tag.
    addText(textStart, lt);
    let i = lt + 1;
    while (i < source.length && !isSpace(source[i]) && source[i] !== '/' && source[i] !== '>') i++;
    const name = source.slice(lt + 1, i).toLowerCase();
    const node = { type: 'element', name, attrs: [], children: [], offset: lt, line: lineAt(lt) };
    let selfClosing = false;
    let terminated = false;

    while (i < source.length) {
      const c = source[i];
      if (c === '>') {
        terminated = true;
        i++;
        break;
      }
      if (c === '/') {
        if (source[i + 1] === '>') {
          selfClosing = true;
          terminated = true;
          i += 2;
          break;
        }
        i++;
        continue;
      }
      if (isSpace(c)) {
        i++;
        continue;
      }
      const nameStart = i;
      i++; // the first character belongs to the name even if it is "="
      while (i < source.length && !isSpace(source[i]) && !'/>='.includes(source[i])) i++;
      const attr = { name: source.slice(nameStart, i).toLowerCase(), value: '', quoted: true, offset: nameStart, line: lineAt(nameStart) };
      let j = i;
      while (j < source.length && isSpace(source[j])) j++;
      if (source[j] === '=') {
        j++;
        while (j < source.length && isSpace(source[j])) j++;
        const q = source[j];
        if (q === '"' || q === "'") {
          const close = source.indexOf(q, j + 1);
          if (close === -1) {
            report('unterminated', `${name} ${attr.name}`, nameStart);
            i = source.length;
            break;
          }
          attr.value = decodeEntities(source.slice(j + 1, close));
          i = close + 1;
        } else {
          let k = j;
          while (k < source.length && !isSpace(source[k]) && source[k] !== '>') k++;
          attr.value = decodeEntities(source.slice(j, k));
          attr.quoted = false;
          i = k;
        }
      }
      node.attrs.push(attr);
    }

    const implied = !inForeign() && Object.hasOwn(IMPLIED_END, name) ? IMPLIED_END[name] : null;
    if (implied) {
      for (let at = stack.length - 1; at >= 0; at--) {
        const open = stack[at].node.name;
        if (implied.within.includes(open)) break;
        if (!implied.closes.includes(open)) continue;
        for (let j = stack.length - 1; j >= at; j--) report('unclosed', stack[j].node.name, stack[j].node.offset);
        stack.length = at;
        break;
      }
    }

    parent().children.push(node);
    if (!terminated) {
      report('unterminated', name, lt);
      pos = textStart = source.length;
      break;
    }
    pos = textStart = i;

    const foreign = inForeign() || name === 'svg' || name === 'math';
    if (selfClosing) {
      if (!foreign && !VOID_ELEMENTS.has(name)) report('self-closing', name, lt);
      continue;
    }
    if (!foreign && VOID_ELEMENTS.has(name)) continue;

    if (RAW_TEXT.has(name) && !inForeign()) {
      const closeRe = new RegExp(`</${name}(?=[\\s/>])`, 'ig');
      closeRe.lastIndex = i;
      const m = closeRe.exec(source);
      const end = m ? m.index : source.length;
      if (end > i) node.children.push({ type: 'text', value: source.slice(i, end), offset: i, line: lineAt(i) });
      if (!m) {
        report('unclosed', name, lt);
        pos = textStart = source.length;
        break;
      }
      const gt = source.indexOf('>', end);
      pos = textStart = gt === -1 ? source.length : gt + 1;
      continue;
    }

    if (stack.length >= MAX_DEPTH) {
      report('too-deep', name, lt);
      tooDeep = true;
      break;
    }
    stack.push({ node, foreignChildren: foreign && name !== 'foreignobject' });
  }

  if (!tooDeep) {
    addText(textStart, source.length);
    for (let j = stack.length - 1; j >= 0; j--) {
      const open = stack[j].node;
      if (!OPTIONAL_END.has(open.name)) report('unclosed', open.name, open.offset);
    }
  }
  errors.sort((a, b) => a.offset - b.offset || 0);
  return { root, errors };
}

/** Depth-first walk in document order; return false from fn to skip a subtree. */
export function walk(node, fn) {
  for (const child of node.children ?? []) {
    if (fn(child) === false) continue;
    if (child.type === 'element') walk(child, fn);
  }
}

/** First value of attribute `name` (lower-case) on an element, or undefined. */
export function attr(element, name) {
  return element.attrs.find((a) => a.name === name)?.value;
}

// Just enough JavaScript scanning for the design linter: which keys does an
// artboard's renderVals() return? Nothing is executed. Whenever the answer
// cannot be read statically the result says `unknown`, and the caller stays
// silent rather than guess.

const PUNCTUATORS = [
  '>>>=', '===', '!==', '...', '**=', '<<=', '>>=', '&&=', '||=', '??=', '>>>',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=',
  '*=', '/=', '%=', '**', '<<', '>>', '&=', '|=', '^=',
];
const REGEX_AFTER = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'yield', 'await', 'else', 'do',
]);
const ID_START = /[A-Za-z_$\u0080-￿]/;
const ID_PART = /[A-Za-z0-9_$\u0080-￿]/;

function regexAllowed(prev) {
  if (!prev) return true;
  if (prev.t === 'punct') return prev.v !== ')' && prev.v !== ']' && prev.v !== '}';
  return prev.t === 'id' && REGEX_AFTER.has(prev.v);
}

/**
 * @returns {{t: 'id'|'num'|'str'|'tpl'|'re'|'punct', v: string, pos: number}[]}
 *   Comments and whitespace are dropped; a template literal is one token (code
 *   inside ${…} is skipped over).
 */
export function tokenize(source) {
  const src = String(source ?? '');
  const out = [];

  // Scans from `i`; with `untilBrace` stops after the "}" closing a ${ … }.
  function scan(i, sink, untilBrace) {
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) {
        i++;
        continue;
      }
      if (c === '/' && src[i + 1] === '/') {
        const end = src.indexOf('\n', i);
        i = end === -1 ? src.length : end;
        continue;
      }
      if (c === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        i = end === -1 ? src.length : end + 2;
        continue;
      }
      const start = i;
      if (c === '"' || c === "'") {
        i++;
        while (i < src.length && src[i] !== c && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1;
        sink.push({ t: 'str', v: src.slice(start + 1, i), pos: start });
        i++;
        continue;
      }
      if (c === '`') {
        i++;
        let text = '';
        while (i < src.length && src[i] !== '`') {
          if (src[i] === '\\') {
            text += src.slice(i, i + 2);
            i += 2;
          } else if (src[i] === '$' && src[i + 1] === '{') {
            i = scan(i + 2, [], true);
          } else {
            text += src[i++];
          }
        }
        sink.push({ t: 'tpl', v: text, pos: start });
        i++;
        continue;
      }
      if (c === '/' && regexAllowed(sink[sink.length - 1])) {
        i++;
        let inClass = false;
        while (i < src.length && src[i] !== '\n') {
          if (src[i] === '\\') {
            i += 2;
            continue;
          }
          if (src[i] === '[') inClass = true;
          else if (src[i] === ']') inClass = false;
          else if (src[i] === '/' && !inClass) break;
          i++;
        }
        i++;
        while (i < src.length && ID_PART.test(src[i])) i++;
        sink.push({ t: 're', v: src.slice(start, i), pos: start });
        continue;
      }
      if (ID_START.test(c)) {
        while (i < src.length && ID_PART.test(src[i])) i++;
        sink.push({ t: 'id', v: src.slice(start, i), pos: start });
        continue;
      }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
        while (i < src.length && /[0-9A-Za-z_.]/.test(src[i])) i++;
        sink.push({ t: 'num', v: src.slice(start, i), pos: start });
        continue;
      }
      if (untilBrace) {
        if (c === '{') depth++;
        if (c === '}') {
          if (depth === 0) return i + 1;
          depth--;
        }
      }
      const long = PUNCTUATORS.find((p) => src.startsWith(p, i));
      const v = long ?? c;
      sink.push({ t: 'punct', v, pos: start });
      i += v.length;
    }
    return i;
  }

  scan(0, out, false);
  return out;
}

const OPEN = { '(': ')', '[': ']', '{': '}' };
const CLOSE = new Set([')', ']', '}']);
const CONTROL = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'await']);

function bracketPairs(tokens) {
  const pairs = new Map();
  const stack = [];
  tokens.forEach((tok, i) => {
    if (tok.t !== 'punct') return;
    if (OPEN[tok.v]) stack.push(i);
    else if (CLOSE.has(tok.v)) {
      const open = stack.pop();
      if (open !== undefined) {
        pairs.set(open, i);
        pairs.set(i, open);
      }
    }
  });
  return pairs;
}

/**
 * Keys of the object(s) renderVals() returns.
 * @returns {{found: boolean, unknown: boolean, includesProps: boolean, keys: Set<string>}}
 */
export function renderValsKeys(source) {
  const tokens = tokenize(source);
  const pairs = bracketPairs(tokens);
  const result = { found: false, unknown: false, includesProps: false, keys: new Set() };
  const is = (i, v) => tokens[i]?.v === v && tokens[i].t !== 'str' && tokens[i].t !== 'tpl';

  /** Index just after the value starting at `k`: past the next top-level comma. */
  const skipEntry = (k, end) => {
    while (k < end) {
      if (tokens[k].t === 'punct' && OPEN[tokens[k].v] && pairs.has(k)) {
        k = pairs.get(k) + 1;
        continue;
      }
      if (is(k, ',')) return k + 1;
      k++;
    }
    return end;
  };

  const readObject = (open) => {
    const end = pairs.get(open);
    if (end === undefined) {
      result.unknown = true;
      return tokens.length;
    }
    let k = open + 1;
    while (k < end) {
      const tok = tokens[k];
      if (is(k, '...')) {
        const props = is(k + 1, 'this') && is(k + 2, '.') && is(k + 3, 'props') && (k + 4 === end || is(k + 4, ','));
        if (props) result.includesProps = true;
        else result.unknown = true;
      } else if (is(k, '[')) {
        result.unknown = true;
      } else if (tok.t === 'id' || tok.t === 'str' || tok.t === 'num') {
        const accessor = ['get', 'set', 'async'].includes(tok.v) && ['id', 'str'].includes(tokens[k + 1]?.t);
        result.keys.add(accessor ? tokens[k + 1].v : tok.v);
      }
      k = skipEntry(k, end);
    }
    return end;
  };

  const isFunctionBody = (i) => {
    if (is(i - 1, '=>')) return true;
    if (!is(i - 1, ')')) return false;
    const open = pairs.get(i - 1);
    const before = tokens[(open ?? 0) - 1];
    if (!before) return false;
    return before.v === ']' || (before.t === 'id' && !CONTROL.has(before.v));
  };

  const readBody = (open) => {
    const end = pairs.get(open);
    if (end === undefined) {
      result.unknown = true;
      return;
    }
    let returned = false;
    for (let i = open + 1; i < end; i++) {
      if (is(i, '{') && isFunctionBody(i)) {
        i = pairs.get(i) ?? end;
        continue;
      }
      if (!is(i, 'return') || is(i - 1, '.')) continue;
      let j = i + 1;
      while (is(j, '(')) j++;
      if (is(j, '{')) {
        i = readObject(j);
        returned = true;
      } else if (!(is(j, ';') || is(j, '}') || is(j, 'null') || is(j, 'undefined'))) {
        result.unknown = true;
      }
    }
    if (!returned) result.unknown = true;
  };

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].t !== 'id' || tokens[i].v !== 'renderVals' || is(i - 1, '.') || is(i - 1, '?.')) continue;
    if (is(i + 1, '(')) {
      const close = pairs.get(i + 1);
      if (close === undefined || !is(close + 1, '{')) continue; // a call, not a definition
      result.found = true;
      readBody(close + 1);
      break;
    } else if (is(i + 1, '=') || is(i + 1, ':')) {
      let j = i + 2;
      while (j < tokens.length && j < i + 40 && !is(j, '=>') && !is(j, '{')) j = pairs.get(j) > j ? pairs.get(j) + 1 : j + 1;
      result.found = true;
      if (is(j, '=>') && is(j + 1, '{')) readBody(j + 1);
      else if (is(j, '=>') && is(j + 1, '(') && is(j + 2, '{')) readObject(j + 2);
      else if (is(j, '{')) readBody(j); // function () { … }
      else result.unknown = true;
      break;
    }
  }
  return result;
}

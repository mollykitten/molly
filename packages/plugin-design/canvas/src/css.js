// Minimal CSS reading for the design linter: declarations, simple selectors and
// colors. Anything it does not understand is reported as unknown so the linter
// can stay silent instead of guessing.

/** Split on `separator` outside parentheses and quotes. */
export function splitOutside(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (separator === ' ' ? /\s/.test(c) : c === separator)) {
      parts.push({ text: text.slice(from, i), offset: from });
      from = i + 1;
    }
  }
  parts.push({ text: text.slice(from), offset: from });
  return parts;
}

const blankComments = (css) => css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, (m) => m.replace(/[^\n]/g, ' '));

/** @returns {{prop: string, value: string, important: boolean, offset: number}[]} */
export function parseDeclarations(text) {
  const out = [];
  for (const part of splitOutside(blankComments(text), ';')) {
    // A leading {{hole}} is not a declaration; the colon search starts at the name.
    const m = /^(\s*)([-A-Za-z][-\w]*)\s*:([\s\S]*)$/.exec(part.text);
    if (!m) continue;
    let value = m[3].trim();
    const important = /!\s*important$/i.test(value);
    if (important) value = value.replace(/!\s*important$/i, '').trim();
    const prop = m[2].startsWith('--') ? m[2] : m[2].toLowerCase();
    out.push({ prop, value, important, offset: part.offset + m[1].length });
  }
  return out;
}

const SIMPLE_SELECTOR_RE = /^(\*|[A-Za-z][-\w]*)?((?:[.#][-\w]+)*)$/;
const COLOR_PROPS = new Set(['color', 'background', 'background-color', 'background-image']);

function parseSelector(text) {
  const selector = text.trim();
  if (selector === ':root') return { tag: 'html', ids: [], classes: [], specificity: 10 };
  const m = SIMPLE_SELECTOR_RE.exec(selector);
  if (!selector || !m) return null;
  const ids = [];
  const classes = [];
  for (const [, kind, name] of m[2].matchAll(/([.#])([-\w]+)/g)) (kind === '#' ? ids : classes).push(name);
  const tag = m[1] && m[1] !== '*' ? m[1].toLowerCase() : null;
  return { tag, ids, classes, specificity: ids.length * 100 + classes.length * 10 + (tag ? 1 : 0) };
}

/**
 * Top-level rules with simple selectors. At-rules are skipped.
 * @returns {{rules: {selectors: object[], declarations: object[]}[], uncertain: boolean}}
 *   `uncertain`: a selector we cannot evaluate sets a color or background.
 */
export function parseStylesheet(css) {
  const text = blankComments(css);
  const rules = [];
  let uncertain = false;
  let from = 0;
  while (from < text.length) {
    const open = text.indexOf('{', from);
    if (open === -1) break;
    let depth = 1;
    let i = open + 1;
    for (; i < text.length && depth > 0; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') depth--;
    }
    const body = text.slice(open + 1, depth === 0 ? i - 1 : i);
    // "@import …;" may precede the selector of the next rule.
    const prelude = text.slice(from, open).replace(/^[\s\S]*;/, '').trim();
    from = i;
    if (prelude.startsWith('@')) continue;
    const declarations = parseDeclarations(body).map((d) => ({ ...d, offset: d.offset + open + 1 }));
    const selectors = [];
    for (const { text: one } of splitOutside(prelude, ',')) {
      const parsed = parseSelector(one);
      if (parsed) selectors.push(parsed);
      else if (!/:(hover|focus|active|visited|focus-visible|disabled)\b/.test(one) && !/::/.test(one)) {
        if (declarations.some((d) => COLOR_PROPS.has(d.prop))) uncertain = true;
      }
    }
    if (selectors.length) rules.push({ selectors, declarations });
  }
  return { rules, uncertain };
}

// --- colors ------------------------------------------------------------------

const NAMED = {
  black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', blue: '0000ff', yellow: 'ffff00',
  gray: '808080', grey: '808080', silver: 'c0c0c0', maroon: '800000', olive: '808000', lime: '00ff00',
  aqua: '00ffff', cyan: '00ffff', teal: '008080', navy: '000080', fuchsia: 'ff00ff', magenta: 'ff00ff',
  purple: '800080', orange: 'ffa500', pink: 'ffc0cb', brown: 'a52a2a', gold: 'ffd700', beige: 'f5f5dc',
  ivory: 'fffff0', tomato: 'ff6347', coral: 'ff7f50', salmon: 'fa8072', khaki: 'f0e68c', orchid: 'da70d6',
  plum: 'dda0dd', violet: 'ee82ee', indigo: '4b0082', crimson: 'dc143c', lightgray: 'd3d3d3',
  lightgrey: 'd3d3d3', darkgray: 'a9a9a9', darkgrey: 'a9a9a9', dimgray: '696969', dimgrey: '696969',
  whitesmoke: 'f5f5f5', gainsboro: 'dcdcdc', snow: 'fffafa', linen: 'faf0e6',
};

const clamp = (n, max = 255) => Math.min(max, Math.max(0, n));

function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

/** @returns {{r: number, g: number, b: number, a: number} | null} */
export function parseColor(input) {
  const value = String(input ?? '').trim().toLowerCase();
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const hex = Object.hasOwn(NAMED, value) ? NAMED[value] : /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const n = (i) => parseInt(full.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: full.length === 8 ? n(6) / 255 : 1 };
  }
  const fn = /^(rgb|rgba|hsl|hsla)\(([^()]*)\)$/.exec(value);
  if (!fn) return null;
  const args = fn[2].split(/[\s,/]+/).filter(Boolean);
  if (args.length < 3 || args.length > 4) return null;
  const num = (s, scale = 1) => (s.endsWith('%') ? (parseFloat(s) / 100) * scale : parseFloat(s));
  const alpha = args[3] === undefined ? 1 : clamp(num(args[3], 1), 1);
  let rgb;
  if (fn[1].startsWith('rgb')) {
    rgb = args.slice(0, 3).map((s) => clamp(num(s, 255)));
  } else {
    const h = ((parseFloat(args[0]) % 360) + 360) % 360;
    rgb = hslToRgb(h, clamp(parseFloat(args[1]) / 100, 1), clamp(parseFloat(args[2]) / 100, 1));
  }
  if (rgb.some(Number.isNaN) || Number.isNaN(alpha)) return null;
  return { r: rgb[0], g: rgb[1], b: rgb[2], a: alpha };
}

/** `fg` painted over an opaque `bg`. */
export function blend(fg, bg, alpha = fg.a) {
  const mix = (f, b) => f * alpha + b * (1 - alpha);
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a: 1 };
}

function luminance({ r, g, b }) {
  const channel = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export const toHex = ({ r, g, b }) =>
  `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

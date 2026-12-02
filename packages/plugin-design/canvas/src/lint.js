// Design linter (spec §8.3): advice a weaker model needs to reach a good
// design, plus markup mistakes that fail silently. Pure and static — nothing is
// rendered. Rule of thumb: when a value cannot be known from the source, say
// nothing. Hard format rules (network, support.js, <x-dc>) live in
// ./validate.js because they also refuse the published build.

import { parseHtml, walk, attr, lineIndex } from './html.js';
import { parseDeclarations, parseStylesheet, splitOutside, parseColor, blend, contrastRatio, toHex } from './css.js';
import { tokenize, renderValsKeys } from './js-scan.js';

const MIN_FONT_PX = 12;
const MAX_FAMILIES = 3;
const HEADING_PX = 28;
// Real artboards are tens of kilobytes. Beyond these the linter says so rather
// than spend the opencode service's time.
const MAX_SOURCE = 600 * 1024;
const MAX_CASCADE_WORK = 400000;
const MAX_VALUE = 2000; // longer declaration values are not styling anyone wrote
const KEYWORDS = new Set(['true', 'false', 'null', '$index']);
const DOTTED_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
const GENERIC_FAMILIES = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif',
  'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong', 'inherit', 'initial', 'unset', 'revert',
]);
const PLAIN_FAMILIES = new Set([
  'system-ui', '-apple-system', 'blinkmacsystemfont', 'segoe ui', 'roboto', 'helvetica', 'helvetica neue',
  'arial', 'inter', 'sans-serif', 'serif', 'ui-sans-serif', 'noto sans', 'ubuntu', 'cantarell', 'oxygen',
  'times', 'times new roman',
]);
// The stand-ins of the SKILL.md skeleton: no font has these names.
const PLACEHOLDERS = new Set(['headline face', 'text face']);
// Faces a platform or a brand dictates: using them again is no habit.
const GIVEN_RE = /^(sf[ -]|new york$|anthropic|\.?apple)/;
const MONO_RE = /\b(mono|code)\b/;
const FORM_CONTROLS = new Set(['button', 'input', 'select', 'textarea', 'option']);
const TRANSPARENT_TAGS = new Set(['sc-for', 'sc-if', 'dc-import', 'x-import']);
// Emoji that render as pictures: default emoji presentation, or forced by VS16.
const EMOJI_RE = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\ufe0f/gu;
const FONT_HOSTS_RE = /^(?:https?:)?\/\/fonts\.(?:googleapis|gstatic)\.com\//i;
const EXTERNAL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

const px = (n) => `${Math.round(n * 100) / 100}px`;

/** The first family of a font-family list, without quotes. */
const firstFamily = (list) => splitOutside(list, ',')[0].text.trim().replace(/^["']|["']$/g, '');

/** The same, lower-cased: what families are compared by. */
const primaryFamily = (list) => firstFamily(list).toLowerCase();

/** A face somebody chose: not a generic keyword, a system or brand face, Inter or a placeholder. */
const chosen = (family) => !!family && family !== 'unknown' && !GENERIC_FAMILIES.has(family) && !PLAIN_FAMILIES.has(family) &&
  !PLACEHOLDERS.has(family) && !GIVEN_RE.test(family);

/**
 * The face that leads one artboard: that of its h1, unless another heading in a
 * face other than the running text's is at least twice as large (an h1 is
 * sometimes a small kicker). Without an h1 the largest heading leads. A mono
 * leads only when nothing else does.
 */
function leadFace(headings, text) {
  const named = headings.filter((h) => chosen(h.family));
  const proportional = named.filter((h) => !MONO_RE.test(h.family));
  const pool = proportional.length ? proportional : named;
  const largest = (list) => list.reduce((best, h) => (best && best.size >= h.size ? best : h), null);
  const top = largest(pool.filter((h) => h.top));
  if (!top) return largest(pool);
  const big = largest(pool.filter((h) => h.family !== text));
  return big && big.size >= 2 * top.size ? big : top;
}

/**
 * The headline faces of a canvas: the leading face of each artboard, minus the
 * face of the running text (a screen may lead with a large number set in it),
 * unless nothing else leads.
 * @param {{headings: object[], body: Map<string, number>}[]} types one per artboard
 * @returns {Map<string, string>} lower-cased family → the family as written
 */
export function headlineFaces(types) {
  const body = new Map(); // family → characters of running text
  for (const type of types) {
    for (const [family, size] of type.body) body.set(family, (body.get(family) ?? 0) + size);
  }
  const text = [...body].sort((a, b) => b[1] - a[1])[0]?.[0];
  const faces = new Map();
  for (const { headings } of types) {
    const lead = leadFace(headings, text);
    if (lead && !faces.has(lead.family)) faces.set(lead.family, lead.name);
  }
  if (faces.size > 1) faces.delete(text);
  return faces;
}

/** {size, family} from the `font` shorthand, or null. */
function fontShorthand(value) {
  const words = splitOutside(value, ' ').map((p) => p.text).filter(Boolean);
  const at = words.findIndex((w) => /^(\d+(\.\d+)?|\.\d+)(px|pt|rem|em|%)(\/\S*)?$/i.test(w));
  if (at === -1) return null;
  let rest = words.slice(at + 1);
  if (rest[0] === '/') rest = rest.slice(2);
  else if (rest[0]?.startsWith('/')) rest = rest.slice(1);
  return { size: words[at].split('/')[0], family: rest.join(' '), head: words.slice(0, at) };
}

/** Font size in px, or null when it depends on something we cannot know. */
function toPx(value, parentPx) {
  const m = /^(\d+(?:\.\d+)?|\.\d+)(px|pt|rem|em|%)$/i.exec(String(value ?? '').trim());
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  if (unit === 'px') return n;
  if (unit === 'pt') return (n * 4) / 3;
  if (unit === 'rem') return n * 16;
  if (parentPx === null || parentPx === undefined) return null;
  return unit === 'em' ? n * parentPx : (n / 100) * parentPx;
}

function defaultsFromProps(script) {
  const raw = script ? attr(script, 'data-props') : undefined;
  if (raw === undefined) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {}; // validate.js reports broken JSON
  }
}

const textOf = (el) => el.children.filter((c) => c.type === 'text').map((c) => c.value).join('');

// --- a bar pinned over the bottom of the screen ---------------------------------

const BAR_NAMES = /(^|[\s_-])(tab-?bar|tabs|nav|navbar|navigation|dock|toolbar|bottom-?bar)($|[\s_-])/i;
const MAX_BAR_HEIGHT = 160;
const MAX_BAR_OFFSET = 48;
const DEFAULT_BAR_HEIGHT = 48;
// Bars looked at in one file, warned or not: each one reads its whole screen.
const MAX_BARS = 5;
const DEFAULT_SCREEN = 844;
// Their own boxes, never the end of a list.
const REPLACED = new Set(['img', 'video', 'audio', 'input', 'textarea', 'select', 'canvas', 'svg', 'iframe', 'hr', 'br']);
// What scrolls here is a field, a code sample or a table, not the screen's list.
const NOT_LISTS = new Set(['pre', 'code', 'textarea', 'select', 'table']);

/** A number of pixels ("0" included), or null. */
const length = (value) => {
  const m = /^(-?\d+(?:\.\d+)?|-?\.\d+)(px)?$/.exec(String(value ?? '').trim());
  return m && (m[2] || Number(m[1]) === 0) ? Number(m[1]) : null;
};

/** The bottom part of a margin or padding shorthand. */
const bottomOf = (value) => {
  const parts = splitOutside(value, ' ').map((p) => p.text).filter(Boolean);
  return parts[2] ?? parts[0];
};

/**
 * What the declarations say about an element's place. `reserveBottom` lists the
 * last bottom padding and margin; null in it means "cannot be known".
 */
function placement(declarations, resolveValue) {
  const box = { style: new Map() };
  const set = (prop, value) => box.style.set(prop, value);
  for (const d of declarations) {
    const resolved = resolveValue(d.value);
    const value = resolved === null || /var\(/i.test(resolved) ? null : resolved.replace(/!important\s*$/i, '').trim();
    if (d.prop === 'padding' || d.prop === 'margin') {
      set(`${d.prop}-bottom`, value === null ? null : bottomOf(value));
    } else if (d.prop === 'padding-block' || d.prop === 'margin-block') {
      const parts = value === null ? [] : value.split(/\s+/);
      set(`${d.prop.split('-')[0]}-bottom`, value === null ? null : parts[1] ?? parts[0]);
    } else if (d.prop === 'padding-block-end' || d.prop === 'margin-block-end') {
      set(`${d.prop.split('-')[0]}-bottom`, value);
    } else if (d.prop === 'inset') {
      const parts = value === null ? [] : splitOutside(value, ' ').map((p) => p.text).filter(Boolean);
      set('top', value === null ? null : parts[0]);
      set('bottom', value === null ? null : parts[2] ?? parts[0]);
    } else {
      set(d.prop, value);
    }
  }
  return box;
}

function checkBottomBars(xdc, { computed, resolveValue, warn, screen }) {
  const boxes = new Map();
  const boxOf = (el) => {
    if (!boxes.has(el)) boxes.set(el, placement(computed.get(el) ?? [], resolveValue));
    return boxes.get(el);
  };
  const isElement = (n) => n.type === 'element' && !['helmet', 'style', 'script', 'template'].includes(n.name);
  const families = new Map();
  /** Element children, looking through <sc-if>, <sc-for> and imports. */
  const childrenOf = (el) => {
    if (!families.has(el)) {
      families.set(el, el.children.filter(isElement)
        .flatMap((c) => (TRANSPARENT_TAGS.has(c.name) && c.children.some(isElement) ? childrenOf(c) : [c])));
    }
    return families.get(el);
  };
  const has = (style, prop) => style.has(prop) && style.get(prop) !== 'auto';
  const pinned = (el) => /^(absolute|fixed)$/.test(boxOf(el).style.get('position') ?? '');
  /** A pinned layer as tall as its parent: a screen's content, not an overlay. */
  const stretched = (el) => {
    const { style } = boxOf(el);
    return (has(style, 'top') && has(style, 'bottom')) || style.get('height') === '100%';
  };
  const stacking = (el) => Number(boxOf(el).style.get('z-index')) || 0;

  const tappable = (el) => {
    if (el.name === 'a' || el.name === 'button' || attr(el, 'onclick') !== undefined) return true;
    return el.children.some((c) => c.type === 'element' && c.name === 'svg');
  };
  const looksLikeBar = (el) => {
    if (el.name === 'nav') return true;
    if (['navigation', 'tablist', 'toolbar'].includes(attr(el, 'role'))) return true;
    if (['class', 'id'].some((n) => BAR_NAMES.test(attr(el, n) ?? ''))) return true;
    if (boxOf(el).style.get('display') !== 'flex' || /column/.test(boxOf(el).style.get('flex-direction') ?? '')) return false;
    let items = 0;
    for (const child of el.children.filter(isElement)) {
      // a loop of tabs counts as a full row
      if (child.name === 'sc-for') items += child.children.some((c) => isElement(c) && tappable(c)) ? 3 : 0;
      else if (tappable(child)) items++;
    }
    return items >= 3;
  };

  /** Pixels the bar covers, or null when `el` is not a bar pinned to the bottom. */
  const barCover = (el) => {
    if (!pinned(el)) return null;
    const { style } = boxOf(el);
    const offset = length(style.get('bottom'));
    if (offset === null || offset < 0 || offset > MAX_BAR_OFFSET) return null;
    if (has(style, 'top')) return null;
    const height = length(style.get('height'));
    if (height !== null && height > MAX_BAR_HEIGHT) return null;
    return looksLikeBar(el) ? (height ?? DEFAULT_BAR_HEIGHT) + offset : null;
  };

  /** A list that scrolls up and down and is tall enough to reach under the bar. */
  const scrollsUnder = (el, cover) => {
    if (NOT_LISTS.has(el.name)) return false;
    const { style } = boxOf(el);
    const both = String(style.get('overflow') ?? '').split(/\s+/).filter(Boolean);
    const y = style.get('overflow-y') ?? both[1] ?? both[0];
    if (!/^(auto|scroll)$/.test(y ?? '')) return false;
    const display = style.get('display');
    if (display === 'none' || display === 'inline-flex') return false;
    // a row that scrolls sideways
    if (display === 'flex' && !/column/.test(style.get('flex-direction') ?? '')) return false;
    if (style.get('white-space') === 'nowrap' || /column/.test(style.get('grid-auto-flow') ?? '')) return false;
    return !['height', 'max-height'].some((prop) => {
      const value = length(style.get(prop));
      return value !== null && value < (screen ?? DEFAULT_SCREEN) - cover;
    });
  };

  /** Whether the box of `el` keeps at least `need` pixels free under its content. */
  const reserves = (el, need) => {
    const { style } = boxOf(el);
    for (const prop of ['padding-bottom', 'margin-bottom']) {
      if (!style.has(prop)) continue;
      const value = style.get(prop);
      // a hole, var() or calc() may well be the room: say nothing
      if (value === null || /\(/.test(value) || length(value) >= need) return true;
    }
    if (style.has('height') && (style.get('height') === null || /calc\(/i.test(style.get('height')))) return true;
    return pinned(el) && length(style.get('bottom')) >= need;
  };
  /** An empty box of that height, at the end of something. */
  const spacer = (el, need) => !!el && !REPLACED.has(el.name) &&
    !el.children.some((c) => c.type === 'element' || c.value?.trim()) && length(boxOf(el).style.get('height')) >= need;

  /** `el`, its last child, that one's last child…: where the end of a list is. */
  const tail = (el) => {
    const out = [el];
    for (let depth = 0; depth < 3; depth++) {
      const last = childrenOf(out.at(-1)).at(-1);
      if (!last) break;
      out.push(last);
    }
    return out;
  };

  const check = (bar, cover, parent, ancestors) => {
    const siblings = childrenOf(parent);
    const others = siblings.filter((c) => c !== bar);
    const paintedOver = (c) => stacking(c) > stacking(bar) ||
      (stacking(c) === stacking(bar) && siblings.indexOf(c) > siblings.indexOf(bar));
    const content = others.filter((c) => (c.children.length || textOf(c).trim()) &&
      (!pinned(c) || (stretched(c) && !paintedOver(c))));
    if (!content.length) return;
    const above = [...ancestors, parent];
    const near = content.flatMap((c) => [c, ...childrenOf(c).flatMap((g) => [g, ...childrenOf(g)])]);
    // Content that does not scroll may well end above the bar: only the viewer
    // can see that. A list that scrolls always runs to the end of its content.
    if (![...above, ...near].some((c) => scrollsUnder(c, cover))) return;
    const ends = content.flatMap(tail);
    if ([...above, ...others, ...ends].some((c) => reserves(c, cover))) return;
    // (the list's own end: a tall empty box higher up keeps no room)
    const lasts = [others.filter((c) => !pinned(c)).at(-1), ...content.flatMap((c) => tail(c).slice(1))];
    if (lasts.some((c) => spacer(c, cover))) return;
    warn(bar.line,
      `the bottom bar (position:${boxOf(bar).style.get('position')}) covers the end of the scrolling content: nothing keeps ${cover}px free under it`,
      `give the container that scrolls (min-height:0; overflow:auto) padding-bottom:${cover + 12}px, or make the screen a flex column with that container flex:1 and the bar in the normal flow`);
  };

  let seen = 0;
  const ancestors = [];
  const visit = (parent) => {
    for (const el of childrenOf(parent)) {
      if (seen >= MAX_BARS) return;
      const cover = barCover(el);
      if (cover !== null) {
        seen++;
        check(el, cover, parent, ancestors);
        continue;
      }
      ancestors.push(parent);
      visit(el);
      ancestors.pop();
    }
  };
  visit(xdc);
}

/**
 * @param {string} source the whole .dc.html
 * @param {{path?: string, board?: {w?: number, h?: number}}} [options] `board`
 *   is the artboard's entry in canvas.json, when it has one.
 * @returns {{errors: Finding[], warnings: Finding[], assets: {ref: string, line: number}[],
 *   type: {headings: {family: string, name: string, line: number, size: number, top: boolean}[],
 *     body: Map<string, number>}}}
 *   Finding = {path, line, message, fix}. `type` is what headlineFaces() reads.
 */
export function lintArtboard(source, { path = '', board } = {}) {
  const errors = [];
  const warnings = [];
  const assets = [];
  const type = { headings: [], body: new Map() };
  const seen = new Set();
  const report = (list, line, message, fix, key = `${line}|${message}`) => {
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ path, line, message, fix });
  };
  const warn = (line, message, fix, key) => report(warnings, line, message, fix, key);

  const text = String(source ?? '');
  if (text.length > MAX_SOURCE) {
    warn(1, `the file is ${Math.round(text.length / 1024)} KB — too large for the design check`,
      'split it into smaller artboards or move data and images into separate files');
    return { errors, warnings, assets, type };
  }
  const lineAt = lineIndex(text);
  const { root, errors: markup } = parseHtml(text);

  // --- markup --------------------------------------------------------------
  // Spec §8.3 lists unclosed tags as advice; what leaves the file unusable (cut
  // off mid-way, or the runtime's own blocks left open) is an error.
  const broken = (e) => e.kind === 'unterminated' || e.kind === 'too-deep' || (e.kind === 'unclosed' && ['x-dc', 'script', 'style'].includes(e.name));
  // every kind is capped on its own: stray tags must not push out a real error
  for (const e of [...markup.filter(broken).slice(0, 100), ...markup.filter((m) => !broken(m)).slice(0, 100)]) {
    const [message, fix] = {
      unclosed: [`<${e.name}> is never closed`, `add </${e.name}> where the element ends`],
      'stray-end': [`</${e.name}> closes nothing`, 'remove it, or add the matching opening tag'],
      'self-closing': [`<${e.name}/> does not close the element in HTML`, `write <${e.name}></${e.name}>`],
      unterminated: [`unterminated ${e.name}`, 'finish the tag, quote or comment'],
      'too-deep': ['elements are nested absurdly deep', 'flatten the structure and close open tags'],
    }[e.kind];
    report(broken(e) ? errors : warnings, e.line, message, fix);
  }

  let xdc = null;
  const scripts = [];
  const styles = [];
  const elements = [];
  walk(root, (node) => {
    if (node.type !== 'element') return;
    elements.push(node);
    if (node.name === 'x-dc' && !xdc) xdc = node;
    if (node.name === 'script') scripts.push(node);
    if (node.name === 'style') styles.push(node);
  });
  for (const el of elements) {
    const bare = el.attrs.find((a) => !a.quoted);
    if (bare) warn(bare.line, `attribute ${bare.name}=${bare.value} on <${el.name}> has no quotes`, `write ${bare.name}="${bare.value}"`);
  }

  const dcScript = scripts.find((s) => s.attrs.some((a) => a.name === 'data-dc-script')) ?? null;
  if (xdc) {
    walk(xdc, (node) => {
      if (node.type === 'element' && node.name === 'script') {
        report(errors, node.line, 'a <script> is inside <x-dc>: the runtime removes scripts from the template, so it never runs',
          'keep the logic in one <script type="text/x-dc" data-dc-script> block placed after </x-dc>');
      }
    });
  }
  const props = defaultsFromProps(dcScript);
  const propNames = new Set(Object.keys(props).filter((k) => !k.startsWith('$')));
  const code = dcScript ? textOf(dcScript) : '';
  if (!dcScript && xdc) {
    warn(1, 'no <script type="text/x-dc" data-dc-script> block — the runtime cannot mount the artboard',
      'add the block with class Component extends DCLogic { renderVals() { return {}; } }');
  }

  /** `{{prop}}` replaced by its data-props default; null when anything stays unknown. */
  const resolveValue = (value) => {
    let unknown = false;
    const out = value.replace(/\{\{([^{}]*)\}\}/g, (_, inner) => {
      const name = inner.trim();
      const v = propNames.has(name) ? props[name]?.default : undefined;
      if (typeof v === 'string' || typeof v === 'number') return String(v);
      unknown = true;
      return '';
    });
    return unknown ? null : out;
  };

  // --- holes without a value ------------------------------------------------
  const vals = dcScript ? renderValsKeys(code) : null;
  if (xdc && vals?.found && !vals.unknown) {
    const check = (value, line, scope) => {
      for (const m of value.matchAll(/\{\{([^{}]*)\}\}/g)) {
        const path = m[1].trim();
        if (!DOTTED_RE.test(path)) continue; // validate.js reports expressions
        const name = path.split('.')[0];
        if (scope.has(name) || KEYWORDS.has(name) || vals.keys.has(name)) continue;
        if (vals.includesProps && propNames.has(name)) continue;
        if (propNames.has(name)) {
          warn(line, `{{${name}}} renders empty: "${name}" is in data-props but renderVals() does not return it`,
            `add ${name}: this.props.${name} ?? <default> to the object renderVals() returns`, `hole|${name}`);
        } else {
          warn(line, `{{${name}}} has no value: renderVals() does not return "${name}" and data-props does not declare it`,
            `return ${name} from renderVals() (and declare it in data-props if it is a tweak), or write the value literally`, `hole|${name}`);
        }
      }
    };
    const visit = (node, scope) => {
      for (const child of node.children) {
        if (child.type === 'text') {
          const base = child.line;
          child.value.split('\n').forEach((lineText, i) => check(lineText, base + i, scope));
          continue;
        }
        if (child.name === 'script') continue;
        for (const a of child.attrs) if (!a.name.startsWith('hint-')) check(a.value, a.line, scope);
        let inner = scope;
        if (child.name === 'sc-for') {
          inner = new Set(scope);
          inner.add(attr(child, 'as') ?? '');
          inner.add('$index');
        }
        visit(child, inner);
      }
    };
    visit(xdc, new Set());
  }

  // --- stylesheet rules ----------------------------------------------------
  const rules = [];
  let uncertainCss = false;
  for (const style of styles) {
    const css = style.children[0];
    if (!css) continue;
    const parsed = parseStylesheet(css.value);
    uncertainCss ||= parsed.uncertain;
    for (const rule of parsed.rules) {
      rules.push({
        ...rule,
        declarations: rule.declarations.map((d) => ({ ...d, line: lineAt(css.offset + d.offset) })),
      });
    }
  }
  const inlineDecls = (el) => {
    const a = el.attrs.find((x) => x.name === 'style');
    if (!a) return [];
    return parseDeclarations(a.value).map((d) => ({ ...d, line: a.line, inline: true }));
  };

  // --- font families and sizes written anywhere -----------------------------
  const families = new Map(); // primary family → first line
  const spelled = new Map(); // primary family → as first written
  const noteFamily = (value, line) => {
    const resolved = resolveValue(value);
    if (resolved === null || /var\(/i.test(resolved)) return;
    const family = primaryFamily(resolved);
    if (family && !GENERIC_FAMILIES.has(family) && !families.has(family)) {
      families.set(family, line);
      spelled.set(family, firstFamily(resolved));
    }
  };
  const smallFont = (size, line) =>
    warn(line, `font-size ${px(size)} is below ${MIN_FONT_PX}px`, `use ${MIN_FONT_PX}px or larger (body text 14–16px)`);
  const allDecls = [
    ...rules.flatMap((r) => r.declarations),
    ...elements.flatMap(inlineDecls),
  ];
  for (const d of allDecls) {
    const short = d.prop === 'font' ? fontShorthand(d.value) : null;
    if (d.prop === 'font-family') noteFamily(d.value, d.line);
    if (short?.family) noteFamily(short.family, d.line);
    const sizeText = d.prop === 'font-size' ? resolveValue(d.value) : short?.size;
    // Relative sizes need a parent; the tree walk below handles inline ones.
    const size = toPx(sizeText, null);
    if (size !== null && size > 0 && size < MIN_FONT_PX) smallFont(size, d.line);
  }
  if (families.size > MAX_FAMILIES) {
    const names = [...families.keys()];
    warn(families.get(names[MAX_FAMILIES]), `${names.length} font families (${names.join(', ')})`,
      `keep to ${MAX_FAMILIES} at most: a display face, a text face and optionally a mono`);
  }
  for (const family of PLACEHOLDERS) {
    if (families.has(family)) {
      warn(families.get(family), `font family "${spelled.get(family)}" is a placeholder from the skeleton, not a font`,
        'choose the faces (design_reference taste, section 2) and put their real names in the font link and the styles');
    }
  }

  // --- tree walk: contrast, headings, gradients, cards ----------------------
  // Rules are indexed by one key of each selector, so an element only looks at
  // rules that can match it; a work budget bounds even a hostile stylesheet.
  const bucket = new Map(); // "#id" | ".class" | "tag" | "*" → [{selector, rule, at}]
  rules.forEach((rule, at) => {
    for (const selector of rule.selectors) {
      const key = selector.ids.length ? `#${selector.ids[0]}`
        : selector.classes.length ? `.${selector.classes[0]}` : selector.tag ?? '*';
      if (!bucket.has(key)) bucket.set(key, []);
      bucket.get(key).push({ selector, rule, at });
    }
  });
  let work = 0;
  const cascade = (el) => {
    const classes = new Set((attr(el, 'class') ?? '').split(/\s+/).filter(Boolean));
    const id = attr(el, 'id');
    const keys = ['*', el.name, ...(id === undefined ? [] : [`#${id}`]), ...[...classes].map((c) => `.${c}`)];
    const best = new Map(); // rule position → {rule, specificity}
    for (const key of keys) {
      for (const { selector, rule, at } of bucket.get(key) ?? []) {
        if (++work > MAX_CASCADE_WORK) return [];
        if (selector.tag && selector.tag !== el.name) continue;
        if (!selector.classes.every((c) => classes.has(c)) || !selector.ids.every((i) => i === id)) continue;
        if (!(best.get(at)?.specificity >= selector.specificity)) best.set(at, { rule, specificity: selector.specificity });
      }
    }
    const found = [];
    let order = 0;
    for (const at of [...best.keys()].sort((a, b) => a - b)) {
      const { rule, specificity } = best.get(at);
      for (const d of rule.declarations) {
        if (d.value.length > MAX_VALUE) continue;
        // every element re-reads the value: its length is part of the work
        work += 1 + (d.value.length >> 6);
        if (work > MAX_CASCADE_WORK) return [];
        found.push({ ...d, weight: specificity, order: order++ });
      }
    }
    for (const d of inlineDecls(el)) found.push({ ...d, weight: 1000, order: order++ });
    return found.sort((a, b) => Number(a.important) - Number(b.important) || a.weight - b.weight || a.order - b.order);
  };

  const computed = new WeakMap(); // element → its cascaded declarations
  const styleOf = (el, parent, depth) => {
    const next = { ...parent, ownColor: false, ownBg: false, opacityHere: 1, positionedHere: false };
    const heading = /^h([1-4])$/.exec(el.name);
    // what sits inside a heading is heading text too
    if (heading && heading[1] <= 3) next.level = Number(heading[1]);
    if (heading) {
      next.fontSize = parent.fontSize === null ? null : parent.fontSize * [2, 1.5, 1.17, 1][heading[1] - 1];
      next.weight = 700;
    }
    if (el.name === 'b' || el.name === 'strong') next.weight = 700;
    const own = new Map();
    let bgColor; // undefined = not set here; null = unknown
    let bgImage = false;
    let bgImageValue = null;
    const declarations = cascade(el);
    computed.set(el, declarations);
    for (const d of declarations) {
      const raw = d.value;
      const value = resolveValue(raw);
      own.set(d.prop, { value: value ?? raw, line: d.line });
      const lower = value === null ? null : value.trim().toLowerCase();
      if (d.prop === 'color') {
        if (lower === 'inherit' || lower === 'currentcolor') continue;
        next.color = { value: lower === null ? null : parseColor(lower), set: true };
        next.ownColor = true;
      } else if (d.prop === 'background-color') {
        bgColor = lower === null ? null : parseColor(lower);
      } else if (d.prop === 'background' || d.prop === 'background-image') {
        if (/gradient\(/i.test(raw)) bgImageValue = { value: raw, line: d.line };
        else bgImageValue = null;
        if (lower === null) {
          bgColor = null;
          bgImage = false;
        } else if (/(gradient|url|image-set|image)\(/.test(lower)) {
          bgImage = true;
        } else if (lower === 'none' || lower === 'transparent') {
          bgImage = false;
          if (d.prop === 'background') bgColor = undefined;
        } else if (d.prop === 'background') {
          bgImage = false;
          const colors = splitOutside(lower, ' ').map((p) => parseColor(p.text)).filter(Boolean);
          bgColor = colors.length ? colors[0] : /var\(/.test(lower) ? null : undefined;
        }
      } else if (d.prop === 'font-size' || d.prop === 'font') {
        const short = d.prop === 'font' ? fontShorthand(raw) : null;
        const sizeText = d.prop === 'font' ? short?.size : value;
        if (sizeText !== undefined) {
          next.fontSize = toPx(sizeText, parent.fontSize);
          if (d.inline && next.fontSize !== null && /(em|%)\s*$/.test(String(sizeText)) && next.fontSize > 0 && next.fontSize < MIN_FONT_PX) {
            smallFont(next.fontSize, d.line);
          }
        }
        if (short) {
          if (short.family) next.family = resolveValue(short.family) === null ? 'unknown' : primaryFamily(resolveValue(short.family));
          if (short.head.some((w) => /^(bold|bolder|[6-9]00)$/i.test(w))) next.weight = 700;
        }
      } else if (d.prop === 'font-family') {
        if (lower !== 'inherit') next.family = value === null || /var\(/.test(lower) ? 'unknown' : primaryFamily(value);
      } else if (d.prop === 'font-weight') {
        next.weight = /^(bold|bolder)$/.test(lower ?? '') ? 700 : parseInt(lower, 10) || 400;
      } else if (d.prop === 'opacity') {
        const n = lower === null ? NaN : parseFloat(lower) / (lower.endsWith('%') ? 100 : 1);
        next.opacityHere = Number.isNaN(n) ? 1 : Math.max(0, Math.min(1, n));
      } else if (d.prop === 'position') {
        next.positionedHere = lower === 'absolute' || lower === 'fixed';
      } else if (d.prop === 'display' && lower === 'none') {
        next.hidden = true;
      }
    }
    next.opacity = parent.opacity * next.opacityHere;
    if (next.positionedHere) next.floating = true;
    if (bgImage || bgColor === null) {
      next.bg = { value: null, set: true };
      next.ownBg = true;
      next.floating = false;
    } else if (bgColor && bgColor.a > 0) {
      let value = null;
      if (bgColor.a >= 1) value = bgColor;
      else if (parent.bg.value) value = blend(bgColor, parent.bg.value);
      // A faded box with its own background: the mix is not worth guessing.
      next.bg = { value: next.opacityHere < 1 ? null : value, set: true };
      next.ownBg = true;
      next.floating = false;
    }
    if (FORM_CONTROLS.has(el.name) && !(next.ownBg && next.ownColor)) next.unsure = true;
    if (el.name === 'a' && !next.ownColor) next.unsure = true;
    else if (el.name === 'a') next.unsure = parent.unsure;
    if (attr(el, 'aria-hidden') === 'true') next.hidden = true;

    checkGradient(el, own, bgImageValue, depth);
    checkCard(own);
    return next;
  };

  function dimension(own, prop) {
    const m = /^(\d+(?:\.\d+)?|\.\d+)px$/.exec(String(own.get(prop)?.value ?? '').trim());
    return m ? parseFloat(m[1]) : null;
  }

  function checkGradient(el, own, image, depth) {
    if (!image || !/(?<!repeating-)linear-gradient\(/i.test(image.value)) return;
    const width = dimension(own, 'width');
    const height = dimension(own, 'height');
    const small = (width !== null && width < 120) || (height !== null && height < 120);
    const page = ['html', 'body', 'x-dc'].includes(el.name);
    const sized = width !== null && height !== null && width >= 400 && height >= 300;
    const tall = ['height', 'min-height'].some((p) => /100(vh|%)/.test(own.get(p)?.value ?? ''));
    if (page || sized || (!small && (depth <= 1 || tall))) {
      warn(image.line, 'linear-gradient on a large background (a gradient wash)',
        'use one flat ground color; spend the accent on type, a rule or one solid block', `gradient|${image.line}`);
    }
  }

  function checkCard(own) {
    const side = ['border-left', 'border-inline-start'].find((p) => own.has(p)) ??
      ['border-left-width', 'border-inline-start-width'].find((p) => own.has(p));
    if (!side) return;
    const { value, line } = own.get(side);
    const width = /(?:^|\s)(\d+(?:\.\d+)?|\.\d+)px(?=\s|$)/.exec(value);
    if (!width || parseFloat(width[1]) < 2 || /\b(none|transparent)\b/.test(value)) return;
    const framed = ['border', 'border-top', 'border-right', 'border-bottom']
      .some((p) => own.has(p) && !/^(0|none)\b/.test(String(own.get(p).value)));
    const card = [...own.keys()].some((p) => /^(background|padding|border-radius|box-shadow)/.test(p));
    if (!framed && card) {
      warn(line, 'card with an accent left border (a stock "AI card" trope)',
        'separate with space, a full hairline border or a background tint instead', `card|${line}`);
    }
  }

  const checkText = (el, style) => {
    const written = textOf(el).trim();
    if (style.hidden || !written) return;
    const isHeading = !!style.level || (style.fontSize ?? 0) >= HEADING_PX;
    if (isHeading) {
      type.headings.push({
        family: style.family, name: spelled.get(style.family) ?? style.family, line: el.line,
        size: style.fontSize ?? 0, top: style.level === 1,
      });
    } else type.body.set(style.family, (type.body.get(style.family) ?? 0) + written.length);
    const { color, bg, fontSize } = style;
    if (style.unsure || (style.floating && !style.ownBg) || !color.value || !bg.value) return;
    if (!color.set && !bg.set) return;
    if (uncertainCss && !(color.set && bg.set)) return;
    const large = fontSize !== null && (fontSize >= 24 || (fontSize >= 18.66 && style.weight >= 700));
    const needed = large ? 3 : 4.5;
    const painted = blend(color.value, bg.value, color.value.a * style.opacity);
    const ratio = contrastRatio(painted, bg.value);
    if (ratio >= needed) return;
    warn(el.line,
      `contrast ${ratio.toFixed(2)}:1 for text ${toHex(painted)} on ${toHex(bg.value)} is below ${needed}:1`,
      `darken the text or lighten the background (or the reverse) until it reaches ${needed}:1`,
      `contrast|${toHex(painted)}|${toHex(bg.value)}|${needed}`);
  };

  if (xdc) {
    let base = {
      color: { value: { r: 0, g: 0, b: 0, a: 1 }, set: false },
      bg: { value: { r: 255, g: 255, b: 255, a: 1 }, set: false },
      fontSize: 16,
      weight: 400,
      family: null,
      opacity: 1,
      unsure: false,
      floating: false,
      hidden: false,
    };
    // The page shell paints under <x-dc>: html and body rules and inline styles.
    for (const name of ['html', 'body']) {
      const el = elements.find((e) => e.name === name) ?? { name, attrs: [], children: [], line: 1 };
      base = styleOf(el, base, 0);
    }
    const visit = (node, style, depth) => {
      for (const child of node.children) {
        if (work > MAX_CASCADE_WORK) return;
        if (child.type !== 'element') continue;
        if (['helmet', 'style', 'script', 'svg', 'template'].includes(child.name)) continue;
        if (TRANSPARENT_TAGS.has(child.name)) {
          // Text directly inside a loop or branch belongs to the parent style.
          checkText(child, style);
          visit(child, style, depth);
          continue;
        }
        const next = styleOf(child, style, depth);
        checkText(child, next);
        visit(child, next, depth + 1);
      }
    };
    checkText(xdc, base);
    visit(xdc, base, 0);
    if (work > MAX_CASCADE_WORK) {
      warn(1, 'too many elements and style rules to check contrast and style for all of them',
        'simplify the stylesheet or split the artboard');
    }
  }

  const plain = (h) => h.family === null || PLAIN_FAMILIES.has(h.family);
  if (type.headings.length && type.headings.every(plain)) {
    warn(type.headings[0].line, 'headings use only a system or Inter stack — no expressive display face',
      'set headings in a face chosen for the subject (a Google Fonts <link> in <head> or <helmet>): pick it from the matching group in the taste page (design_reference taste) section 2');
  }

  // --- sc-if used as if it had an else ---------------------------------------
  const twinBranches = (node) => {
    if (node.type !== 'element') return;
    let previous = null; // the value of the <sc-if> right before this child
    for (const child of node.children) {
      if (child.type === 'text' && !child.value.trim()) continue;
      let value = null;
      if (child.type === 'element' && child.name === 'sc-if') {
        // trimmed by hand: spaces matched on both sides of the name would backtrack
        value = String(attr(child, 'value') ?? '').replace(/\{\{([^{}]*)\}\}/g, (_, inner) => `{{${inner.trim()}}}`).trim() || null;
        if (value !== null && value === previous) {
          warn(child.line,
            `two neighbouring <sc-if> have the same value ${value.slice(0, 60)}: <sc-if> has no else, so both show or both hide`,
            'for the else branch return a second boolean from renderVals() (showEmpty: !done) and use it in the second <sc-if>, or pick the content with a ternary in renderVals(); if both belong to one branch, merge them');
        }
      }
      previous = value;
    }
  };
  if (xdc) {
    twinBranches(xdc);
    walk(xdc, twinBranches);
  }

  // --- a bar pinned over the bottom of the screen -----------------------------
  const preview = props.$preview;
  if (xdc && work <= MAX_CASCADE_WORK) {
    checkBottomBars(xdc, { computed, resolveValue, warn, screen: board?.h ?? preview?.height });
  }

  // --- emoji ----------------------------------------------------------------
  const emoji = [];
  const findEmoji = (value, line) => {
    for (const m of String(value).matchAll(EMOJI_RE)) emoji.push({ char: m[0], line });
  };
  if (xdc) {
    walk(xdc, (node) => {
      if (node.type === 'text') findEmoji(node.value, node.line);
      else if (node.name === 'script' || node.name === 'style') return false;
      else for (const a of node.attrs) if (['alt', 'title', 'aria-label', 'placeholder'].includes(a.name)) findEmoji(a.value, a.line);
      return true;
    });
  }
  if (dcScript) {
    const at = dcScript.children[0]?.offset ?? dcScript.offset;
    for (const t of tokenize(code)) if (t.t === 'str' || t.t === 'tpl') findEmoji(t.v, lineAt(at + t.pos));
    for (const def of Object.values(props)) if (typeof def?.default === 'string') findEmoji(def.default, dcScript.line);
  }
  if (emoji.length) {
    warn(emoji[0].line, `emoji ${emoji[0].char} in text${emoji.length > 1 ? ` (${emoji.length} in this file)` : ''}`,
      'use words or an inline stroke <svg> icon', 'emoji');
  }

  // --- behaviour ------------------------------------------------------------
  const GLOBAL_KEY_RE = /(?:\b(?:window|document|globalThis|document\.body)\s*\.\s*addEventListener|(?<![.\w$])addEventListener)\s*\(\s*['"`]key(?:down|up|press)|\b(?:window|document)\s*\.\s*onkey(?:down|up|press)\s*=/;
  for (const script of scripts) {
    const body = textOf(script);
    const hit = GLOBAL_KEY_RE.exec(body);
    if (hit && !/activeElement|\.target\b|isContentEditable|\.closest\s*\(|hasFocus|tagName/.test(body)) {
      const at = script.children[0]?.offset ?? script.offset;
      warn(lineAt(at + hit.index), 'global keydown handler without a focus check steals keys from the viewer and from inputs',
        'ignore the event when event.target is an input, or put onKeyDown on the element itself');
    }
  }

  // --- assets ---------------------------------------------------------------
  const reference = (raw, line) => {
    const ref = String(raw ?? '').trim();
    if (!ref || ref.startsWith('#') || ref.includes('{{') || /^data:/i.test(ref)) return;
    if (EXTERNAL_RE.test(ref)) {
      if (!FONT_HOSTS_RE.test(ref)) {
        warn(line, `external resource ${ref.slice(0, 80)} — artboards load only local files and Google Fonts`,
          'save the file into the canvas folder and reference it by its relative path');
      }
      return;
    }
    if (/(^|\/)support\.js$/.test(ref)) return;
    assets.push({ ref, line });
  };
  const cssUrls = (css, line) => {
    for (const m of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^()'"\s]+))\s*\)/gi)) {
      reference(m[1] ?? m[2] ?? m[3], line(m.index));
    }
  };
  for (const el of elements) {
    if (['img', 'video', 'audio', 'source', 'image'].includes(el.name)) {
      for (const a of el.attrs) if (['src', 'poster', 'href', 'xlink:href'].includes(a.name)) reference(a.value, a.line);
    }
    if (el.name === 'link' && /stylesheet|icon|preload/i.test(attr(el, 'rel') ?? '')) reference(attr(el, 'href'), el.line);
    const style = el.attrs.find((a) => a.name === 'style');
    if (style) cssUrls(style.value, () => style.line);
  }
  for (const style of styles) {
    const css = style.children[0];
    if (css) cssUrls(css.value, (i) => lineAt(css.offset + i));
  }

  // --- frame size ------------------------------------------------------------
  if (preview && board && Number.isFinite(board.w) && Number.isFinite(board.h)) {
    if (preview.width !== board.w || preview.height !== board.h) {
      warn(dcScript.line,
        `$preview is ${preview.width}×${preview.height} but the boards entry in canvas.json is ${board.w}×${board.h}`,
        'make $preview {width, height} and the entry w, h the same');
    }
  }

  const byLine = (a, b) => a.line - b.line;
  return { errors: errors.sort(byLine), warnings: warnings.sort(byLine), assets, type };
}

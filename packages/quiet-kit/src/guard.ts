import { readFileSync } from "node:fs"
import postcss from "postcss"

// The Quiet guard: finds what a screen must not contain, by parsing instead of reading line by line.
//
// CSS goes through PostCSS, so a one-line rule (`.a { padding: 4px }`), a multi-line value or a rule inside an at-rule is
// checked like any other. TSX/JSX is read as one text (comments masked, line numbers kept): multi-line tags, `style={{ ... }}`
// objects and `<Dynamic component="button">` are found as a whole, not by a line at a time.
//
// A real exception is a `kit-allow: <reason>` comment (the reason is required). It covers one thing:
//   - TSX: a comment on the hit's own line, or a comment-only line (or block of them) directly above it. A comment that trails
//     code on the line above does not reach down: it belongs to that line.
//   - CSS: a comment on its own line covers the next declaration, or the next rule's head and what sits on that line (a one-line
//     rule); a comment that trails a declaration covers that declaration, and one after a `}` covers that rule and its last
//     declaration on the same line.
// Every hit's `rule` starts with a short id, a colon, and the explanation: `raw-px: ...`.

export type Hit = { file: string; line: number; rule: string; text: string }

const MARK = /kit-allow:\s*(?!\*\/)\S/

/** A line that is only a comment (`// ...`, `/* ... *\/`, `{/* ... *\/}`, or the inside of a block comment). */
const COMMENT_ONLY = /^\s*(?:\{\s*)?(?:\/\*|\/\/|\*)/

/** A `kit-allow: <reason>` on this line (1-based), or on the comment-only lines directly above it. */
export function allowedAt(lines: string[], line: number) {
  if (MARK.test(lines[line - 1] ?? "")) return true

  for (let above = line - 2; above >= 0 && COMMENT_ONLY.test(lines[above] ?? ""); above--) if (MARK.test(lines[above] ?? "")) return true

  return false
}

/** The same with a zero-based index. */
export const allowed = (lines: string[], index: number) => allowedAt(lines, index + 1)

const CONTROLS = new Set(["button", "input", "select", "textarea"])

// -- measures ---------------------------------------------------------------------------------------------------------

/**
 * Properties whose value must come from the scale: space, type size and line, radius, offsets. `font` is the shorthand with a size.
 * Not covered, on purpose: the `border` and `outline` shorthands (a hairline), `transition` and `animation` (time, not space),
 * `background-size`, `aspect-ratio`, `filter` and `backdrop-filter` blurs, and values in `%`, `vw`, `vh` or `ch` (they scale
 * with their container or the window, not with the kit's px scale).
 */
const SCALED_PROP = /^(margin(-[a-z]+)*|padding(-[a-z]+)*|gap|row-gap|column-gap|font-size|font|line-height|letter-spacing|border(-[a-z]+)*-radius|inset(-[a-z]+)*|top|right|bottom|left)$/

/**
 * Sizes and drawing measures: a literal width or height (a floor or a cap too), a grid track, a basis, a translate, a shadow, a
 * border or outline width is the kit's job. Up to 2px is a hairline (a divider, a ring, a 1px border box), not a measure.
 */
const SIZE_PROP = /^((min-|max-)?(width|height)|flex-basis|grid-template(-columns|-rows)?|transform|translate|box-shadow|border(-[a-z]+)*-width|outline-width|outline-offset)$/

/** Inline `style` is stricter: any of the above, plus min and max sizes, is a measure by its key alone. */
const INLINE_MEASURE_PROP = /^(margin(-[a-z]+)*|padding(-[a-z]+)*|gap|row-gap|column-gap|font-size|font|border(-[a-z]+)*-radius|inset(-[a-z]+)*|top|right|bottom|left|(min-|max-)?(width|height))$/

const NUMBER_UNIT = /(?<![\w.])-?(\d*\.?\d+)(px|rem|em|pt)(?![\w-])/g

/** Removes `var(...)` (with nesting), strings and `url(...)`, so what is left is what the author wrote as a literal. */
function stripVars(value: string) {
  let out = ""
  let index = 0

  while (index < value.length) {
    const rest = value.slice(index)
    const call = /^(var|url)\(/i.exec(rest)

    if (call) {
      let depth = 0
      let end = index + call[0].length - 1

      for (; end < value.length; end++) {
        if (value[end] === "(") depth++
        else if (value[end] === ")" && --depth === 0) break
      }

      out += " "
      index = end + 1
      continue
    }

    const quote = value[index]

    if (quote === '"' || quote === "'") {
      const end = value.indexOf(quote, index + 1)

      out += " "
      index = end === -1 ? value.length : end + 1
      continue
    }

    out += value[index]
    index++
  }

  return out
}

/** Literal lengths in a value, outside `var()`: `[{ n: 12, unit: "px" }]`. Zero is not a measure. */
function lengths(value: string) {
  const found: { n: number; unit: string }[] = []

  for (const match of stripVars(value).matchAll(NUMBER_UNIT)) {
    const n = Math.abs(Number.parseFloat(match[1] ?? "0"))

    if (n !== 0) found.push({ n, unit: match[2] ?? "px" })
  }

  return found
}

const raw = (value: string) => lengths(value).map((l) => `${l.n}${l.unit}`).join(" ")

// -- CSS --------------------------------------------------------------------------------------------------------------

/** Replaces strings, `[...]`, escapes and the arguments of pseudo-classes, keeping the arguments of `:is`/`:where`. */
function cleanSelector(selector: string) {
  let out = ""
  let index = 0

  const skipPair = (open: string, close: string) => {
    let depth = 0

    for (; index < selector.length; index++) {
      const char = selector[index]

      if (char === "\\") index++
      else if (char === '"' || char === "'") {
        const end = selector.indexOf(char, index + 1)

        index = end === -1 ? selector.length : end
      } else if (char === open) depth++
      else if (char === close && --depth === 0) break
    }

    index++
  }

  while (index < selector.length) {
    const char = selector[index]

    if (char === "\\") {
      out += "_"
      index += 2
    } else if (char === '"' || char === "'") {
      const end = selector.indexOf(char, index + 1)

      out += "_"
      index = end === -1 ? selector.length : end + 1
    } else if (char === "[") {
      skipPair("[", "]")
    } else if (char === ":") {
      const name = /^:+([\w-]+)/.exec(selector.slice(index))

      index += name ? name[0].length : 1

      if (selector[index] !== "(") {
        out += " "
        continue
      }

      const start = index

      skipPair("(", ")")

      const flat = /^(-[a-z]+-)?(is|where|matches|any)$/i.test(name?.[1] ?? "")

      out += flat ? ` ${cleanSelector(selector.slice(start + 1, index - 1))} ` : " "
    } else {
      out += char
      index++
    }
  }

  return out
}

/** The element types a selector styles (the leading identifier of every compound: `a > button.x`, `input:focus`). */
export function selectorTypes(selector: string) {
  const types: string[] = []

  for (const compound of cleanSelector(selector).split(/[\s>+~,]+/)) {
    const type = /^(?:[\w-]+\|)?([A-Za-z][\w-]*)/.exec(compound)?.[1]?.toLowerCase()

    if (type) types.push(type)
  }

  return types
}

const clip = (text: string) => (text.length > 160 ? `${text.slice(0, 157)}...` : text)

export function cssHits(file: string, text: string): Hit[] {
  const lines = text.split("\n")
  const hits: Hit[] = []

  const add = (line: number, rule: string) => hits.push({ file, line, rule, text: clip((lines[line - 1] ?? "").trim()) })

  let root: postcss.Root

  try {
    root = postcss.parse(text, { from: file })
  } catch (error) {
    // SAFETY: `postcss.parse` throws a `CssSyntaxError`, which carries `reason`, `line` and the `Error` message; each is read as optional.
    const failure = error as { reason?: string; message?: string; line?: number }

    hits.push({ file, line: failure.line ?? 1, rule: `css-parse: ${failure.reason ?? failure.message ?? "the CSS does not parse"}`, text: clip((lines[(failure.line ?? 1) - 1] ?? "").trim()) })

    return hits
  }

  // Which nodes a `kit-allow: <reason>` comment covers (see the header).
  const covered = new Set<postcss.ChildNode>()
  const coveredDecls = new Set<postcss.Declaration>()

  const startLine = (node: postcss.ChildNode) => node.source?.start?.line ?? 1
  const endLine = (node: postcss.ChildNode) => node.source?.end?.line ?? startLine(node)

  root.walkComments((comment) => {
    if (!MARK.test(comment.text)) return

    const parent = comment.parent
    const siblings = parent?.nodes ?? []
    const at = siblings.indexOf(comment)
    const before = siblings.slice(0, at).reverse().find((node) => node.type !== "comment")
    const own = !before || endLine(before) < startLine(comment)

    if (!own && before) {
      covered.add(before)

      if (before.type === "rule") {
        const last = [...(before.nodes ?? [])].reverse().find((node) => node.type === "decl")

        if (last && last.type === "decl" && endLine(last) === startLine(comment)) coveredDecls.add(last)
      }

      return
    }

    const next = siblings.slice(at + 1).find((node) => node.type !== "comment")

    if (!next) return

    covered.add(next)

    if (next.type === "rule") for (const node of next.nodes ?? []) if (node.type === "decl" && startLine(node) === startLine(next)) coveredDecls.add(node)
  })

  const isCovered = (node: postcss.ChildNode) => covered.has(node) || (node.type === "decl" && coveredDecls.has(node))

  root.walkDecls((decl) => {
    const prop = decl.prop.toLowerCase()
    const line = decl.source?.start?.line ?? 1

    if (prop.startsWith("--") || isCovered(decl)) return

    if (SCALED_PROP.test(prop)) {
      const found = lengths(decl.value)

      if (found.length) add(line, `raw-px: ${prop} uses ${raw(decl.value)}: use a kit token (var(--qk-s-*), --qk-text-*, --qk-radius-*)`)
    } else if (SIZE_PROP.test(prop)) {
      // A hairline (a divider, a 1px border box) is a drawing detail, not a measure.
      const found = lengths(decl.value).filter((l) => !(l.unit === "px" && l.n <= 2))

      if (found.length) add(line, `raw-px: ${prop} uses ${raw(decl.value)}: size with a kit control, layout or token (var(--qk-control-*), var(--qk-measure-*)); px up to 2 is a hairline`)
    }
  })

  root.walkRules((rule) => {
    const parent = rule.parent

    // SAFETY: `parent.type === "atrule"` is checked first in this condition, so the parent is an `AtRule` node.
    if (parent?.type === "atrule" && /keyframes$/i.test((parent as postcss.AtRule).name)) return

    if (isCovered(rule)) return

    const line = rule.source?.start?.line ?? 1
    const controls = selectorTypes(rule.selector).filter((type) => CONTROLS.has(type))

    if (controls.length) add(line, `css-control: a screen styles ${controls[0]}: use the kit's Button, TextField, Select, Toggle`)

    if (/\.qs-[A-Za-z]/.test(rule.selector.replace(/\[[^\]]*\]/g, ""))) add(line, "qs-class: the old `qs-` vocabulary: use the kit")
  })

  return hits
}

// -- TSX / JSX --------------------------------------------------------------------------------------------------------

/** Blanks out comments (keeping every newline and every offset) so a commented-out `<button>` is not a hit. */
function maskComments(text: string) {
  const out = text.split("")
  let index = 0

  const blank = (from: number, to: number) => {
    for (let i = from; i < to; i++) if (out[i] !== "\n") out[i] = " "
  }

  while (index < text.length) {
    const char = text[index]
    const next = text[index + 1]

    if (char === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2)
      const stop = end === -1 ? text.length : end + 2

      blank(index, stop)
      index = stop
    } else if (char === "/" && next === "/" && text[index - 1] !== ":") {
      const end = text.indexOf("\n", index)
      const stop = end === -1 ? text.length : end

      blank(index, stop)
      index = stop
    } else if (char === '"' || char === "'") {
      // A JS string does not run over a line; this also keeps a stray apostrophe in JSX text from eating the rest of the file.
      let end = index + 1

      while (end < text.length && text[end] !== char && text[end] !== "\n") end += text[end] === "\\" ? 2 : 1

      index = end + 1
    } else if (char === "`") index = skipTemplate(text, index) + 1
    else index++
  }

  return out.join("")
}

/** Index of the bracket that closes the one at `open`, skipping strings and template substitutions; -1 if it never closes. */
function match(text: string, open: number): number {
  const pairs = new Map([
    ["{", "}"],
    ["(", ")"],
    ["[", "]"],
  ])

  const stack: string[] = []

  for (let index = open; index < text.length; index++) {
    const char = text[index]!

    const closer = pairs.get(char)

    if (closer) stack.push(closer)
    else if (char === stack[stack.length - 1]) {
      stack.pop()

      if (!stack.length) return index
    } else if (char === '"' || char === "'") {
      let end = index + 1

      while (end < text.length && text[end] !== char && text[end] !== "\n") end += text[end] === "\\" ? 2 : 1

      index = end
    } else if (char === "`") {
      index = skipTemplate(text, index)
    }
  }

  return -1
}

/** Index of the closing backtick of a template literal that starts at `start`. */
function skipTemplate(text: string, start: number) {
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") index++
    else if (text[index] === "`") return index
    else if (text[index] === "$" && text[index + 1] === "{") {
      const end = match(text, index + 1)

      if (end === -1) return text.length

      index = end
    }
  }

  return text.length
}

/** End of the JSX tag that starts at `start` (`<`): the first `>` outside braces and attribute strings. */
function tagEnd(text: string, start: number) {
  for (let index = start + 1; index < text.length; index++) {
    const char = text[index]

    if (char === "{") {
      const end = match(text, index)

      if (end === -1) return text.length

      index = end
    } else if (char === '"' || char === "'") {
      const end = text.indexOf(char, index + 1)

      if (end === -1) return text.length

      index = end
    } else if (char === ">") return index
  }

  return text.length
}

/** Splits at commas that are not inside brackets, strings or templates; keeps each piece's offset. */
function splitTop(text: string) {
  const parts: { text: string; start: number }[] = []
  let from = 0

  for (let index = 0; index <= text.length; index++) {
    const char = text[index]

    if (index === text.length || char === ",") {
      parts.push({ text: text.slice(from, index), start: from })
      from = index + 1
    } else if (char === "{" || char === "(" || char === "[") {
      const end = match(text, index)

      if (end === -1) break

      index = end
    } else if (char === '"' || char === "'") {
      let end = index + 1

      while (end < text.length && text[end] !== char) end += text[end] === "\\" ? 2 : 1

      index = end
    } else if (char === "`") index = skipTemplate(text, index)
  }

  return parts
}

const kebab = (key: string) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

/** A value in an inline style that carries a measure: a literal `12px`, or a substitution followed by a unit: `${n}px`. */
function inlineMeasure(value: string) {
  if (/\$\{[^}]*\}\s*(px|rem|em)(?![\w-])/.test(value)) return true

  // The value is source text, so its strings are the value: read them, unlike a CSS value where `var()` is stripped.
  for (const found of value.replace(/\$\{[^}]*\}/g, " ").matchAll(NUMBER_UNIT)) if (Number.parseFloat(found[1] ?? "0") !== 0) return true

  return false
}

type Style = { index: number; reason: string }

/** What is wrong with one `style` attribute whose value starts at `at` (right after `=`); `index` is where in the text. */
function styleProblems(text: string, at: number): Style[] {
  const first = text[at]

  if (first === '"' || first === "'") {
    const end = text.indexOf(first, at + 1)

    return declarations(text.slice(at + 1, end === -1 ? text.length : end), at + 1)
  }

  if (first !== "{") return [{ index: at, reason: "opaque-style: write the style as an object literal or use the kit" }]

  const close = match(text, at)

  if (close === -1) return [{ index: at, reason: "opaque-style: the expression does not close" }]

  const inner = text.slice(at + 1, close)
  const body = inner.trim()
  const offset = at + 1 + (inner.length - inner.trimStart().length)

  if (body.startsWith("{") && match(body, 0) === body.length - 1) return objectKeys(body.slice(1, -1), offset + 1)

  // `style={"width: 1px"}`: a string is a list of declarations.
  if ((body.startsWith('"') || body.startsWith("'")) && body.indexOf(body[0]!, 1) === body.length - 1) return declarations(body.slice(1, -1), offset + 1)

  if (body.startsWith("`") && skipTemplate(body, 0) === body.length - 1) return declarations(body.slice(1, -1), offset + 1)

  return [{ index: offset, reason: "opaque-style: the guard cannot read it, write an object literal or use the kit" }]
}

/** `width: 12px; color: red`: the declarations of a style string. */
function declarations(source: string, start: number): Style[] {
  const out: Style[] = []
  let at = 0

  for (const piece of source.split(";")) {
    const colon = piece.indexOf(":")
    const index = start + at + (piece.length - piece.trimStart().length)

    at += piece.length + 1

    if (colon === -1) continue

    const prop = piece.slice(0, colon).trim().toLowerCase()
    const value = piece.slice(colon + 1)

    if (prop.startsWith("--") || prop === "font-family") continue

    if (INLINE_MEASURE_PROP.test(prop)) out.push({ index, reason: `inline-style: ${prop} in a style attribute: space with Stack/Inline gap, Section, Row, or a kit token` })
    else if (inlineMeasure(value)) out.push({ index, reason: `inline-style: ${prop} carries a px/rem/em size: use a kit token` })
  }

  return out
}

/** The keys of an object literal (the inside of `{ ... }`, starting at `start` in the text). */
function objectKeys(source: string, start: number): Style[] {
  const out: Style[] = []

  for (const part of splitTop(source)) {
    const entry = part.text.trim()

    if (!entry) continue

    const index = start + part.start + (part.text.length - part.text.trimStart().length)

    if (entry.startsWith("...")) {
      out.push({ index, reason: "opaque-style: a spread hides the keys, list them or use the kit" })
      continue
    }

    const parsed = /^(?:"([^"]*)"|'([^']*)'|([\w$]+))\s*(?::([\s\S]*))?$/.exec(entry)

    if (!parsed) {
      out.push({ index, reason: "opaque-style: a computed or unreadable key, list it plainly or use the kit" })
      continue
    }

    const key = kebab(parsed[1] ?? parsed[2] ?? parsed[3] ?? "").toLowerCase()
    const value = parsed[4] ?? ""

    if (key.startsWith("--") || key === "font-family") continue

    if (INLINE_MEASURE_PROP.test(key)) out.push({ index, reason: `inline-style: ${key} in a style object: space with Stack/Inline gap, Section, Row, or a kit token` })
    else if (inlineMeasure(value)) out.push({ index, reason: `inline-style: ${key} carries a px/rem/em size: use a kit token` })
  }

  return out
}

export function tsxHits(file: string, text: string): Hit[] {
  const lines = text.split("\n")
  const masked = maskComments(text)
  const starts = [0]

  for (let i = 0; i < masked.length; i++) if (masked[i] === "\n") starts.push(i + 1)

  const lineOf = (index: number) => {
    let low = 0
    let high = starts.length - 1

    while (low < high) {
      const mid = (low + high + 1) >> 1

      if (starts[mid]! <= index) low = mid
      else high = mid - 1
    }

    return low + 1
  }

  const seen = new Set<string>()
  const hits: Hit[] = []

  const add = (index: number, rule: string, extraLines: number[] = []) => {
    const line = lineOf(index)
    const key = `${line}:${rule}`

    if (seen.has(key) || allowedAt(lines, line) || extraLines.some((extra) => allowedAt(lines, extra))) return

    seen.add(key)
    hits.push({ file, line, rule, text: clip((lines[line - 1] ?? "").trim()) })
  }

  const handMade = "a hand-made control: use the kit's Button, TextField, SecretField, Toggle, Checkbox, Select, Segmented"

  // A raw element, multi-line tags included: the match is the opening `<button`, wherever the tag goes on from there.
  for (const found of masked.matchAll(/(?<![\w$)\]])<(button|input|select|textarea)(?![\w.:-])/g)) add(found.index, `raw-control: ${handMade}`)

  // `<Dynamic component="button">`, `component={"button"}`, `component={'input'}`.
  for (const found of masked.matchAll(/<Dynamic(?![\w.])/g)) {
    const end = tagEnd(masked, found.index)
    const tag = masked.slice(found.index, end)

    if (/\bcomponent\s*=\s*(?:\{\s*)?["'`](button|input|select|textarea)["'`]/.test(tag)) add(found.index, `dynamic-control: ${handMade}`)
  }

  for (const found of masked.matchAll(/\bcreateElement\(\s*["'`](button|input|select|textarea)["'`]/g)) add(found.index, `create-element: ${handMade}`)

  // Every `style=`: a string, an object literal, or something the guard cannot read.
  for (const found of masked.matchAll(/(?<=\s)style=/g)) {
    // A `kit-allow` on the attribute, or above the tag it sits in, covers the whole style.
    const covers = [lineOf(found.index), lineOf(Math.max(0, masked.lastIndexOf("<", found.index)))]

    for (const problem of styleProblems(masked, found.index + found[0].length)) add(problem.index, problem.reason, covers)
  }

  // `qs-` anywhere a string can hold it: class, className, classList keys, template strings, helper calls.
  for (const found of masked.matchAll(/(?<![\w$/-])qs-[A-Za-z]/g)) add(found.index, "qs-class: the old `qs-` vocabulary: use the kit")

  return hits.sort((a, b) => a.line - b.line)
}

// -- scanning ---------------------------------------------------------------------------------------------------------

/** Holds each file to the guard; `rel` is how a hit names it, `abs` is where it is read from. */
export function scan(files: { abs: string; rel: string }[]): Hit[] {
  return files.flatMap(({ abs, rel }) => {
    const text = readFileSync(abs, "utf8")

    if (/\.css$/.test(rel)) return cssHits(rel, text)

    return /\.[jt]sx$/.test(rel) ? tsxHits(rel, text) : []
  })
}

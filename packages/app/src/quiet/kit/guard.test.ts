import { describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { allowed, cssHits, scan, selectorTypes, tsxHits } from "./guard"

const css = (text: string) => cssHits("x.css", text)

const tsx = (text: string) => tsxHits("x.tsx", text)

const ids = (hits: { rule: string }[]) => hits.map((hit) => hit.rule.split(":")[0])

describe("guard: CSS declarations", () => {
  test("a one-line rule is checked", () => {
    expect(ids(css(".a { padding: 4px }"))).toEqual(["raw-px"])
    expect(ids(css(".a { margin: 0 8px; color: red }"))).toEqual(["raw-px"])
    expect(css(".a { padding: var(--qk-s-1) }")).toHaveLength(0)
  })

  test("a hit names the line of the declaration", () => {
    const hits = css(".a {\n  color: red;\n  gap: 6px;\n}")

    expect(hits).toHaveLength(1)
    expect(hits[0]?.line).toBe(3)
    expect(hits[0]?.text).toBe("gap: 6px;")
  })

  test("padding, margin, gap, font-size and radius with px", () => {
    expect(css(".a {\n  padding: 12px 28px;\n}")).toHaveLength(1)
    expect(css(".a {\n  margin-top: 5px;\n}")).toHaveLength(1)
    expect(css(".a {\n  padding-inline-start: 5px;\n}")).toHaveLength(1)
    expect(css(".a {\n  gap: 6px;\n}")).toHaveLength(1)
    expect(css(".a {\n  row-gap: 6px;\n  column-gap: 6px;\n}")).toHaveLength(2)
    expect(css(".a {\n  font-size: 13.5px;\n}")).toHaveLength(1)
    expect(css(".a {\n  border-radius: 8px;\n}")).toHaveLength(1)
    expect(css(".a {\n  border-top-left-radius: 8px;\n}")).toHaveLength(1)
    expect(css(".a {\n  border-start-start-radius: 8px;\n}")).toHaveLength(1)
  })

  test("rem, em and pt are lengths too", () => {
    expect(css(".a { padding: 1rem }")).toHaveLength(1)
    expect(css(".a { margin: 0 0.5em }")).toHaveLength(1)
    expect(css(".a { font-size: 12pt }")).toHaveLength(1)
    expect(css(".a { gap: .5rem }")).toHaveLength(1)
  })

  test("the font shorthand", () => {
    expect(css(".a { font: 13px/1.4 var(--sans) }")).toHaveLength(1)
    expect(css(".a { font: 500 1rem var(--sans) }")).toHaveLength(1)
    expect(css(".a { font: inherit }")).toHaveLength(0)
    expect(css(".a { font: 500 var(--qk-text-body) / 1.4 var(--sans) }")).toHaveLength(0)
  })

  test("inset and the four sides", () => {
    expect(css(".a { inset: 4px }")).toHaveLength(1)
    expect(css(".a { inset-inline: 0 12px }")).toHaveLength(1)
    expect(css(".a { top: 8px }")).toHaveLength(1)
    expect(css(".a { right: 8px; bottom: 8px; left: 8px }")).toHaveLength(3)
    expect(css(".a { inset: 0 }")).toHaveLength(0)
    expect(css(".a { top: 50%; left: auto }")).toHaveLength(0)
  })

  test("width and height with px: a hairline passes, a size does not", () => {
    expect(css(".a { width: 240px }")).toHaveLength(1)
    expect(css(".a { height: 3px }")).toHaveLength(1)
    expect(css(".a { width: 2rem }")).toHaveLength(1)
    expect(css(".a { height: 1px }")).toHaveLength(0)
    expect(css(".a { width: 2px }")).toHaveLength(0)
    expect(css(".a { width: 100%; height: auto }")).toHaveLength(0)
    expect(css(".a { height: var(--qk-control-md) }")).toHaveLength(0)
  })

  test("min and max sizes are measures in CSS", () => {
    expect(css(".a { min-width: 240px; max-height: 480px }")).toHaveLength(2)
    expect(css(".a { min-width: var(--qk-key-min); max-width: 100%; max-height: none }")).toHaveLength(0)
  })

  test("values that carry no literal length pass", () => {
    expect(css(".a { padding: 0 }")).toHaveLength(0)
    expect(css(".a { margin: 0px auto }")).toHaveLength(0)
    expect(css(".a { padding: var(--qk-s-3) 0 }")).toHaveLength(0)
    expect(css(".a { gap: calc(var(--qk-s-2) * 2) }")).toHaveLength(0)
    expect(css(".a { margin: calc(-1 * var(--qk-s-2)) }")).toHaveLength(0)
    expect(css(".a { padding: var(--x, 12px) }")).toHaveLength(0)
    expect(css(".a { border-radius: 50% }")).toHaveLength(0)
    expect(css(".a { margin: inherit }")).toHaveLength(0)
    expect(css(".a { font-size: 100% }")).toHaveLength(0)
  })

  test("a literal next to a var in calc is still a literal", () => {
    expect(css(".a { padding: calc(var(--qk-s-3) + 4px) }")).toHaveLength(1)
  })

  test("a custom property is a token definition, not a use", () => {
    expect(css(":root { --qk-s-1: 4px; --x: 13px }")).toHaveLength(0)
  })

  test("line height, tracking, a shift, a basis, grid tracks, a shadow and a border width are measured too", () => {
    expect(css(".a { line-height: 18px }")).toHaveLength(1)
    expect(css(".a { letter-spacing: -0.02em }")).toHaveLength(1)
    expect(css(".a { transform: translateY(6px) }")).toHaveLength(1)
    expect(css(".a { flex-basis: 120px }")).toHaveLength(1)
    expect(css(".a { grid-template-columns: 200px 1fr }")).toHaveLength(1)
    expect(css(".a { box-shadow: 0 4px 8px red }")).toHaveLength(1)
    expect(css(".a { border-width: 3px }")).toHaveLength(1)
  })

  test("unitless line height, a hairline, a scale and flexible tracks pass", () => {
    expect(css(".a { line-height: 1.4; transform: scale(0.98) }")).toHaveLength(0)
    expect(css(".a { box-shadow: 0 0 0 1px red; border: 1px solid red; outline: 2px solid }")).toHaveLength(0)
    expect(css(".a { grid-template-columns: repeat(2, 1fr) }")).toHaveLength(0)
  })

  test("the shorthands border and outline are the deliberate exception", () => {
    expect(css(".a { border: 4px solid red; outline: 6px solid }")).toHaveLength(0)
  })

  test("declarations inside at-rules are checked", () => {
    expect(css("@media (min-width: 600px) {\n  .a { padding: 4px }\n}")).toHaveLength(1)
    expect(css("@media (min-width: 600px) {\n  .a { padding: var(--qk-s-1) }\n}")).toHaveLength(0)
  })
})

describe("guard: CSS selectors", () => {
  test("a type selector for a control", () => {
    expect(ids(css(".a button {\n  color: red;\n}"))).toEqual(["css-control"])
    expect(css("button { color: red }")).toHaveLength(1)
    expect(css("input:focus-visible { color: red }")).toHaveLength(1)
    expect(css(".a > select { color: red }")).toHaveLength(1)
    expect(css(".a, textarea { color: red }")).toHaveLength(1)
    expect(css(".a ~ input[type=range] { color: red }")).toHaveLength(1)
    expect(css("button.x::before { color: red }")).toHaveLength(1)
  })

  test("a control inside :is() is a control", () => {
    expect(css(".a:is(button, input) { color: red }")).toHaveLength(1)
  })

  test("names that only contain a control's name pass", () => {
    expect(css(".button { color: red }")).toHaveLength(0)
    expect(css("#input { color: red }")).toHaveLength(0)
    expect(css("button-group { color: red }")).toHaveLength(0)
    expect(css(".a-input { color: red }")).toHaveLength(0)
    expect(css("a.button { color: red }")).toHaveLength(0)
  })

  test("strings, attribute values and pseudo-class arguments are not selectors", () => {
    expect(css('.a [aria-label="button"] { color: red }')).toHaveLength(0)
    expect(css(".a [data-x='input textarea'] { color: red }")).toHaveLength(0)
    expect(css(".a:not(button) { color: red }")).toHaveLength(0)
    expect(css(".a:has(> input) { color: red }")).toHaveLength(0)
    expect(css(".a:nth-child(2n + 1) { color: red }")).toHaveLength(0)
  })

  test("a selector in a keyframes block is not an element", () => {
    expect(css("@keyframes x {\n  from { opacity: 0 }\n  50% { opacity: 1 }\n}")).toHaveLength(0)
  })

  test("the old qs- vocabulary", () => {
    expect(ids(css(".qs-row {\n  color: red;\n}"))).toEqual(["qs-class"])
    expect(css(".a .qs-card:hover { color: red }")).toHaveLength(1)
    expect(css(".a.qs-x { color: red }")).toHaveLength(1)
    expect(css(".qs { color: red }")).toHaveLength(0)
    expect(css("[data-x='.qs-y'] { color: red }")).toHaveLength(0)
  })

  test("selectorTypes reads compounds", () => {
    expect(selectorTypes("a > button.x:hover, .b input")).toEqual(["a", "button", "input"])
    expect(selectorTypes('[a="button"] .x')).toEqual([])
    expect(selectorTypes(".a:is(select, .b)")).toEqual(["select"])
  })
})

describe("guard: kit-allow and parse errors in CSS", () => {
  test("kit-allow on the line or the one above", () => {
    expect(css(".a {\n  /* kit-allow: the artboard's own 5px */\n  margin-top: 5px;\n}")).toHaveLength(0)
    expect(css(".a {\n  margin-top: 5px; /* kit-allow: the artboard's own 5px */\n}")).toHaveLength(0)
    expect(css("/* kit-allow: legacy */\n.a { padding: 5px }")).toHaveLength(0)
    expect(css(".a { padding: 5px } /* kit-allow: legacy */")).toHaveLength(0)
    expect(css("/* kit-allow: native control */\nbutton { color: red }")).toHaveLength(0)
  })

  test("kit-allow covers one declaration, not the rest of the rule", () => {
    expect(css(".a {\n  /* kit-allow: one */\n  margin-top: 5px;\n  margin-left: 5px;\n}")).toHaveLength(1)
  })

  test("a parse error is a hit with the parser's message", () => {
    const hits = css(".a {\n  padding: 4px;\n")

    expect(hits).toHaveLength(1)
    expect(ids(hits)).toEqual(["css-parse"])
    expect(hits[0]?.rule).toContain("Unclosed block")
    expect(hits[0]?.line).toBe(1)
  })

  test("a trailing comment covers its own declaration, not the next line or the other declarations", () => {
    expect(css(".a {\n  margin-top: 5px; /* kit-allow: one */\n  margin-left: 5px;\n}")).toHaveLength(1)
    expect(css(".a {\n  margin-top: 5px; /* kit-allow: one */\n  margin-left: 5px;\n}")[0]?.line).toBe(3)
    expect(css(".a { margin-top: 5px; margin-left: 5px; /* kit-allow: one */ }")).toHaveLength(1)
    expect(css(".a { margin-top: 5px; /* kit-allow: one */ margin-left: 5px }")).toHaveLength(1)
  })

  test("a comment after the closing brace covers the last declaration of that one-line rule only", () => {
    expect(css(".a { padding: 5px; margin: 3px } /* kit-allow: legacy */")).toHaveLength(1)
    expect(css(".a { padding: 5px } /* kit-allow: legacy */\n.b { padding: 5px }")).toHaveLength(1)
  })

  test("a comment above a rule covers its head line, not the declarations on later lines", () => {
    expect(css("/* kit-allow: x */\n.a {\n  padding: 5px;\n}")).toHaveLength(1)
    expect(css("/* kit-allow: x */\nbutton {\n  color: red;\n}")).toHaveLength(0)
  })

  test("an empty kit-allow does not excuse anything", () => {
    expect(css(".a {\n  /* kit-allow: */\n  margin-top: 5px;\n}")).toHaveLength(1)
    expect(css(".a { padding: 5px } /* kit-allow:  */")).toHaveLength(1)
  })

  test("a parse error is not excused by kit-allow", () => {
    expect(css("/* kit-allow: x */\n.a {\n  padding: 4px;\n")).toHaveLength(1)
  })
})

describe("guard: raw elements in TSX", () => {
  test("the four controls, in any position", () => {
    expect(ids(tsx('<button type="button">x</button>'))).toEqual(["raw-control"])
    expect(tsx('<input type="text" />')).toHaveLength(1)
    expect(tsx("<select>\n</select>")).toHaveLength(1)
    expect(tsx("<textarea />")).toHaveLength(1)
    expect(tsx("const x = cond && <button>y</button>")).toHaveLength(1)
    expect(tsx("return (<input />)")).toHaveLength(1)
  })

  test("a multi-line tag is found at its opening line", () => {
    const hits = tsx("<div>\n  <button\n    class=\"a\"\n    onClick={() => go()}\n  >\n    x\n  </button>\n</div>")

    expect(hits).toHaveLength(1)
    expect(hits[0]?.line).toBe(2)
  })

  test("kit components and unrelated names pass", () => {
    expect(tsx("<Button>x</Button>")).toHaveLength(0)
    expect(tsx("<TextField />")).toHaveLength(0)
    expect(tsx("<buttons />")).toHaveLength(0)
    expect(tsx("<button-group />")).toHaveLength(0)
    expect(tsx("const x: Ref<HTMLInputElement> = ref()")).toHaveLength(0)
    expect(tsx("if (a<input.length) go()")).toHaveLength(0)
  })

  test("a commented-out element is not an element", () => {
    expect(tsx("// <button>old</button>")).toHaveLength(0)
    expect(tsx("/* <input /> */")).toHaveLength(0)
    expect(tsx("{/* <button>old</button> */}")).toHaveLength(0)
    expect(tsx("/*\n<button>\n*/\n<Button />")).toHaveLength(0)
  })

  test("a URL in a string does not start a comment", () => {
    expect(tsx('const u = "https://x.test"; <button>x</button>')).toHaveLength(1)
  })

  test("a line number survives the masking", () => {
    const hits = tsx("/* one\n   two */\n// three\n<button>x</button>")

    expect(hits[0]?.line).toBe(4)
  })

  test("Dynamic component=\"button\"", () => {
    expect(ids(tsx('<Dynamic component="button" class="x" />'))).toEqual(["dynamic-control"])
    expect(tsx("<Dynamic component='input' />")).toHaveLength(1)
    expect(tsx('<Dynamic component={"button"} />')).toHaveLength(1)
    expect(tsx("<Dynamic component={'textarea'} />")).toHaveLength(1)
    expect(tsx("<Dynamic\n  component={'select'}\n  onChange={(e) => go(e)}\n/>")).toHaveLength(1)
    expect(tsx('<Dynamic component="div" />')).toHaveLength(0)
    expect(tsx("<Dynamic component={props.as} />")).toHaveLength(0)
  })

  test("document.createElement of a control", () => {
    expect(ids(tsx('const b = document.createElement("button")'))).toEqual(["create-element"])
    expect(tsx("const i = document.createElement('input')")).toHaveLength(1)
    expect(tsx('const d = document.createElement("div")')).toHaveLength(0)
  })

  test("kit-allow", () => {
    expect(tsx("{/* kit-allow: a native file picker */}\n<input type=\"file\" />")).toHaveLength(0)
    expect(tsx('<input type="file" /> {/* kit-allow: a native file picker */}')).toHaveLength(0)
    expect(tsx("// kit-allow: a canvas\nconst b = document.createElement(\"button\")")).toHaveLength(0)
    expect(tsx("// kit-allow: one\n<button>a</button>\n<button>b</button>")).toHaveLength(1)
    // A trailing comment belongs to its own line: it does not excuse the next element.
    expect(tsx('<input type="file" /> {/* kit-allow: a native file picker */}\n<button>b</button>')).toHaveLength(1)
    expect(tsx("<input type=\"file\" /> {/* kit-allow: a native file picker */}\n<button>b</button>")[0]?.line).toBe(2)
    // The reason is required.
    expect(tsx("// kit-allow:\n<button>a</button>")).toHaveLength(1)
    expect(tsx("{/* kit-allow: */}\n<button>a</button>")).toHaveLength(1)
  })
})

describe("guard: inline style", () => {
  test("a measure key in an object literal", () => {
    expect(ids(tsx("<div style={{ margin: 4 }} />"))).toEqual(["inline-style"])
    expect(tsx('<div style={{ width: "10px" }} />')).toHaveLength(1)
    expect(tsx('<div style={{ "min-width": "10px" }} />')).toHaveLength(1)
    expect(tsx("<div style={{ maxHeight: 40 }} />")).toHaveLength(1)
    expect(tsx("<div style={{ paddingTop: 4 }} />")).toHaveLength(1)
    expect(tsx("<div style={{ fontSize: 12 }} />")).toHaveLength(1)
    expect(tsx("<div style={{ borderRadius: 8 }} />")).toHaveLength(1)
    expect(tsx("<div style={{ font: x }} />")).toHaveLength(1)
    expect(tsx("<div style={{ inset: 0 }} />")).toHaveLength(1)
    expect(tsx("<div style={{ top: y() }} />")).toHaveLength(1)
    expect(tsx("<div style={{ width }} />")).toHaveLength(1)
  })

  test("a multi-line object is read whole, each key at its own line", () => {
    const hits = tsx('<div\n  style={{\n    color: "red",\n    left: pos(),\n    "padding-top": "4px",\n  }}\n/>')

    expect(hits.map((hit) => hit.line)).toEqual([4, 5])
  })

  test("a px/rem/em value under any key", () => {
    expect(tsx('<div style={{ transform: "translateY(-4px)" }} />')).toHaveLength(1)
    expect(tsx('<div style={{ "box-shadow": "0 0 8px red" }} />')).toHaveLength(1)
    expect(tsx('<div style={{ "line-height": "1.5em" }} />')).toHaveLength(1)
    expect(tsx("<div style={{ transform: `translateX(${x}px)` }} />")).toHaveLength(1)
    expect(tsx("<div style={{ transform: `translateX(${x}rem)` }} />")).toHaveLength(1)
  })

  test("a string style is split into declarations", () => {
    expect(ids(tsx('<div style="width: 10px; color: red" />'))).toEqual(["inline-style"])
    expect(tsx("<div style='margin:4px' />")).toHaveLength(1)
    expect(tsx('<div style="transform: translateX(3px)" />')).toHaveLength(1)
    expect(tsx('<div style={"padding: 4px"} />')).toHaveLength(1)
    expect(tsx('<div style="color: red; opacity: .5" />')).toHaveLength(0)
  })

  test("font-family and custom properties are allowed", () => {
    expect(tsx('<div style={{ "font-family": "var(--mono)" }} />')).toHaveLength(0)
    expect(tsx("<div style={{ fontFamily: mono }} />")).toHaveLength(0)
    expect(tsx('<div style={{ "--progress": `${pct()}px`, "--w": "12px" }} />')).toHaveLength(0)
    expect(tsx('<div style="--x: 12px; font-family: var(--mono)" />')).toHaveLength(0)
  })

  test("values and keys with no measure pass", () => {
    expect(tsx('<div style={{ color: "red", opacity: 0.5 }} />')).toHaveLength(0)
    expect(tsx('<div style={{ transform: "translateY(0)" }} />')).toHaveLength(0)
    expect(tsx("<div style={{ transform: `rotate(${deg()}deg)` }} />")).toHaveLength(0)
    expect(tsx("<div style={{}} />")).toHaveLength(0)
  })

  test("an expression the guard cannot read is opaque", () => {
    expect(ids(tsx("<div style={props.style} />"))).toEqual(["opaque-style"])
    expect(tsx("<div style={cond() ? { color: 'red' } : undefined} />")).toHaveLength(1)
    expect(tsx("<div style={{ ...props.style, color: 'red' }} />")).toHaveLength(1)
    expect(tsx("<div style={{ [key()]: 1 }} />")).toHaveLength(1)
    expect(tsx("<div style={style} />")).toHaveLength(1)
  })

  test("a nested object or call in a value does not split the keys wrongly", () => {
    expect(tsx("<div style={{ color: mix(a, b), width: 1 }} />")).toHaveLength(1)
    expect(tsx("<div style={{ color: mix(a, b), opacity: 1 }} />")).toHaveLength(0)
  })

  test("style outside a JSX attribute is not an attribute", () => {
    expect(tsx("const style = { width: 1 }")).toHaveLength(0)
    expect(tsx("el.style.width = x")).toHaveLength(0)
    expect(tsx('<div data-style="width: 1px" />')).toHaveLength(0)
  })

  test("a commented-out style is not a style", () => {
    expect(tsx('// <div style={{ margin: 4 }} />\n<div />')).toHaveLength(0)
  })

  test("kit-allow on the attribute, above it, or at the key", () => {
    expect(tsx("// kit-allow: a drag handle's live position\n<div style={{ left: x() }} />")).toHaveLength(0)
    expect(tsx("<div style={{ left: x() }} /> {/* kit-allow: live position */}")).toHaveLength(0)
    expect(tsx("<div\n  style={{\n    // kit-allow: live position\n    left: x(),\n    top: y(),\n  }}\n/>")).toHaveLength(1)
    expect(tsx("{/* kit-allow: live position */}\n<div\n  style={{\n    left: x(),\n    top: y(),\n  }}\n/>")).toHaveLength(0)
  })
})

describe("guard: qs- classes in TSX", () => {
  test("class, className, classList and template strings", () => {
    expect(ids(tsx('<div class="qs-row" />'))).toEqual(["qs-class"])
    expect(tsx('<div class="a qs-row b" />')).toHaveLength(1)
    expect(tsx('<div className="qs-row" />')).toHaveLength(1)
    expect(tsx("<div class={`a ${open() ? 'qs-open' : ''}`} />")).toHaveLength(1)
    expect(tsx("<div class={cx('a', 'qs-b')} />")).toHaveLength(1)
    expect(tsx('<div classList={{ "qs-x": on() }} />')).toHaveLength(1)
    expect(tsx("<div\n  classList={{\n    a: on(),\n    'qs-y': off(),\n  }}\n/>")).toHaveLength(1)
    expect(tsx('const sel = ".qs-row"')).toHaveLength(1)
  })

  test("other names pass", () => {
    expect(tsx('<div class="q-row qk-row qs" />')).toHaveLength(0)
    expect(tsx('<div class="a-qs-b" />')).toHaveLength(0)
    expect(tsx('<div style={{ "--qs-x": 1 }} />')).toHaveLength(0)
    expect(tsx('import x from "./qs-thing"')).toHaveLength(0)
  })

  test("kit-allow", () => {
    expect(tsx('// kit-allow: legacy hook\n<div class="qs-row" />')).toHaveLength(0)
  })
})

describe("guard: allowed and scan", () => {
  test("allowed looks at the line, and at comment-only lines above it", () => {
    expect(allowed(["a", "kit-allow: x", "b"], 1)).toBe(true)
    expect(allowed(["a", "// kit-allow: x", "b"], 2)).toBe(true)
    expect(allowed(["a", "{/* kit-allow: x */}", "b"], 2)).toBe(true)
    expect(allowed(["/* kit-allow: x", " * more", " */", "b"], 3)).toBe(true)
    expect(allowed(["a", "// kit-allow: x", "b", "c"], 3)).toBe(false)
    expect(allowed([], 0)).toBe(false)
  })

  test("a comment that trails code does not reach the next line", () => {
    expect(allowed(["<input /> {/* kit-allow: x */}", "<button />"], 1)).toBe(false)
    expect(allowed(["const a = 1 // kit-allow: x", "const b = 2"], 1)).toBe(false)
  })

  test("a kit-allow without a reason is not one", () => {
    expect(allowed(["// kit-allow:", "b"], 1)).toBe(false)
    expect(allowed(["// kit-allow:   ", "b"], 1)).toBe(false)
    expect(allowed(["// kit-allow: why", "b"], 1)).toBe(true)
  })

  test("scan reads css and tsx files and names them by rel", () => {
    const dir = mkdtempSync(join(tmpdir(), "guard-"))

    writeFileSync(join(dir, "a.css"), ".a { padding: 4px }")
    writeFileSync(join(dir, "b.tsx"), "<button>x</button>")
    writeFileSync(join(dir, "c.ts"), "<button>x</button>")
    writeFileSync(join(dir, "d.css"), ".a { padding: var(--qk-s-1) }")

    const hits = scan([
      { abs: join(dir, "a.css"), rel: "screens/a.css" },
      { abs: join(dir, "b.tsx"), rel: "screens/b.tsx" },
      { abs: join(dir, "c.ts"), rel: "screens/c.ts" },
      { abs: join(dir, "d.css"), rel: "screens/d.css" },
    ])

    expect(hits.map((hit) => `${hit.file}:${hit.line}:${ids([hit])[0]}`)).toEqual(["screens/a.css:1:raw-px", "screens/b.tsx:1:raw-control"])
  })
})

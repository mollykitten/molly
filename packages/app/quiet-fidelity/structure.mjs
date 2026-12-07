// What a page is made of, read the same way from an artboard and from the app, so that a screen whose boxes the kit or a later
// decision moved (boxes.mjs, `grid` and `kit`) is still compared with its artboard where the boxes do not reach: which headings
// it has and in which order, its tables (header and cells), its groups of buttons (name and options), the other actions, the switches,
// the other fields and its text, word by word. A table is compared cell by cell, so a cell drawn as text on the artboard and as a button in
// the app reads the same. Runs in the page (`page.evaluate(readStructure, root)`), so it uses nothing from outside the function.
export function readStructure(rootSelector) {
  const root = document.querySelector(rootSelector)
  if (!root) return null
  const text = (el) => (el.innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim()
  const shown = (el) => el.getClientRects().length > 0 && !el.closest('.sr, .sr-only, [aria-hidden="true"]')
  const all = (sel) => [...root.querySelectorAll(sel)].filter(shown)
  const groups = all('[role="group"], [role="radiogroup"]')
  const inGroup = (el) => groups.some((g) => g.contains(el))
  const inTable = (el) => !!el.closest("table")
  const named = (el) => text(el) || el.getAttribute("aria-label") || ""
  const label = (el) =>
    el.getAttribute("aria-label") ??
    (el.getAttribute("aria-labelledby") ?? "")
      .split(" ")
      .map((id) => (id ? text(document.getElementById(id) ?? document.createElement("i")) : ""))
      .join(" ")
      .trim()
  return {
    headings: all("h1, h2, h3").map(text),
    tables: all("table").map((table) => ({
      head: [...table.querySelectorAll("thead th")].map(text),
      rows: [...table.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td, th")].map(text)),
    })),
    groups: groups.map((g) => ({
      name: label(g),
      options: [...g.querySelectorAll("button, [role='radio']")].filter(shown).map(named),
    })),
    // A link of the artboard and a button of the app are the same action; how each looks is measured by its box.
    actions: all("button, a[href]")
      .filter((b) => !inGroup(b) && !inTable(b) && b.getAttribute("role") !== "switch")
      .map(named),
    switches: all('[role="switch"], input[type="checkbox"]').length,
    // The other fields, by kind and in order (a slider, a color, a number, a select, a text box: a textarea on the artboard, the
    // app's editor).
    fields: all(
      'input:not([type="checkbox"]), select, textarea, [role="textbox"], [role="slider"], [role="combobox"]',
    ).map((el) =>
      el.tagName === "TEXTAREA" || el.getAttribute("role") === "textbox"
        ? "textbox"
        : el.tagName === "INPUT"
          ? `input:${el.type}`
          : (el.getAttribute("role") ?? el.tagName.toLowerCase()),
    ),
    // Every word the page shows, in order: where a line breaks is the layout's business, the words are the page's. Text nodes
    // side by side in one element are one run (`+{count}` is "+6", as the artboard writes it); an empty field shows its
    // placeholder.
    text: (() => {
      const runs = []
      let last
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          if (
            node.matches("textarea, input[placeholder]") &&
            !node.value &&
            node.placeholder &&
            node.getClientRects().length
          ) {
            runs.push(node.placeholder)
            last = undefined
          }
          continue
        }
        const parent = node.parentElement
        // A picture drawn in glyphs (Molly, an aria-hidden `pre`) is not words.
        if (
          !parent ||
          parent.closest('.sr, .sr-only, script, style, pre[aria-hidden="true"]') ||
          parent.getClientRects().length === 0
        )
          continue
        if (parent === last) runs[runs.length - 1] += node.textContent
        else runs.push(node.textContent)
        last = parent
      }
      return runs.join(" ").split(/\s+/).filter(Boolean).join(" ")
    })(),
  }
}

// The distance from the thing above a box to the box: the bottom of the nearest earlier sibling of the box or of one of its
// ancestors, up to `stop` (the block the box sits in). A box's place in its block is measured by this gap, so that what changed
// above it (a taller row) does not move every box under it.
export function readAbove([selector, stopSelector]) {
  const el = document.querySelector(selector)
  const stop = document.querySelector(stopSelector)
  if (!el || !stop) return null
  let node = el
  while (node && node !== stop) {
    let prev = node.previousElementSibling
    while (prev && (prev.getClientRects().length === 0 || prev.matches(".sr, .sr-only")))
      prev = prev.previousElementSibling
    if (prev) return el.getBoundingClientRect().top - prev.getBoundingClientRect().bottom
    node = node.parentElement
  }
  return el.getBoundingClientRect().top - stop.getBoundingClientRect().top
}

// A length written with the kit's tokens (`calc(2 * var(--qk-row-pad) + 20px)`), in px, as the app's Quiet root resolves it.
// `100%` is `width`, the page area it is measured in.
export function readLength([expression, width]) {
  const root = document.querySelector(".q-root")
  if (!root) return null
  const frame = document.createElement("div")
  frame.style.cssText = `position: fixed; left: 0; top: 0; width: ${width}px; visibility: hidden`
  // A margin, not a width: it resolves `%` against the frame the same way and keeps its sign (a centre offset can be negative).
  const probe = document.createElement("div")
  probe.style.cssText = `margin-left: ${expression}; height: 0`
  frame.append(probe)
  root.append(frame)
  const value = probe.style.marginLeft ? parseFloat(getComputedStyle(probe).marginLeft) : Number.NaN
  frame.remove()
  return value
}

// Where a screen's structure is read, by name: `[artboard selector, the app's data-quiet key]`. `main` by default (boxes.mjs,
// `structure`, adds the panels beside it). Runs in Node.
export const structureRoots = (screen) => screen.structure ?? { main: ["main", "main"] }

// The size of some markup with the kit's classes (`<div class="qk-segmented">…</div>`), as the app's Quiet root draws it: the
// kit's own answer for a size that depends on its labels. `dim` is `w` or `h`; the element marked `data-probe` is measured (the
// first one otherwise), so the markup can carry the parent a kit rule needs.
export function readProbe([html, width, dim]) {
  const root = document.querySelector(".q-root")
  if (!root) return null
  const frame = document.createElement("div")
  frame.style.cssText = `position: fixed; left: 0; top: 0; width: ${width}px; visibility: hidden; display: flex; align-items: flex-start`
  frame.innerHTML = html
  root.append(frame)
  const el = frame.querySelector("[data-probe]") ?? frame.firstElementChild
  const r = el?.getBoundingClientRect()
  frame.remove()
  if (!r) return null
  return dim === "h" ? r.height : r.width
}

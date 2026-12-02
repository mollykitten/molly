// Formats out/deltas.json (written by compare.mjs) as Markdown: a summary per screen and theme, and the full table of
// measured deltas (position and size of every key box against the artboard).
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const rows = JSON.parse(readFileSync(join(here, "out", "deltas.json"), "utf8"))
const fmt = (n) => (Math.round(n * 10) / 10).toFixed(1)
const sign = (n) => (n > 0 ? "+" : "") + fmt(n)

const groups = new Map()
for (const row of rows) {
  const key = `${row.screen}/${row.theme}`
  groups.set(key, [...(groups.get(key) ?? []), row])
}

const out = ["| screen | theme | key boxes | worst delta | worst box | result |", "| --- | --- | --- | --- | --- | --- |"]
for (const [key, list] of groups) {
  const [screen, theme] = key.split("/")
  const worst = list.reduce((a, b) => ((b.max ?? 0) > (a.max ?? 0) ? b : a))
  const pass = list.every((row) => row.pass)
  out.push(`| ${screen} | ${theme} | ${list.length} | ${fmt(worst.max ?? 0)} px | ${worst.key} | ${pass ? "pass" : "FAIL"} |`)
}

out.push("", "<details><summary>Every key box: delta of the app against the artboard (dx, dy, dw, dh in px)</summary>", "")
out.push("| screen | theme | box | dx | dy | dw | dh |", "| --- | --- | --- | --- | --- | --- | --- |")
for (const row of rows) {
  if (row.missing) out.push(`| ${row.screen} | ${row.theme} | ${row.key} | missing | | | |`)
  else out.push(`| ${row.screen} | ${row.theme} | ${row.key} | ${sign(row.delta.x)} | ${sign(row.delta.y)} | ${sign(row.delta.w)} | ${sign(row.delta.h)} |`)
}
out.push("", "</details>")
console.log(out.join("\n"))

// What the Quiet guard (packages/quiet-kit/src/guard.ts) finds in the files as they are now. Not part of the test: a report.
//
//   cd packages/app && bun quiet-fidelity/guard-report.mjs [--all] [--lines]
//
// Scope: every .tsx/.css under src/quiet except *.lab.tsx, fixture/; the ambient plugin; the startup splash; the server
// connect screen. By default the files already in NOT_YET_MIGRATED (read from packages/quiet-kit/src/discipline.test.ts) are left out: they are
// known; `--all` shows them too. `--lines` prints each hit.
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { scan } from "../../quiet-kit/src/guard.ts"

const here = dirname(fileURLToPath(import.meta.url))
const app = join(here, "..")
const repo = join(app, "..", "..")
const quiet = join(app, "src", "quiet")
const flags = new Set(process.argv.slice(2))

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)

    if (entry.isDirectory()) walk(path, out)
    else out.push(path)
  }

  return out
}

const markup = /\.(tsx|css)$/
const skip = /(\.lab\.tsx|\.test\.tsx?|\.d\.ts)$/

const files = []

for (const abs of walk(quiet)) {
  const rel = relative(quiet, abs)

  if (!markup.test(abs) || skip.test(abs) || rel.startsWith("fixture/")) continue

  files.push({ abs, rel: `quiet/${rel}`, key: rel })
}

for (const abs of walk(join(repo, "packages", "gui-plugins", "src", "ambient"))) {
  if (markup.test(abs) && !skip.test(abs)) files.push({ abs, rel: relative(repo, abs), key: null })
}

for (const abs of walk(join(repo, "packages", "desktop", "src", "renderer", "startup"))) {
  if (/splash\.[a-z]+$/.test(abs) && markup.test(abs)) files.push({ abs, rel: relative(repo, abs), key: null })
}

files.push({ abs: join(app, "src", "servers", "connect", "screen.tsx"), rel: "packages/app/src/servers/connect/screen.tsx", key: null })

const discipline = readFileSync(join(repo, "packages", "quiet-kit", "src", "discipline.test.ts"), "utf8")
const block = /NOT_YET_MIGRATED: string\[\] = \[([\s\S]*?)\n\]/.exec(discipline)?.[1] ?? ""
const listed = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1])
const known = (key) => key !== null && listed.some((entry) => (entry.endsWith("/") ? key.startsWith(entry) : key === entry))

const hits = scan(files.map(({ abs, rel }) => ({ abs, rel })))
const byFile = new Map()

for (const hit of hits) {
  const id = hit.rule.split(":")[0]
  const entry = byFile.get(hit.file) ?? new Map()

  entry.set(id, (entry.get(id) ?? 0) + 1)
  byFile.set(hit.file, entry)
}

const rows = []

for (const { rel, key } of files) {
  const counts = byFile.get(rel)

  if (!counts) continue
  if (!flags.has("--all") && known(key)) continue

  rows.push({ rel, counts, total: [...counts.values()].reduce((a, b) => a + b, 0), known: known(key) })
}

rows.sort((a, b) => b.total - a.total)

console.log(`NOT_YET_MIGRATED entries read: ${listed.length}; files scanned: ${files.length}`)
console.log("| file | total | by rule |")
console.log("| --- | ---: | --- |")

for (const row of rows)
  console.log(`| ${row.rel}${row.known ? " (listed)" : ""} | ${row.total} | ${[...row.counts].map(([id, n]) => `${id} ${n}`).join(", ")} |`)

const totals = new Map()

for (const row of rows) for (const [id, n] of row.counts) totals.set(id, (totals.get(id) ?? 0) + n)

console.log(`\n${rows.length} files with hits; ${[...totals].map(([id, n]) => `${id} ${n}`).join(", ") || "none"}`)

if (flags.has("--lines"))
  for (const hit of hits) {
    const row = rows.find((r) => r.rel === hit.file)

    if (row) console.log(`${hit.file}:${hit.line}  ${hit.rule}\n    ${hit.text}`)
  }

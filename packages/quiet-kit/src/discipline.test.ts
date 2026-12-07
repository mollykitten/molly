import { describe, expect, test } from "bun:test"
import { readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { scan } from "./guard"
import { SKIP } from "./scope"

// Quiet screens are built from the kit (`@molly/quiet-kit`, `packages/quiet-kit/src/index.ts`) and from nothing else: no pixel margin, padding, gap, font size, radius,
// width or height of their own, no hand-made button, switch or input, no inline `style` with a measure, no `qs-` classes (the
// old per-page vocabulary). The rules and the parsers (PostCSS for CSS, a whole-file scan for TSX) live in `guard.ts`, and
// `guard.test.ts` proves each rule. A real exception is a `kit-allow: <reason>` comment on the hit's own line, or on comment-only
// lines directly above it (a trailing comment covers only its own declaration); it shows up in review.
//
// Scope: everything under `quiet/` except the kit itself, plus the screens outside it that Quiet draws: the plugin screens in `gui-plugins` (inspector, Changes, Design, Memory, ambient), the
// startup splash, the server connect screen and the Quiet home screen (`OUTSIDE`). `fixture/` (Lab sample data and the Lab host frame) and `*.lab.tsx`
// are excluded on purpose: they are test scaffolding, not a screen.

const repo = join(import.meta.dir, "..", "..", "..")

const quiet = join(repo, "packages", "app", "src", "quiet")

/**
 * Files under `quiet/` that are not on the kit yet. REMOVE WHEN MIGRATED: a path leaves this list when its screen is built from
 * the kit, never the other way round, and new code does not go here. A prefix ending in `/` is a folder.
 */
const NOT_YET_MIGRATED: string[] = []

/** Screens outside `quiet/` that are held to the same rules (repo-relative). */
const OUTSIDE = [
  "packages/gui-plugins/src/ambient",
  "packages/gui-plugins/src/inspector/quiet",
  "packages/gui-plugins/src/review/quiet",
  "packages/gui-plugins/src/design/quiet",
  "packages/gui-plugins/src/memory/quiet",
  "packages/desktop/src/renderer/startup/splash.css",
  "packages/desktop/src/renderer/startup/splash.tsx",
  "packages/desktop/src/renderer/startup/service-hold.css",
  "packages/desktop/src/renderer/startup/service-hold.tsx",
  "packages/desktop/src/renderer/startup/service-hold-view.tsx",
  "packages/app/src/servers/connect/screen.tsx",
  "packages/app/src/new-session/quiet",
  // the toasts: the kit's own stack and the app's adapter to it, and the migration status, a custom toast that draws itself
  "packages/quiet-kit/src/toast.css",
  "packages/quiet-kit/src/toast.tsx",
  "packages/app/src/shell/notifications/toast.tsx",
  "packages/desktop/src/renderer/migration-status.tsx",
]

/** The same, not on the kit yet (repo-relative). */
const NOT_YET_MIGRATED_OUTSIDE: string[] = []

function files(dir: string, out: string[] = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)

    if (entry.isDirectory()) files(path, out)
    else if (/\.(tsx|css)$/.test(entry.name) && !SKIP.test(entry.name)) out.push(path)
  }

  return out
}

const listed = (list: string[], key: string) => list.some((entry) => (entry.endsWith("/") ? key.startsWith(entry) : key === entry))

type Target = { abs: string; rel: string; migrated: boolean }

function targets(): Target[] {
  const inside = files(quiet)
    .map((abs) => ({ abs, rel: relative(quiet, abs) }))
    .filter(({ rel }) => !rel.startsWith("fixture/"))
    .map(({ abs, rel }) => ({ abs, rel, migrated: !listed(NOT_YET_MIGRATED, rel) }))

  const outside = OUTSIDE.flatMap((entry) => {
    const abs = join(repo, entry)

    return (/\.(tsx|css)$/.test(entry) ? [abs] : files(abs)).map((path) => relative(repo, path))
  }).map((rel) => ({ abs: join(repo, rel), rel, migrated: !listed(NOT_YET_MIGRATED_OUTSIDE, rel) }))

  return [...inside, ...outside]
}

export function disciplineHits() {
  return scan(targets().filter((target) => target.migrated))
}

describe("what the guard leaves out", () => {
  test("tests, Lab stories, fixtures and declarations are not screens; a name that only ends like one is", () => {
    for (const name of ["a.test.ts", "a.test.tsx", "a.lab.tsx", "changes.fixture.tsx", "a.fixture.ts", "a.d.ts"]) expect(SKIP.test(name)).toBe(true)

    for (const name of ["prefixture.tsx", "view.tsx", "fixture.tsx", "view.css", "contest.tsx", "ab.lab.tsx.bak"]) expect(SKIP.test(name)).toBe(false)
  })
})

describe("Quiet screens are built from the kit", () => {
  test("no raw spacing, hand-made controls, inline measures or qs- classes", () => {
    const report = disciplineHits()
      .map((hit) => `${hit.file}:${hit.line}  ${hit.rule}\n    ${hit.text}`)
      .join("\n")

    expect(report).toBe("")
  })

  test("a file in NOT_YET_MIGRATED still has something to migrate", () => {
    const all = targets()

    const stale = [...NOT_YET_MIGRATED, ...NOT_YET_MIGRATED_OUTSIDE].filter((entry) => {
      const matched = all.filter((target) => (entry.endsWith("/") ? target.rel.startsWith(entry) : target.rel === entry))

      return matched.length === 0 || scan(matched).length === 0
    })

    expect(stale.map((entry) => `${entry}: clean or gone, remove it from the list`).join("\n")).toBe("")
  })
})

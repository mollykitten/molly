import { describe, expect, test } from "bun:test"
import { readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { scan } from "./guard"

// Quiet screens are built from the kit (`kit/index.ts`) and from nothing else: no pixel margin, padding, gap, font size, radius,
// width or height of their own, no hand-made button, switch or input, no inline `style` with a measure, no `qs-` classes (the
// old per-page vocabulary). The rules and the parsers (PostCSS for CSS, a whole-file scan for TSX) live in `guard.ts`, and
// `guard.test.ts` proves each rule. A real exception is a `kit-allow: <reason>` comment on the line or the one above; it shows up
// in review.
//
// Scope: everything under `quiet/` except the kit itself, plus the screens outside it that Quiet draws: the ambient plugin, the
// startup splash and the server connect screen (`OUTSIDE`). `fixture/` (Lab sample data and the Lab host frame) and `*.lab.tsx`
// are excluded on purpose: they are test scaffolding, not a screen.

const quiet = join(import.meta.dir, "..")
const repo = join(quiet, "..", "..", "..", "..")
const KIT = "kit/"

/**
 * Files under `quiet/` that are not on the kit yet. REMOVE WHEN MIGRATED: a path leaves this list when its screen is built from
 * the kit, never the other way round, and new code does not go here. A prefix ending in `/` is a folder.
 */
const NOT_YET_MIGRATED: string[] = [
  "automations/automations.css",
  "automations/screen.tsx",
  "board/board.css",
  "board/board.tsx",
  "composer.css",
  "firstrun/first-run.tsx",
  "git/chip.tsx",
  "git/git.css",
  "git/wrapup.tsx",
  "location/location.css",
  "location/place.tsx",
  "notice/no-model.tsx",
  "notice/notice.css",
  "notice/notice.tsx",
  "quiet.css",
  "session/markdown.css",
  "session/plan-card.css",
  "session/plan.css",
  "session/plan.tsx",
  "session/real.css",
  "session/session.css",
  "session/subsessions.css",
  "session/timeline.tsx",
  "shell/shell.css",
  "shell/shell.tsx",
  "shell/subsessions.css",
  "shell/tokens.css",
]

/** Screens outside `quiet/` that are held to the same rules (repo-relative). */
const OUTSIDE = [
  "packages/gui-plugins/src/ambient",
  "packages/desktop/src/renderer/startup/splash.css",
  "packages/desktop/src/renderer/startup/splash.tsx",
  "packages/app/src/servers/connect/screen.tsx",
]

/** The same, not on the kit yet (repo-relative). */
const NOT_YET_MIGRATED_OUTSIDE: string[] = []

/** Pure data, state and server code, Lab stories and Lab sample data: no screen, nothing to check. */
const SKIP = /(\.test\.tsx?|\.lab\.tsx|fixture\.ts|\.d\.ts)$/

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
    .filter(({ rel }) => !rel.startsWith(KIT) && !rel.startsWith("fixture/"))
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

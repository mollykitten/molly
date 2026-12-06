import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"

// Quiet screens are built from the kit (`kit/index.ts`) and from nothing else: no pixel margin, padding, gap, font size or radius
// of their own, no hand-made button, switch or input, no inline `style` with a measure, no `qs-` classes (the old per-page
// vocabulary). A real exception is allowed in place with a `kit-allow: <reason>` comment on the line or the one above; it
// shows up in review.
//
// Everything under `quiet/` is held to this except the kit and the files in NOT_YET_MIGRATED (the second wave: transcript,
// popovers, pickers, sidebar). New code never goes in that list; a file leaves it when its screen moves to the kit, and a file
// that is clean already must leave it (the last test).

const quiet = join(import.meta.dir, "..")

/** Held to the kit: everything under `quiet/` except the kit itself, which is where the controls are made. */
const SCOPE = ["."]
const KIT = "kit/"

/**
 * Screens and files that are not on the kit yet (the second wave: transcript, popovers, pickers, sidebar and the rest).
 * REMOVE WHEN MIGRATED: a path leaves this list when its screen is built from the kit, never the other way round, and new
 * code does not go here. A prefix ending in `/` is a folder.
 */
const NOT_YET_MIGRATED: string[] = [
  "automations/automations.css",
  "automations/screen.tsx",
  "board/board.css",
  "board/board.tsx",
  "composer.css",
  "firstrun/first-run.tsx",
  "fixture/design.tsx",
  "fixture/frame.tsx",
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

/** Pure data, state and server code in those folders: no markup, nothing to check. */
const SKIP = /(\.test\.ts|\.lab\.tsx|fixture\.ts|\.d\.ts)$/

function files(dir: string, out: string[] = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)

    if (entry.isDirectory()) files(path, out)
    else if (/\.(tsx|css)$/.test(entry.name) && !SKIP.test(entry.name)) out.push(path)
  }

  return out
}

type Hit = { file: string; line: number; rule: string; text: string }

const allowed = (lines: string[], index: number) => /kit-allow:/.test(lines[index] ?? "") || /kit-allow:/.test(lines[index - 1] ?? "")

const PX = /-?\d*\.?\d+px/
/** The properties whose value must come from the scale. `0`, `auto`, percentages and `var(--qk-*)` pass. */
const SCALED = /^\s*(margin(?:-[a-z]+)?|padding(?:-[a-z]+)?|gap|row-gap|column-gap|font-size|border-radius)\s*:\s*(.+?);?\s*$/

function css(file: string, text: string): Hit[] {
  const lines = text.split("\n")
  const hits: Hit[] = []
  let selector = ""

  lines.forEach((line, index) => {
    if (/\{\s*$/.test(line) && !line.trim().startsWith("@") && !line.trim().startsWith("/*")) selector = line.trim()

    const where = (rule: string) => hits.push({ file, line: index + 1, rule, text: line.trim() })

    if (allowed(lines, index)) return

    const scaled = SCALED.exec(line)

    if (scaled && PX.test(scaled[2] ?? "")) where(`raw px in ${scaled[1]}: use a kit token (var(--qk-s-*), --qk-text-*, --qk-radius-*)`)

    // A control drawn by hand: its element is styled in a screen's own CSS.
    if (/\{\s*$/.test(line) && /(^|[\s>+~,(])(button|input|select|textarea)(?![\w-])/.test(line.replace(/\[[^\]]*\]/g, "")))
      where("a screen styles a button, input, select or textarea: use the kit's Button, TextField, Select, Toggle")

    if (/\.qs-[a-z]/.test(line) && /\{\s*$/.test(line)) where("the old `qs-` vocabulary: use the kit")

    void selector
  })

  return hits
}

const RAW_ELEMENT = /<(button|input|select|textarea)([\s>/]|$)/
const STYLE_MEASURE = /style=\{\{[^}]*(margin|padding|gap|width|height|top|left|right|bottom|font-size|"font-size"|border-radius|\d+px)/

function tsx(file: string, text: string): Hit[] {
  const lines = text.split("\n")
  const hits: Hit[] = []

  lines.forEach((line, index) => {
    if (allowed(lines, index)) return

    const where = (rule: string) => hits.push({ file, line: index + 1, rule, text: line.trim() })

    if (RAW_ELEMENT.test(line)) where("a hand-made control: use the kit's Button, TextField, SecretField, Toggle, Checkbox, Select, Segmented")

    if (STYLE_MEASURE.test(line)) where("an inline measure: space with Stack/Inline gap, Section, Row")

    if (/class=(\{)?["`][^"`]*\bqs-/.test(line)) where("the old `qs-` vocabulary: use the kit")
  })

  return hits
}

export function disciplineHits(root = quiet): Hit[] {
  return SCOPE.flatMap((name) => files(join(root, name))).flatMap((file) => {
    const rel = relative(root, file)

    if (rel.startsWith(KIT) || NOT_YET_MIGRATED.some((entry) => (entry.endsWith("/") ? rel.startsWith(entry) : rel === entry))) return []

    const text = readFileSync(file, "utf8")

    return file.endsWith(".css") ? css(rel, text) : tsx(rel, text)
  })
}

describe("Quiet screens are built from the kit", () => {
  test("no raw spacing, hand-made controls, inline measures or qs- classes", () => {
    const hits = disciplineHits()
    const report = hits.map((hit) => `${hit.file}:${hit.line}  ${hit.rule}\n    ${hit.text}`).join("\n")

    expect(report).toBe("")
  })

  test("the rules catch what they are for", () => {
    expect(css("x.css", ".a {\n  padding: 12px 28px;\n}")).toHaveLength(1)
    expect(css("x.css", ".a {\n  padding: var(--qk-s-3) 0;\n}")).toHaveLength(0)
    expect(css("x.css", ".a {\n  gap: 6px;\n}")).toHaveLength(1)
    expect(css("x.css", ".a {\n  font-size: 13.5px;\n}")).toHaveLength(1)
    expect(css("x.css", ".a button {\n  color: red;\n}")).toHaveLength(1)
    expect(css("x.css", '.a [aria-label="button"] {\n  color: red;\n}')).toHaveLength(0)
    expect(css("x.css", ".a {\n  /* kit-allow: the artboard's own 5px */\n  margin-top: 5px;\n}")).toHaveLength(0)
    expect(tsx("x.tsx", "<button type=\"button\">x</button>")).toHaveLength(1)
    expect(tsx("x.tsx", "<Button>x</Button>")).toHaveLength(0)
    expect(tsx("x.tsx", '<input type="text" />')).toHaveLength(1)
    expect(tsx("x.tsx", "<div style={{ margin: 4 }} />")).toHaveLength(1)
    expect(tsx("x.tsx", '<div class="qs-row" />')).toHaveLength(1)
  })

  test("a file in NOT_YET_MIGRATED still has something to migrate", () => {
    const stale = NOT_YET_MIGRATED.filter((entry) => {
      const path = join(quiet, entry)

      try {
        const text = readFileSync(path, "utf8")

        return (path.endsWith(".css") ? css(entry, text) : tsx(entry, text)).length === 0
      } catch {
        return true
      }
    })

    expect(stale.map((entry) => `${entry}: clean or gone, remove it from NOT_YET_MIGRATED`).join("\n")).toBe("")
  })
})

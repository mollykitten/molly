import { Glob } from "bun"
import { describe, expect, test } from "bun:test"
import { CHECKS, type Stays } from "@opencode/ui/i18n/parity-checks"

// Every plugin that ships a Russian catalog keeps it in step with the English one, key for key and {{placeholder}} for
// {{placeholder}}: the same checks as packages/app/src/runtime/i18n/parity.test.ts (docs/molly/i18n-ru.md). A plugin
// with `i18n/ru.ts` is picked up here without being listed.

type Catalog = Record<string, string>

const PLUGINS = [...new Glob("*/i18n/ru.ts").scanSync({ cwd: import.meta.dir })].map((file) => file.split("/")[0]).sort()

/** Catalog texts that stay English on purpose, per plugin. A text equal to the English one fails unless it is here. */
const STAYS_ENGLISH = new Map<string, readonly Stays[]>([
  ["ambient", [{ reason: "`build` is an agent id, shown as in the config", keys: ["preview.agent"] }]],
  ["btw", [{ reason: "`/btw` is the command as it is typed", keys: ["tab.title"] }]],
  ["inspector", [
    { reason: "`main` is the branch name", keys: ["folders.main"] },
    { reason: "PR is the standard abbreviation (docs/molly/i18n-ru.md)", keys: ["linked.pr"] },
  ]],
  ["ssh", [{ reason: "SSH is the protocol's name, and the placeholder is a command as it is typed", keys: ["label", "placeholder"] }]],
  ["team", [{ reason: "Brain and Advisor are role names (docs/molly/i18n-ru.md)", keys: ["brain.label", "advisor.label"] }]],
])

/**
 * Catalogs that came with upstream (Molly did not write them): their Russian is upstream's and has gaps, keys missing
 * and texts left in English. The two checks that gap-fill would fail are skipped for them, and only for them; a plugin
 * that is not here passes every check. Shrink this list when upstream catches up or Molly takes a catalog over.
 */
const UPSTREAM_GAPS: Record<string, readonly string[]> = Object.fromEntries(
  ["browser", "context", "debug", "details", "file", "review", "terminal", "updater", "wsl"].map((name) => [
    name,
    ["every English key has a Russian one", "a key that is not translated", "the allowlist has no dead entries"],
  ]),
)

describe("the plugins have a Russian catalog", () => {
  test("found by the glob", () => {
    expect(PLUGINS.length).toBeGreaterThan(0)
  })
})

describe.each(PLUGINS)("%s: Russian catalog", (name) => {
  for (const check of CHECKS.filter((item) => !UPSTREAM_GAPS[name]?.some((skipped) => item.name.startsWith(skipped)))) {
    test(check.name, async () => {
      const english: Catalog = (await import(`./${name}/i18n/en`)).default
      const russian: Catalog = (await import(`./${name}/i18n/ru`)).default

      expect(check.run(english, russian, STAYS_ENGLISH.get(name) ?? [])).toEqual([])
    })
  }
})

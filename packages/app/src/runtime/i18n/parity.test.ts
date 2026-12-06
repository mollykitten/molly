import { describe, expect, test } from "bun:test"
import { dict as uiEn } from "@opencode/ui/i18n/en"
import { dict as uiRu } from "@opencode/ui/i18n/ru"
import { dict as en } from "./en"
import { dict as ru } from "./ru"

// English and Russian say the same things: every key in one is in the other, with the same {{placeholders}}, and every
// plural has the four Russian forms. Add a key to en.ts and ru.ts in the same change (docs/molly/i18n-ru.md).

type Dictionary = Record<string, string>

const PLURAL_RU = ["one", "few", "many", "other"] as const

/** What English has that Russian must have as well: a `.one`/`.other` pair becomes `.one`, `.few`, `.many`, `.other`. */
function expected(english: Dictionary) {
  const keys = new Set<string>()

  for (const key of Object.keys(english)) {
    const match = key.match(/^(.*)\.(one|other)$/)

    if (match && `${match[1]}.one` in english && `${match[1]}.other` in english) {
      for (const form of PLURAL_RU) keys.add(`${match[1]}.${form}`)
      continue
    }

    keys.add(key)
  }

  return keys
}

function placeholders(value: string) {
  return [...new Set([...value.matchAll(/{{\s*([^}\s]+)\s*}}/g)].map((match) => match[1]))].sort()
}

/** The English text a Russian key answers: a plural form is compared with the English form of the same kind. */
function source(english: Dictionary, key: string) {
  const match = key.match(/^(.*)\.(one|few|many|other)$/)

  if (match && `${match[1]}.one` in english && `${match[1]}.other` in english)
    return { value: english[`${match[1]}.${match[2] === "one" ? "one" : "other"}`], plural: match[2] }

  return { value: english[key], plural: undefined }
}

/**
 * Keys whose Russian text is the English text on purpose: a name, a product term, a literal that is the same in both
 * languages. Anything else that is not translated fails. The reason is the point: write it. A `prefix` covers a family.
 */
type Stays = { reason: string; keys?: readonly string[]; prefix?: string }

const STAYS_ENGLISH: readonly Stays[] = [
  {
    reason: "Product and feature names: Molly, Bench, and the About title",
    keys: [
      "quiet.memory.topbar.suffix",
      "quiet.onboarding.step.welcome",
      "quiet.extensions.scope.molly",
      "quiet.error.version",
      "new-session.status.version",
      "settings.about.title",
      "quiet.settings.nav.bench",
      "quiet.bench.title",
      "desktop.menu.app",
      "voice.assistant",
    ],
  },
  {
    reason: "Standard abbreviations and format names that are written the same in Russian",
    keys: [
      "command.category.mcp",
      "model.details.input.pdf",
      "settings.plugins.part.tui",
      "quiet.extensions.form.http",
      "common.ok",
      "quiet.git.popover",
      "session.header.open.finder",
    ],
  },
  {
    reason: "Slot ids and sampling parameters are config values and stay as written in the config file",
    keys: [
      "quiet.models.slot.fast",
      "quiet.models.slot.standard",
      "quiet.models.slot.advisor",
      "quiet.models.profiles.sets.topP",
      "quiet.models.profiles.sets.topK",
    ],
  },
  {
    reason: "worktree stays Latin (docs/molly/i18n-ru.md)",
    keys: [
      "quiet.environments.summary.worktree",
      "quiet.environments.worktree.title",
      "quiet.session.worktree",
      "quiet.env.hint.worktree",
      "command.category.workspace",
      "session.new.workspace.existingLabel",
      "settings.workspaces.count.one",
    ],
  },
  {
    reason: "pull request stays Latin (docs/molly/i18n-ru.md)",
    keys: ["quiet.subsessions.pr", "quiet.git.state.unknown", "quiet.git.chip", "quiet.git.sidebar"],
  },
  {
    reason: "File names are not translated",
    keys: ["quiet.claudeImport.tab.instructions", "quiet.claudeImport.kind.instructions"],
  },
  {
    reason: "Example values in input placeholders: URLs and names that are only an example of the format",
    keys: [
      "dialog.server.add.placeholder",
      "dialog.server.add.namePlaceholder",
      "quiet.environments.name.placeholder",
      "quiet.clone.placeholder",
      "server.connect.link.placeholder",
    ],
  },
  {
    reason: "OpenCode's own services keep their names (Go, Zen, Console)",
    keys: [
      "dialog.model.group.go",
      "dialog.model.plan.go",
      "usage.section.go",
      "usage.section.console",
      "provider.connect.opencode.name",
    ],
  },
  {
    reason: "Tool names are identifiers in permission rules (`bash`, `glob`, ...), shown as they are written there",
    prefix: "settings.permissions.tool.",
  },
  { reason: "Keyboard key caps are labelled the same in Russian", prefix: "common.key." },
  { reason: "Sound names are the file names of the bundled sounds", prefix: "sound.option." },
  { reason: "Provider names", prefix: "model.provider." },
]

const covers = (entry: Stays, key: string) => entry.keys?.includes(key) === true || (entry.prefix !== undefined && key.startsWith(entry.prefix))

/** A value with no Latin word of its own (a number, a symbol, a placeholder) is the same in every language. */
function hasWords(value: string) {
  return /[A-Za-z]{2,}/.test(value.replace(/{{[^}]+}}/g, "").replace(/`[^`]*`/g, ""))
}

function compare(label: string, english: Dictionary, russian: Dictionary, allow: readonly Stays[]) {
  describe(label, () => {
    const want = expected(english)

    test("every English key has a Russian one", () => {
      expect([...want].filter((key) => !(key in russian))).toEqual([])
    })

    test("Russian has nothing English does not (a plural form is the only exception)", () => {
      expect(Object.keys(russian).filter((key) => !want.has(key))).toEqual([])
    })

    test("{{placeholders}} are the same", () => {
      const bad = Object.keys(russian).flatMap((key) => {
        if (!want.has(key)) return []

        const { value, plural } = source(english, key)
        const found = placeholders(russian[key])
        const wanted = placeholders(value)

        // A Russian "one" may say "один навык" for "{{count}} skill"; it still never names a placeholder English lacks.
        const ok =
          plural === "one"
            ? found.every((name) => wanted.includes(name))
            : JSON.stringify(found) === JSON.stringify(wanted)

        return ok ? [] : [`${key}: English {{${wanted.join("}} {{")}}}, Russian {{${found.join("}} {{")}}}`]
      })

      expect(bad).toEqual([])
    })

    test("a plural form that counts keeps {{count}}", () => {
      const bad = Object.keys(english)
        .filter((key) => key.endsWith(".other") && english[key].includes("{{count}}"))
        .flatMap((key) => PLURAL_RU.map((form) => key.replace(/\.other$/, `.${form}`)))
        .filter((key) => key in russian && !key.endsWith(".one") && !russian[key].includes("{{count}}"))

      expect(bad).toEqual([])
    })

    test("a key that is not translated is on the allowlist, and the allowlist has no dead entries", () => {
      const same = Object.keys(russian).filter((key) => {
        const { value } = source(english, key)

        return value !== undefined && russian[key] === value && hasWords(value)
      })

      expect(same.filter((key) => !allow.some((entry) => covers(entry, key)))).toEqual([])
      // An entry that no longer matches anything was translated since: it comes off the list.
      expect(allow.flatMap((entry) => (same.some((key) => covers(entry, key)) ? [] : [entry.reason]))).toEqual([])
    })

    test("only the product's own name is Molly: OpenCode appears in Russian only where it does in English", () => {
      const bad = Object.keys(russian).filter((key) => {
        const { value } = source(english, key)

        return /OpenCode/i.test(russian[key]) && !/OpenCode/i.test(value ?? "")
      })

      expect(bad).toEqual([])
    })

    test("a phrase starts with a capital and goes on in lower case (no Title Case)", () => {
      const plain = (value: string) =>
        NAMES.reduce((text, name) => text.replaceAll(name, ""), value.replace(/{{[^}]+}}/g, "")).replace(
          /(^|[.!?…:]\s+)\p{Lu}\p{Ll}+/gu,
          "$1",
        )

      const bad = Object.keys(russian).filter((key) =>
        /(^|[^\p{L}])\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+/u.test(plain(russian[key])),
      )

      expect(bad).toEqual([])
    })
  })
}

/** Proper names that legitimately put two capitals in a row. */
const NAMES = ["Claude Code", "Claude Agent", "Extra Usage", "Code Mode", "OpenCode Go", "OpenCode Zen", "OpenCode Console", "OpenCode Free", "Claude Desktop", "SIL Open Font License"]

const UI_STAYS_ENGLISH: readonly Stays[] = [
  { reason: "Tool names are identifiers, shown as they are written in permission rules", prefix: "ui.tool." },
  { reason: "Example value in an input placeholder", keys: ["ui.redirectPaste.placeholder"] },
]

compare("app dictionary", en, ru, STAYS_ENGLISH)

compare("ui dictionary", uiEn, uiRu, UI_STAYS_ENGLISH)

import { describe, expect, test } from "bun:test"
import { CHECKS, type Stays } from "@opencode/ui/i18n/parity-checks"
import { dict as uiEn } from "@opencode/ui/i18n/en"
import { dict as uiRu } from "@opencode/ui/i18n/ru"
import { dict as en } from "./en"
import { dict as ru } from "./ru"

// English and Russian say the same things: every key in one is in the other, with the same {{placeholders}}, and every
// plural has the four Russian forms. Add a key to en.ts and ru.ts in the same change (docs/molly/i18n-ru.md). The checks
// are shared with the plugin catalogs (packages/gui-plugins/src/ru-parity.test.ts) in @opencode/ui/i18n/parity-checks.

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
    ],
  },
  {
    reason: "Names of other products: Git, and Finder (the macOS app, which Russian macOS also calls Finder)",
    keys: ["quiet.git.popover", "session.header.open.finder"],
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
      "quiet.place.worktree",
      "command.category.workspace",
      "session.new.workspace.existingLabel",
      "settings.workspaces.count.one",
    ],
  },
  {
    reason: "pull request and merge request stay Latin (docs/molly/i18n-ru.md)",
    keys: [
      "quiet.subsessions.pr",
      "quiet.git.state.unknown",
      "quiet.git.chip",
      "quiet.git.sidebar",
      "quiet.git.state.unknown.gitlab",
      "quiet.git.chip.gitlab",
      "quiet.git.sidebar.gitlab",
    ],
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

function compare(label: string, english: Record<string, string>, russian: Record<string, string>, allow: readonly Stays[]) {
  describe(label, () => {
    for (const check of CHECKS) test(check.name, () => expect(check.run(english, russian, allow)).toEqual([]))
  })
}

const UI_STAYS_ENGLISH: readonly Stays[] = [
  { reason: "Tool names are identifiers, shown as they are written in permission rules", prefix: "ui.tool." },
  { reason: "Example value in an input placeholder", keys: ["ui.redirectPaste.placeholder"] },
]

compare("app dictionary", en, ru, STAYS_ENGLISH)

compare("ui dictionary", uiEn, uiRu, UI_STAYS_ENGLISH)

import { Frame } from "./fixture/frame"
import { extensionsNav } from "./fixture/extensions"
import { presets as desktopPresets } from "./environments/fixture"
import { QuietClaudeImport } from "./claude-import/panel"
import { createClaudeImportController } from "./claude-import/controller"
import type { ClaudeImportDeps } from "./claude-import/driver"
import type { Phase } from "./claude-import/machine"
import type { PresetsPhase } from "./claude-import/presets"
import { deploy, emptyScan, fakeDeps, filesystem, instructions, linear, pdfNotes, postgres, ready, report, reviewer, scout, ticked } from "./claude-import/fixture"
import { NOTHING, type Tab } from "./claude-import/view"

// Settings → Import from Claude Code on invented content: no server, the real components. The panel takes the place of the
// page it was opened from (Extensions or About), so it sits in Extensions' frame. `?globals=theme:dark|light` picks the scheme.

export default {
  title: "Quiet/Claude import",
  id: "quiet-claude-import",
  parameters: { layout: "fullscreen" },
}

const topbar = { type: "title", text: "Settings", suffix: "Extensions" } as const

function Page(props: { phase?: Phase; presets?: PresetsPhase; tab?: Tab; deps?: ClaudeImportDeps }) {
  const controller = createClaudeImportController(props.deps ?? fakeDeps(), { phase: props.phase, presets: props.presets })

  return (
    <Frame screen="settings" page="extensions" topbar={topbar} nav={extensionsNav}>
      <QuietClaudeImport
        phase={controller.phase()}
        presets={controller.presets()}
        actions={controller.actions}
        initialTab={props.tab}
        onClose={() => {}}
      />
    </Frame>
  )
}

/** The agents of Claude Code: two ticked (one is a new agent, one has the name of a built-in role), one already in Molly, one of the user's own with the same name. */
export const ClaudeImportAgents = {
  render: () => <Page tab="agent" phase={ready(ticked(reviewer, scout))} />,
}

/** Skills of the user and of a plugin; one changed since it was imported, and the segment that decides what happens to it. */
export const ClaudeImportSkills = {
  render: () => <Page tab="skill" phase={ready(ticked(deploy, [pdfNotes, "replace"]))} />,
}

/** Servers: a secret is only a name, a project's server waits for approval in Molly, one cannot be ticked. */
export const ClaudeImportMcp = {
  render: () => <Page tab="mcp" phase={ready(ticked(linear, postgres))} />,
}

/** CLAUDE.md changed since it was imported on a day; Replace is what it does unless told otherwise. */
export const ClaudeImportClaudeMd = {
  render: () => <Page tab="instructions" phase={ready(ticked(instructions))} />,
}

/** After the import: what went where, what came with a note, and what was left out and why. */
export const ClaudeImportReport = {
  render: () => <Page phase={{ type: "report", attempt: 3, report, scan: undefined }} />,
}

/** A machine that has no Claude Code setup: every tab says what it looked for. */
export const ClaudeImportEmpty = {
  render: () => <Page tab="agent" phase={ready(undefined, emptyScan)} />,
}

/** Claude Desktop's presets, read when their tab opens. */
export const ClaudeImportPresets = {
  render: () => (
    <Page
      tab="presets"
      phase={ready()}
      deps={fakeDeps({ presets: async () => desktopPresets })}
    />
  ),
}

/** The first read and a read that failed. */
export const ClaudeImportLoading = {
  render: () => <Page phase={{ type: "scanning", attempt: 1, selection: NOTHING }} />,
}

export const ClaudeImportFailed = {
  render: () => <Page phase={{ type: "failed", attempt: 1, reason: "The server does not know the import yet. Update Molly and try again." }} />,
}

/** On a memory instead of a server: opens by itself, reads, ticks, imports, and "Import more" goes back to the list. */
export const ClaudeImportInteractive = {
  render: () => <Page tab="agent" />,
}

/** Embedded in the first-run setup: no title, no way back of its own. */
export const ClaudeImportEmbedded = {
  render: () => {
    const controller = createClaudeImportController(fakeDeps(), { phase: ready(ticked(filesystem)) })

    return (
      <Frame screen="settings" page="extensions" topbar={topbar} nav={extensionsNav}>
        <QuietClaudeImport phase={controller.phase()} presets={controller.presets()} actions={controller.actions} embedded onClose={() => {}} />
      </Frame>
    )
  },
}

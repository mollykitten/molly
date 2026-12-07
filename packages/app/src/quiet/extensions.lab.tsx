import { Frame } from "./fixture/frame"
import { approvalNone, extensionsNav, extensionsProps, integrityBlocked, integrityHeld, mcpRows, reviewKeyChanged, reviewServer, reviewSkill, shortcutsNav } from "./fixture/extensions"
import { QuietExtensions } from "./settings/extensions"
import { mcpLines } from "./settings/extensions-view"
import { QuietShortcuts, type ShortcutsProps } from "./settings/shortcuts"
import { createSignal } from "solid-js"
import type { KeybindGroup } from "./settings/shortcuts-controller"

// Settings → Extensions and Shortcuts on sample content: no server, the real components. There is no artboard for these
// pages; `?globals=theme:dark|light` picks the scheme, as for the other Settings pages.

export default {
  title: "Quiet/Settings Extensions",
  id: "quiet-settings-extensions",
  parameters: { layout: "fullscreen" },
}

const extensionsTopbar = { type: "title", text: "Settings", suffix: "Extensions" } as const

const shortcutsTopbar = { type: "title", text: "Settings", suffix: "Shortcuts" } as const

/** A project whose servers wait for approval, a server that needs a sign-in, one that failed, one switched off. */
export const Extensions = {
  render: () => (
    <Frame screen="settings" page="extensions" topbar={extensionsTopbar} nav={extensionsNav}>
      <QuietExtensions {...extensionsProps()} />
    </Frame>
  ),
}

/** Everything approved: the project's servers run like the user's. */
export const ExtensionsApproved = {
  render: () => (
    <Frame screen="settings" page="extensions" topbar={extensionsTopbar} nav={extensionsNav}>
      <QuietExtensions
        {...extensionsProps({
          approval: approvalNone,
          mcp: mcpLines(mcpRows.map((row) => (row.state === "waiting" ? { ...row, state: "connected" as const, tools: [{ name: "query" }] } : row))),
        })}
      />
    </Frame>
  ),
}

/** What leaves nothing to approve (a link out of a skill's folder), and the reasons that say why an item is held. */
export const ExtensionsBlocked = {
  render: () => (
    <Frame screen="settings" page="extensions" topbar={extensionsTopbar} nav={extensionsNav}>
      <QuietExtensions
        {...extensionsProps({
          approval: approvalNone,
          integrity: integrityBlocked,
          mcp: mcpLines(mcpRows.map((row) => (row.name === "playwright" ? { ...row, state: "waiting" as const } : row))),
        })}
      />
    </Frame>
  ),
}

/** A skill edited after it was approved, an agent put in by hand and a server edited outside Molly: none of them loads. */
export const ExtensionsChanged = {
  render: () => (
    <Frame screen="settings" page="extensions" topbar={extensionsTopbar} nav={extensionsNav}>
      <QuietExtensions
        {...extensionsProps({
          approval: approvalNone,
          integrity: integrityHeld,
          mcp: mcpLines(mcpRows.map((row) => (row.name === "playwright" ? { ...row, state: "waiting" as const } : row))),
        })}
      />
    </Frame>
  ),
}

/** "Review and approve" open on a changed skill: the files that differ. */
export const ExtensionsReviewSkill = {
  render: () => (
    <Frame screen="settings" page="extensions" topbar={extensionsTopbar} nav={extensionsNav}>
      <QuietExtensions {...extensionsProps({ approval: approvalNone, integrity: integrityHeld, review: reviewSkill })} />
    </Frame>
  ),
}

/** The same on a server: its command and a variable, by name, never a value. */
export const ExtensionsReviewServer = {
  render: () => (
    <Frame screen="settings" page="extensions" topbar={extensionsTopbar} nav={extensionsNav}>
      <QuietExtensions {...extensionsProps({ approval: approvalNone, integrity: integrityHeld, review: reviewServer })} />
    </Frame>
  ),
}

/** The same after the key changed: no list to compare, a warning, and the server's target to read. */
export const ExtensionsReviewKeyChanged = {
  render: () => (
    <Frame screen="settings" page="extensions" topbar={extensionsTopbar} nav={extensionsNav}>
      <QuietExtensions {...extensionsProps({ approval: approvalNone, integrity: integrityBlocked, review: reviewKeyChanged })} />
    </Frame>
  ),
}

/** A fresh install: nothing added yet. */
export const ExtensionsEmpty = {
  render: () => (
    <Frame screen="settings" page="extensions" topbar={extensionsTopbar} nav={extensionsNav}>
      <QuietExtensions {...extensionsProps({ mcp: [], plugins: [], skills: [], integrity: [], approval: approvalNone, projects: [], project: "" })} />
    </Frame>
  ),
}

const groups: KeybindGroup[] = ["General", "Session", "Navigation"]

const rows: Record<KeybindGroup, [string, string, string][]> = {
  General: [
    ["command.palette", "Search everything", "⌘K"],
    ["settings.open", "Open settings", "⌘,"],
    ["sidebar.toggle", "Toggle sidebar", "⌘B"],
  ],
  Session: [
    ["session.new", "New session", "⌘⇧S"],
    ["session.undo", "Undo the last message", ""],
    ["session.compact", "Compact the session", "⌘⇧C"],
  ],
  Navigation: [
    ["file.open", "Open a file", "⌘P"],
    ["terminal.toggle", "Toggle terminal", "⌃`"],
  ],
  "Model and agent": [],
  Terminal: [],
  Prompt: [],
}

function ShortcutsStory(props: { recording?: string; notice?: boolean }) {
  const [custom, setCustom] = createSignal(new Set(["settings.open"]))
  const all = () => groups.flatMap((group) => rows[group])

  const props2: ShortcutsProps = {
    groups,
    filtered: (query) => {
      const needle = query.trim().toLowerCase()

      return new Map(
        groups.map((group) => [
          group,
          rows[group].filter(([, title, keys]) => !needle || title.toLowerCase().includes(needle) || keys.toLowerCase().includes(needle)).map(([id]) => id),
        ]),
      )
    },
    title: (id) => all().find(([item]) => item === id)?.[1] ?? id,
    keybind: (id) => all().find(([item]) => item === id)?.[2] ?? "",
    active: props.recording ?? null,
    prefix: "",
    extendable: () => false,
    custom: (id) => custom().has(id),
    hasOverrides: custom().size > 0,
    notice: props.notice ? { title: "Shortcut already in use", description: "⌘B is already assigned to Toggle sidebar." } : undefined,
    onCapture: () => undefined,
    onExtend: () => undefined,
    onUnbind: () => undefined,
    onResetOne: (id) => setCustom((current) => new Set([...current].filter((item) => item !== id))),
    onResetAll: () => setCustom(new Set()),
  }

  return (
    <Frame screen="settings" page="shortcuts" topbar={shortcutsTopbar} nav={shortcutsNav}>
      <QuietShortcuts {...props2} />
    </Frame>
  )
}

/** One shortcut the user changed (Reset beside it), one command with none. */
export const Shortcuts = { render: () => <ShortcutsStory /> }

/** Recording a key for Undo, after a press that clashed with another command. */
export const ShortcutsRecording = { render: () => <ShortcutsStory recording="session.undo" notice /> }

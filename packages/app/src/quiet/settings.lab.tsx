import { benchCompare, benchNav, benchRuns, decisions, projects, safety, safetyNav } from "./fixture/settings"
import { createFakeSafety } from "./fixture/settings-fake"
import { Frame } from "./fixture/frame"
import { QuietBench } from "./settings/bench"
import { QuietDeveloperSandbox } from "./settings/developer"
import { noSafetyActions } from "./settings/model"
import { QuietSafety } from "./settings/safety"
import { QuietNotifications } from "./settings/notifications"
import { createSignal } from "solid-js"

// Screens 16 (Safety) and 15 (Bench) on the artboards' sample content: no server, the real components. The fidelity
// suite measures these states (quiet-fidelity/), and `?globals=theme:dark|light` picks the scheme.

export default {
  title: "Quiet/Settings",
  id: "quiet-settings",
  parameters: { layout: "fullscreen" },
}

export const Safety = {
  render: () => (
    <Frame screen="settings" page="safety" topbar={{ type: "title", text: "Settings", suffix: "Safety" }} nav={safetyNav}>
      <QuietSafety
        safety={safety}
        decisions={decisions}
        filter="all"
        projects={projects}
        project="acme-kit"
        canOpen
        actions={noSafetyActions}
      />
    </Frame>
  ),
}

export const Bench = {
  render: () => (
    <Frame screen="settings" page="bench" topbar={{ type: "title", text: "Settings", suffix: "Developer" }} nav={benchNav}>
      <QuietBench
        runs={benchRuns}
        dir="~/.molly/bench/runs"
        tasks={24}
        a="stock-glm"
        b="molly-glm"
        compare={benchCompare}
        onPick={() => {}}
      />
    </Frame>
  ),
}

/** The advanced sandbox switch of the Developer page, below Bench; it keeps its state in the page. Not measured. */
function DeveloperSandboxLab() {
  const [off, setOff] = createSignal(false)

  return <QuietDeveloperSandbox off={off()} onChange={setOff} />
}

export const DeveloperSandbox = {
  render: () => (
    <Frame screen="settings" page="bench" topbar={{ type: "title", text: "Settings", suffix: "Developer" }} nav={benchNav}>
      <DeveloperSandboxLab />
    </Frame>
  ),
}

/** The Safety page with a memory instead of a server: the controls change it, as `behavior.mjs` checks. */
export const SafetyInteractive = {
  render: () => {
    const fake = createFakeSafety()

    return (
      <Frame screen="settings" page="safety" topbar={{ type: "title", text: "Settings", suffix: "Safety" }} nav={safetyNav}>
        <QuietSafety {...fake} />
      </Frame>
    )
  },
}

/** The profile is not approved yet: the Trust row shows. */
export const SafetyUntrusted = {
  render: () => {
    const fake = createFakeSafety("unapproved")

    return (
      <Frame screen="settings" page="safety" topbar={{ type: "title", text: "Settings", suffix: "Safety" }} nav={safetyNav}>
        <QuietSafety {...fake} />
      </Frame>
    )
  },
}

/** The Safety page with the "Self-improvement" section below, which `Safety` leaves out: it is measured against a mockup. */
function SafetyLearningLab(props: { apply: "auto" | "ask" }) {
  const fake = createFakeSafety()
  const [apply, setApply] = createSignal(props.apply)

  return <QuietSafety {...fake} learning={{ apply: apply(), onApply: setApply }} />
}

export const SafetyLearning = {
  render: () => (
    <Frame
      screen="settings"
      page="safety"
      topbar={{ type: "title", text: "Settings", suffix: "Safety" }}
      nav={safetyNav}
    >
      <SafetyLearningLab apply="auto" />
    </Frame>
  ),
}

/** The same with the switch off: the learner asks before it changes anything. */
export const SafetyLearningAsk = {
  render: () => (
    <Frame
      screen="settings"
      page="safety"
      topbar={{ type: "title", text: "Settings", suffix: "Safety" }}
      nav={safetyNav}
    >
      <SafetyLearningLab apply="ask" />
    </Frame>
  ),
}

// The Notifications block of Appearance on its own, with switches that keep their state in the page. Not measured.
function NotificationsLab() {
  const [on, setOn] = createSignal({ finished: true, attention: true, failed: true, sound: false })

  const row = (key: "finished" | "attention" | "failed" | "sound", quiet: string, title: string, hint: string) => ({
    quiet,
    title,
    hint,
    get checked() {
      return on()[key]
    },
    onChange: (checked: boolean) => setOn((value) => ({ ...value, [key]: checked })),
  })

  return (
    <QuietNotifications
      title="Notifications"
      hint="System notifications and the Dock badge, while you are away from a session."
      rows={[
        row("finished", "notifyFinished", "Notify when a session finishes", "A notification when a session ends its turn."),
        row("attention", "notifyAttention", "Notify when a session needs approval or an answer", "Approvals, sandbox requests and questions. The Dock badge counts them."),
        row("failed", "notifyFailed", "Notify when a session fails", "A notification when a session stops with an error."),
        row("sound", "notifySound", "Play a sound", "A short sound with each notification. Off by default."),
      ]}
    />
  )
}

export const Notifications = {
  render: () => (
    <Frame screen="settings" page="appearance" topbar={{ type: "title", text: "Settings", suffix: "Appearance" }} nav={safetyNav}>
      <NotificationsLab />
    </Frame>
  ),
}

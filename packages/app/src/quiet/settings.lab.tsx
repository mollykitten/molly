import { benchCompare, benchNav, benchRuns, decisions, projects, safety, safetyNav } from "./fixture/settings"
import { createFakeSafety } from "./fixture/settings-fake"
import { Frame } from "./fixture/frame"
import { QuietBench } from "./settings/bench"
import { noSafetyActions } from "./settings/model"
import { QuietSafety } from "./settings/safety"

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
        project="sota-client"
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

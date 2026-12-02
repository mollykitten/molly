import { benchCompare, benchNav, benchRuns, decisions, projects, safety, safetyNav } from "./fixture/settings"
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

import en from "./i18n/en"
import inspectorStyles from "./inspector.css?inline"
import { sampleChrome } from "./mock"
import { HeaderStatus, InspectorView, type Translate } from "./view"

const docs = `### Overview
The session inspector (screen 07 of the Quiet design) and the two header statuses. It renders the sample state of the
development flag: Waiting for you, Changes, Checks, Plan, Team, Learned today and the context meter.`

// Substitutes {{name}} in the English catalog, like the plugin's ctx.t.
const t: Translate = (key, params) =>
  en[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""))

const changes = [
  { file: "vpn/tunnel_controller.dart", additions: 6, deletions: 2 },
  { file: "test/vpn/netswitch_test.dart", additions: 24, deletions: 0 },
]

export default {
  title: "Plugins/Inspector",
  id: "plugins-inspector",
  tags: ["autodocs"],
  parameters: { docs: { description: { component: docs } } },
  render: () => (
    <div style={{ display: "flex", "flex-direction": "column", gap: "16px", padding: "16px", "max-width": "420px", zoom: "var(--lab-zoom, 1)" }}>
      <style>{inspectorStyles}</style>
      <HeaderStatus t={t} chrome={sampleChrome} />
      <HeaderStatus t={t} chrome={{ sandbox: "off", checks: { state: "round", round: 2, of: 3 } }} />
      <div
        style={{
          border: "1px solid var(--v2-quiet-line-soft, var(--v2-border-border-base))",
          "border-radius": "18px",
          background: "var(--v2-quiet-card, var(--v2-background-bg-layer-01))",
        }}
      >
        <InspectorView t={t} demo changes={changes} chrome={sampleChrome} onFullDiff={() => undefined} />
      </div>
    </div>
  ),
}

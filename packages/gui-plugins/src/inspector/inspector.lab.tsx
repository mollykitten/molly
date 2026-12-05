import en from "./i18n/en"
import inspectorStyles from "./inspector.css?inline"
import { sampleChrome } from "./mock"
import { HeaderStatus, type Translate } from "./view"

const docs = `### Overview
The two header statuses of the session (sandbox and judge), on the sample state of the development flag. The inspector
itself (screen 07) is the Lab state \`quiet-shell--inspector\`.`

// Substitutes {{name}} in the English catalog, like the plugin's ctx.t.
const t: Translate = (key, params) =>
  en[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""))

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
      <HeaderStatus t={t} chrome={{ sandbox: "on", permission: "acceptEdits" }} />
      <HeaderStatus t={t} chrome={{ sandbox: "on", permission: "auto" }} />
      <HeaderStatus t={t} chrome={{ sandbox: "on", permission: "bypass" }} />
    </div>
  ),
}

import { QuietInspector, quietServersSection, type QuietInspectorModel } from "@opencode/gui-plugins/inspector/quiet"
import type { MollyPreview } from "@opencode/schema/molly-preview"
import { Frame } from "./fixture/frame"
import { sessionNav } from "./fixture/mockup"

// The Servers section of the session inspector: launch files that wait for the person, the servers that run, and files that
// changed after they were approved. The same section and builder as the app, on fixtures; `?globals=theme:dark|light`.

export default {
  title: "Quiet/Servers",
  id: "quiet-servers",
  parameters: { layout: "fullscreen" },
}

const t = (key: string, params?: Record<string, string | number>) =>
  (words.get(key) ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""))

const words = new Map([
  ["servers.title", "Servers"],
  [
    "servers.approval.new",
    "This project has launch files that run these commands. Check them before an agent starts anything.",
  ],
  ["servers.approval.changed", "The launch files changed since you approved them. Check these commands again."],
  ["servers.approval.note", "Servers start in the sandbox. With the sandbox off, nothing starts."],
  ["servers.approval.approve", "Approve"],
  ["servers.empty", "No server running"],
  ["servers.port", "port {{port}}"],
  ["servers.exit", "exit code {{code}}"],
  ["servers.open", "Open"],
  ["servers.stop", "Stop"],
  ["servers.state.starting", "Starting"],
  ["servers.state.ready", "Running"],
  ["servers.state.exited", "Stopped"],
  ["servers.state.failed", "Failed"],
])

const web: MollyPreview.Config = {
  name: "web",
  command: "'npm' 'run' 'dev' '--' '--port' '5173'",
  port: 5173,
  source: "molly",
}

const docs: MollyPreview.Config = {
  name: "docs",
  command: "'python3' '-m' 'http.server' '5201'",
  port: 5201,
  source: "claude",
}

const reserved: MollyPreview.Config = {
  name: "api",
  command: "'node' 'server.js'",
  port: 14096,
  source: "claude",
  problem: { code: "server-port" },
}

const run = (patch: Partial<MollyPreview.Running>): MollyPreview.Running => ({
  id: "sh_1",
  name: "web",
  port: 5173,
  url: "http://localhost:5173",
  state: "ready",
  startedAt: 1,
  ...patch,
})

const state = (patch: Partial<MollyPreview.State>): MollyPreview.State => ({
  files: [],
  configs: [],
  problems: [],
  gate: "none",
  running: [],
  ...patch,
})

const model = (servers: MollyPreview.State): QuietInspectorModel => ({
  servers: quietServersSection({ t, state: servers, onApprove: () => {}, onOpen: () => {}, onStop: () => {} }),
})

const page = (servers: MollyPreview.State) => (
  <Frame
    screen="focus"
    topbar={{ type: "title", text: "Servers" }}
    nav={sessionNav}
    aside={<QuietInspector model={model(servers)} label="Session inspector" />}
  >
    <div />
  </Frame>
)

// Files nobody approved: the exact commands, the file each came from, and one button. A reserved port is flagged on its row.
export const Waiting = { render: () => page(state({ gate: "unapproved", hash: "a1", configs: [web, docs, reserved] })) }

// Approved files: one server answers, one failed, one is still starting.
export const Running = {
  render: () =>
    page(
      state({
        gate: "trusted",
        hash: "a1",
        configs: [web, docs],
        running: [
          run({}),
          run({ id: "sh_2", name: "docs", port: 5201, url: "http://localhost:5201", state: "failed", exitCode: 1 }),
          run({ id: "sh_3", name: "storybook", port: 6006, url: "http://localhost:6006", state: "starting" }),
        ],
      }),
    ),
}

// Approved files and nothing running.
export const Idle = { render: () => page(state({ gate: "trusted", hash: "a1", configs: [web] })) }

// A launch file that was edited after the person approved it, with what is wrong with the other one.
export const Changed = {
  render: () =>
    page(
      state({
        gate: "changed",
        hash: "b2",
        configs: [{ ...web, command: "'npm' 'run' 'dev' '--' '--port' '5173' '--host' '0.0.0.0'" }],
        problems: [{ code: "link", file: ".claude/launch.json" }],
      }),
    ),
}

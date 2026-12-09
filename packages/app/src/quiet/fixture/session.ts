// Screens 06 and 07: the working session on the mockups' sample content, verbatim.
import type { QuietInspectorModel } from "@opencode/gui-plugins/inspector/quiet"
import type { QuietBlock, QuietStep, QuietTurn } from "../session/model"

const prompt =
  "Android tunnel drops when switching from Wi‑Fi → LTE. Logs are in Acme app ticket #4821, take a look and fix it."

export const sessionTitle = "Tunnel drops on network switch"

export const sessionProject = "acme-kit"

export const workingTurns: readonly QuietTurn[] = [
  { type: "user", id: "u1", text: prompt },
  {
    type: "assistant",
    id: "a1",
    blocks: [
      {
        type: "text",
        segments: [
          "I looked at the customer's logs: the crash always happens 200–300 ms after a network change, while the old core hasn't closed yet.",
        ],
      },
      {
        type: "actions",
        id: "g1",
        summary: "Done in 9 s · read 1 file · 2 searches · 1 edit",
        open: true,
        steps: [
          { id: "s1", kind: "tool", verb: "Calling", target: "acme-app ticket #4821", status: "done", note: { text: "38 lines" } },
          { id: "s2", kind: "read", verb: "Reading", target: "lib/vpn/tunnel_controller.dart", status: "done" },
          { id: "s3", kind: "find", verb: "Searching", target: "“onConnectivityChanged” in lib", status: "done", note: { text: "3" } },
          { id: "s4", kind: "edit", verb: "Editing", target: "lib/vpn/tunnel_controller.dart", status: "done", note: { text: "+6 −2" } },
        ],
      },
      {
        type: "diff",
        file: "lib/vpn/tunnel_controller.dart",
        lines: [
          { kind: "ctx", text: "void _onNetworkChanged(ConnectivityResult r) async {" },
          { kind: "del", text: "  await _core.stop();" },
          { kind: "del", text: "  await _core.start(_config);" },
          { kind: "add", text: "  _debounce?.cancel();" },
          { kind: "add", text: "  _debounce = Timer(400.ms, () async {" },
          { kind: "add", text: "    await _core.stop();" },
          { kind: "add", text: "    await _core.onClosed.first;" },
          { kind: "add", text: "    await _core.start(_config);" },
          { kind: "add", text: "  });" },
          { kind: "ctx", text: "}" },
        ],
      },
      {
        type: "text",
        segments: [
          "The new core now starts only after the old one's ",
          { code: "onClosed" },
          " fires, and rapid switches are merged by a 400 ms debounce. I'd like to run the tests.",
        ],
      },
      {
        type: "approval",
        model: {
          title: "Run a command",
          meta: "build · sandbox on",
          command: "flutter test test/vpn/",
          hint: "Runs in the sandbox. Writes only in this worktree.",
          primary: { label: "Allow once" },
          secondary: { label: "Always for flutter test" },
          deny: { label: "Deny" },
        },
      },
    ],
  },
]

export const focusTurns: readonly QuietTurn[] = [
  { type: "user", id: "u1", text: prompt },
  {
    type: "assistant",
    id: "a1",
    blocks: [
      {
        type: "actions",
        id: "g1",
        summary: "Read 1 file · 2 searches · 1 edit",
        open: false,
        steps: [
          { id: "s1", kind: "read", verb: "Reading", target: "lib/vpn/tunnel_controller.dart", status: "done" },
          { id: "s2", kind: "find", verb: "Searching", target: "onConnectivityChanged", status: "done" },
          { id: "s3", kind: "find", verb: "Searching", target: "**/*_test.dart", status: "done" },
          { id: "s4", kind: "edit", verb: "Editing", target: "lib/vpn/tunnel_controller.dart", status: "done", note: { text: "+6 −2" } },
        ],
      },
      {
        type: "row",
        label: "test",
        detail: ["flutter test test/vpn/ ", { text: "· 46 passed", tone: "accent" }],
      },
      {
        type: "text",
        segments: [
          "Done. The tests are green, including the new ",
          { code: "netswitch_test.dart" },
          ": it switches the network 20 times in a row and checks that exactly one core stays alive.",
        ],
      },
      { type: "text", segments: ["Still to do: check on the emulator. Start an arm64 build?"] },
      { type: "waiting", label: "Waiting for your reply" },
    ],
    stats: { outcome: "done", startedAt: 0, endedAt: 41_000, tokens: 1840 },
  },
]

// Images the person attached, as the composer sends them: one beside the text, then two without any.
const png = (data: string, name: string) => ({ data, mime: "image/png", source: { type: "inline" as const }, name })

const screenshot = png(
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAoCAIAAADBrGu+AAAAeElEQVR4nO2VsQ3AMAzD8lgO60F9KTfkhk59IJklAgQ8epBECx7feo+zn3mctv3RJkgD6UQlkE5UAjgCFKG3fQ1IwBMqK6UlxhHAP7I2QRpIJyqBdKISwBGgCL3ta0ACnlBZKS0xjgD+kbUJ0kA6UQmkE5XAghH4AZ9vYC2SciL3AAAAAElFTkSuQmCC",
  "crash.png",
)

export const imageTurns: readonly QuietTurn[] = [
  { type: "user", id: "u1", text: "The app crashes on this screen. What is going on?", images: [screenshot] },
  {
    type: "assistant",
    id: "a1",
    blocks: [{ type: "text", segments: ["The dialog opens before the tunnel is up. Send the screens before and after the switch."] }],
  },
  {
    type: "user",
    id: "u2",
    text: "",
    images: [
      png(
        "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAQklEQVR4nGPYcukXVmTb8gIrIlU9w6gFo0E0BFIRtQzCpX7UgtEgGgqpaLS4HviyaNSCgQ+i0fpg4MuiUQtaBjqIAD7OUnmAoK4tAAAAAElFTkSuQmCC",
        "before.png",
      ),
      png(
        "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAQ0lEQVR4nGPY9/osVuS2Kg8rIlU9w6gFo0E0BFIRtQzCpX7UgtEgGgqpaLS4HviyaNSCgQ+i0fpg4MuiUQtWDXQQAQDWdKhqlAxgEQAAAABJRU5ErkJggg==",
        "after.png",
      ),
    ],
  },
]

export const inspector: QuietInspectorModel = {
  waiting: {
    title: "Waiting for you",
    items: [
      {
        ask: "Build for arm64 and check on the emulator?",
        primary: { label: "Build" },
        secondary: { label: "Open" },
      },
    ],
  },
  changes: {
    title: "Changes",
    link: { label: "Full diff" },
    files: [
      { path: "vpn/tunnel_controller.dart", added: 6, removed: 2 },
      { path: "test/vpn/netswitch_test.dart", added: 24 },
    ],
  },
  checks: {
    title: "Checks",
    link: { label: "Run again" },
    items: [
      { name: "types", state: "passed", note: "passed" },
      { name: "flutter test", state: "passed", note: "46 passed" },
      { name: "lint", state: "pending", note: "optional, not run" },
    ],
  },
  plan: {
    title: "Plan",
    labels: { done: "Done", notDone: "Not done" },
    items: [
      { text: "Find the race", done: true },
      { text: "Wait for the core to close", done: true },
      { text: "Network-switch test", done: true },
      { text: "Check on the emulator", done: false },
    ],
  },
  team: {
    title: "Team",
    link: { label: "Details" },
    members: [
      { name: "Opus", role: "brain", state: "waiting", label: "Waiting for you" },
      { name: "Sonnet", role: "verifier", state: "done", label: "Done" },
      { name: "Haiku", role: "scout", state: "done", label: "Done" },
      { name: "Kimi", role: "advisor", state: "idle", label: "Not called" },
    ],
  },
  learned: {
    title: ["Learned", "today"],
    items: [
      {
        name: "android-netswitch-race",
        summary: "On a network change, wait for the old core to close first, then start the new one.",
        primary: { label: "Remember" },
        secondary: { label: "Forget" },
      },
    ],
  },
  meter: { percent: 32, left: "64k of 200k · cache 82%", right: "$0.47" },
}

// --- the live turn --------------------------------------------------------------------------------------------------------

/**
 * A turn of the live-turn story, one moment of it: thinking, a step running, the steps open, a test run's tail, done, and a turn
 * that failed before it wrote anything (the provider refused it).
 */
export type LivePhase = "thinking" | "step" | "open" | "tail" | "done" | "failed"

const doneSteps: readonly QuietStep[] = [
  { id: "l1", kind: "read", verb: "Reading", target: "lib/vpn/tunnel_controller.dart", status: "done" },
  { id: "l2", kind: "find", verb: "Searching", target: "“onConnectivityChanged” in lib", status: "done", note: { text: "3" } },
  { id: "l3", kind: "read", verb: "Reading", target: "lib/vpn/core.dart", status: "done" },
  { id: "l4", kind: "edit", verb: "Editing", target: "lib/vpn/tunnel_controller.dart", status: "done", note: { text: "+4 −2" } },
  { id: "l5", kind: "run", verb: "Running", target: "dart format lib/vpn", status: "done" },
]

const summary = "Read 2 files · 1 search · 1 edit · 1 command"

export function liveTurns(phase: LivePhase, startedAt: number, toggle: () => void = () => {}): readonly QuietTurn[] {
  const user: QuietTurn = { type: "user", id: "lu1", text: "The app crashes when the network changes. Find the race and fix it." }

  if (phase === "failed") {
    return [
      user,
      {
        type: "assistant",
        id: "la1",
        blocks: [
          {
            type: "error",
            id: "la1",
            title: "The provider refused the request",
            text: "API Error: 400 Third-party apps now draw from your extra usage, not your plan limits. Add more at claude.ai/settings/usage and keep going.",
            open: false,
            onToggle: toggle,
          },
        ],
        stats: { outcome: "failed", label: "Failed", startedAt, endedAt: startedAt + 5_000, tokens: 0 },
      },
    ]
  }

  if (phase === "thinking") {
    return [
      user,
      {
        type: "assistant",
        id: "la1",
        blocks: [{ type: "thinking", thinking: { label: "Thinking", open: false, onToggle: () => {} } }],
        stats: { outcome: "running", startedAt, tokens: 120 },
      },
    ]
  }

  const test: QuietStep = {
    id: "l6",
    kind: "run",
    verb: "Running",
    target: "bun test test/vpn",
    status: phase === "done" ? "done" : "running",
    note: { text: phase === "done" ? "214/214 ✓" : "148/214" },
    startedAt,
    tail:
      phase === "tail" || phase === "open"
        ? {
            lines: [
              { text: "tunnel_controller > restarts the core once", mark: "pass" },
              { text: "tunnel_controller > survives 20 network switches", mark: "pass" },
            ],
            meter: { fraction: 148 / 214, label: "148/214" },
            startedAt,
          }
        : undefined,
  }

  const running: QuietStep =
    phase === "step"
      ? { id: "l6", kind: "read", verb: "Reading", target: "test/vpn/netswitch_test.dart", status: "running", startedAt }
      : test

  const blocks: QuietBlock[] =
    phase === "done"
      ? [
          {
            type: "actions",
            id: "lg1",
            summary: "Done in 41 s · read 2 files · 1 search · 1 edit · 2 commands",
            open: false,
            steps: [...doneSteps, test],
            onToggle: toggle,
          },
          {
            type: "markdown",
            id: "lm1",
            text: "Fixed. The controller now waits for `onClosed` before it starts the new core, and the tests are green, 214 of 214.",
            streaming: false,
          },
        ]
      : [
          {
            type: "actions",
            id: "lg1",
            summary,
            open: phase === "open",
            steps: phase === "open" ? [...doneSteps, running] : doneSteps,
            live: { type: "step", step: running },
            onToggle: toggle,
          },
        ]

  if (phase === "done")
    return [user, { type: "assistant", id: "la1", blocks, stats: { outcome: "done", startedAt, endedAt: startedAt + 41_000, tokens: 1840 } }]

  // While the turn runs its seconds count up and its tokens grow under the reply being written.
  const tokens = phase === "step" ? 960 : 1420

  return [user, { type: "assistant", id: "la1", blocks, stats: { outcome: "running", startedAt, tokens } }]
}

/** What a screen reader hears of the live-turn story at each moment. */
export function livePhase(phase: LivePhase): string {
  if (phase === "done") return "Done"

  if (phase === "failed") return "Failed"

  return "Working"
}

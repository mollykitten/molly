// Screens 06 and 07: the working session on the mockups' sample content, verbatim.
import type { QuietInspectorModel } from "@opencode/gui-plugins/inspector/quiet"
import type { QuietTurn } from "../session/model"

const prompt =
  "Android tunnel drops when switching from Wi‑Fi → LTE. Logs are in Lumea ticket #4821, take a look and fix it."

export const sessionTitle = "Tunnel drops on network switch"

export const sessionProject = "sota-client"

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
        label: "4 actions · 9 s",
        open: true,
        rows: [
          { label: "lumea", detail: ["ticket #4821 · 38 log lines"] },
          { label: "read", detail: ["lib/vpn/tunnel_controller.dart"] },
          { label: "find", detail: ["onConnectivityChanged ", { text: "· 3 places", tone: "muted" }] },
          {
            label: "edit",
            detail: ["tunnel_controller.dart ", { text: "+6", tone: "accent" }, " ", { text: "−2", tone: "del" }],
          },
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
      { type: "actions", label: "Found the cause and fixed the controller · 4 actions", open: false, rows: [] },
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

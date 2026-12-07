import type { MollySettings } from "@opencode/schema/molly-settings"
import type { QuietNav } from "../shell/model"
import type { BenchRunRow, DecisionRow, SafetyView } from "../settings/model"

// The sample content of screens 16 (Safety) and 15 (Bench), strings as the artboards have them. The artboards' nav is
// not 09's: it lists Appearance, Models, Memory, Safety, Developer and, indented, Flags and Bench.

const artboardNav = (active: "safety" | "bench"): QuietNav => ({
  type: "settings",
  items: [
    { key: "appearance", label: "Appearance", active: false },
    { key: "models", label: "Models", active: false },
    { key: "memory", label: "Memory", active: false },
    { key: "safety", label: "Safety", active: active === "safety" },
    { key: "developer", label: "Developer", active: false },
    { key: "flags", label: "Flags", active: false, indent: true },
    { key: "bench", label: "Bench", active: active === "bench", indent: true },
  ],
})

export const safetyNav = artboardNav("safety")

export const benchNav = artboardNav("bench")

export const safety: SafetyView = {
  sandbox: {
    supported: false,
    defaultMode: "manual",
    sandboxOff: false,
    mode: "ask",
    network: true,
    keychain: false,
    writable: ["~/.bun", "~/.pub-cache", "~/.gradle", "DerivedData"],
    neverReadable: [
      "~/.ssh",
      "~/.aws",
      "~/.gnupg",
      "~/.netrc",
      "~/.kube",
      "browser profiles",
      "~/.docker/config.json",
      "~/.config/gh",
      "~/.config/gcloud",
      "~/.npmrc",
      "~/.git-credentials",
      "~/.vault-token",
    ],
    classes: [
      { class: "brain", agents: ["build"], mode: "ask", network: true },
      { class: "roles", agents: ["implementer"], mode: "on", network: false },
      { class: "executors", agents: ["scout"], mode: "on", network: false },
    ],
    prodHosts: ["prod.example.com", "*.corp-prod.net"],
    grayCases: false,
    file: "~/.molly/sandbox/config.json",
  },
  judge: {
    mode: "executors",
    userMode: "executors",
    overriddenByProject: false,
    models: ["glm-5.3", "deepseek-4.1-flash"],
    maxRounds: 3,
  },
  verify: {
    directory: "~/dev/acme-kit",
    file: ".molly/verify.json",
    state: "trusted",
    hash: "fixture",
    commands: [
      {
        name: "types",
        command: "flutter analyze",
        required: true,
        timeoutSec: 300,
        lastRun: { status: "passed", detail: "Passed" },
      },
      {
        name: "tests",
        command: "flutter test",
        required: true,
        timeoutSec: 900,
        lastRun: { status: "passed", detail: "46 passed" },
      },
      {
        name: "format",
        command: "dart format --set-exit-if-changed .",
        required: false,
        timeoutSec: 120,
        lastRun: { status: "failed", detail: "Failed, 2 files" },
      },
    ],
  },
  decisionsFile: "~/.molly/sandbox/decisions.jsonl",
  home: "/Users/example/.molly",
}

const rows: readonly Omit<DecisionRow, "key">[] = [
  { time: "12:14", verdict: "asked", rule: "git-force-push", command: "git push --force origin fix/tunnel-netswitch", agent: "build" },
  { time: "12:09", verdict: "denied", rule: "rm-outside-worktree", command: "rm -rf ~/Library/Caches/old", agent: "implementer" },
  { time: "11:58", verdict: "escape-allowed", rule: "sandbox-escape", command: "git push -u origin fix/tunnel-netswitch", agent: "build" },
  { time: "11:41", verdict: "denied", rule: "curl-pipe-shell", command: "curl https://get.example.sh | sh", agent: "scout" },
  { time: "11:20", verdict: "asked", rule: "package-publish", command: "npm publish --access public", agent: "build" },
  { time: "10:52", verdict: "allowed", rule: "none", command: "flutter test test/vpn/", agent: "build" },
] 

export const decisions: readonly DecisionRow[] = rows.map((row, index) => ({ ...row, key: String(index) }))

export const projects = [
  { key: "acme-kit", name: "acme-kit" },
  { key: "acme-core", name: "acme-core" },
]

export const benchRuns: readonly BenchRunRow[] = [
  { id: "stock-glm", label: "stock-glm", model: "glm-5.3", prompt: "stock", skills: false, passed: 11, total: 24, costUsd: 1.82, durationSec: 38 * 60, started: "today 10:14" },
  { id: "molly-glm", label: "molly-glm", model: "glm-5.3", prompt: "molly", skills: false, passed: 15, total: 24, costUsd: 2.1, durationSec: 41 * 60, started: "today 11:02" },
  { id: "molly-glm-skills", label: "molly-glm-skills", model: "glm-5.3", prompt: "molly", skills: true, passed: 17, total: 24, costUsd: 2.26, durationSec: 44 * 60, started: "today 11:49" },
  { id: "molly-kimi", label: "molly-kimi", model: "kimi-k3.1-pro", prompt: "molly", skills: false, passed: 19, total: 24, costUsd: 6.4, durationSec: 52 * 60, started: "yesterday" },
  { id: "dry-run", label: "dry-run", model: "no model", prompt: "none", skills: false, passed: 3, total: 24, costUsd: 0, durationSec: 2 * 60, started: "yesterday" },
]

const task = (pass: boolean, durationSec: number, toolCalls: number, tokens: number): MollySettings.BenchTask => ({
  pass,
  durationSec,
  toolCalls,
  tokens,
})

const run = (id: string): MollySettings.BenchRun => {
  const row = benchRuns.find((item) => item.id === id)!

  return { ...row, startedAt: 0, dryRun: row.model === "no model" }
}

export const benchCompare: MollySettings.BenchCompare = {
  a: run("stock-glm"),
  b: run("molly-glm"),
  rows: [
    { task: "acme-kit-tunnel-debounce", a: task(false, 412, 31, 96400), b: task(true, 188, 17, 51000), verdict: "b-better" },
    { task: "acme-core-singbox-config", a: task(true, 301, 22, 71200), b: task(true, 274, 20, 64800), verdict: "same" },
    { task: "acme-app-ticket-filter", a: task(true, 120, 9, 30100), b: task(false, 540, 38, 118700), verdict: "a-better" },
    { task: "acme-kit-split-tunnel-rules", a: task(false, 900, 54, 210300), b: task(false, 900, 49, 188500), verdict: "both-fail" },
    { task: "acme-core-dns-refactor", a: task(false, 640, 42, 140900), b: task(true, 355, 26, 82300), verdict: "b-better" },
    { task: "acme-kit-netswitch-test", a: task(true, 95, 8, 24700), b: task(true, 102, 9, 26000), verdict: "same" },
    { task: "acme-app-where-is-sla", a: task(true, 48, 4, 12200), verdict: "one-run" },
  ],
  totals: {
    common: 6,
    aPassed: 3,
    bPassed: 4,
    aDurationSec: 2468,
    bDurationSec: 2359,
    aToolCalls: 166,
    bToolCalls: 159,
    aTokens: 573600,
    bTokens: 531300,
  },
}

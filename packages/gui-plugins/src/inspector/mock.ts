import type { SessionChrome } from "./model"

// Sample session state for the development flag, from board 07 of the Quiet design. It stands in for the judge, the
// sandbox, the planner, the learner and the context meter until their branches land; nothing here is real.
export const sampleChrome: SessionChrome = {
  sandbox: "on",
  permission: "manual",
  checks: { state: "passed" },
  waiting: [
    {
      type: "brain",
      question: "Build for arm64 and check on the emulator?",
      context: "The tests are green. The emulator check is the last step.",
      source: "build · Opus 5.5",
      answers: ["Build", "Not now"],
    },
  ],
  checkRows: [
    { name: "types", state: "done", result: "passed" },
    { name: "flutter test", state: "done", result: "46 passed" },
    { name: "lint", state: "pending", result: "optional, not run" },
  ],
  plan: [
    { text: "Find the race", done: true },
    { text: "Wait for the core to close", done: true },
    { text: "Network-switch test", done: true },
    { text: "Check on the emulator", done: false },
  ],
  team: [
    { name: "Opus", role: "brain", state: "waiting", word: "waiting" },
    { name: "Sonnet", role: "verifier", state: "done", word: "done" },
    { name: "Haiku", role: "scout", state: "done", word: "done" },
    { name: "Kimi", role: "advisor", state: "pending", word: "notCalled" },
  ],
  learned: [
    {
      entry: "l_sample",
      name: "android-netswitch-race",
      summary: "On a network change, wait for the old core to close first, then start the new one.",
      action: "create",
      undoable: true,
      undone: false,
    },
  ],
  context: { used: "64k", limit: "200k", cache: 82, cost: "$0.47", share: 32 },
}

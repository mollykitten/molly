// The sample content of mockup 08 (Quiet: kanban), verbatim, for the Lab state the fidelity suite measures.
import type { BoardCard, BoardModel } from "../board/model"

const noop = () => {}

const idle = (title: string, where: string, state = "not started"): BoardCard => ({
  key: title,
  title,
  where,
  state,
  tone: "muted",
  meta: "",
})

const busy = (title: string, where: string, state: string, meta: string): BoardCard => ({
  key: title,
  title,
  where,
  state,
  tone: "busy",
  meta,
})

export const board: BoardModel = {
  working: 3,
  waiting: 2,
  cost: "$3.12",
  projects: [
    { key: "all", label: "All", active: true },
    { key: "acme-kit", label: "acme-kit", active: false },
    { key: "acme-core", label: "acme-core", active: false },
    { key: "acme-app", label: "acme-app", active: false },
  ],
  onProject: noop,
  onNewTask: noop,
  columns: [
    {
      id: "ideas",
      name: "Ideas",
      count: 3,
      emphasis: "base",
      quickAdd: { label: "New task", placeholder: "Add…", onAdd: noop },
      cards: [
        idle("A Quiet-style theme for the fork", "harness"),
        idle("Windows tray icons", "acme-kit"),
        idle("Weekly ticket summary", "acme-app", "scheduled, Fri"),
      ],
    },
    {
      id: "progress",
      name: "In progress",
      count: 3,
      emphasis: "base",
      cards: [
        busy("acme-proxy 1.13 migration", "acme-core · migrate/acme-proxy", "opus + 2 sonnet · step 3 of 5", "18 min"),
        busy("Split tunneling for iOS", "acme-kit · worktree/ios", "sonnet editing", "9 min"),
        busy("New ASNs in the atlas", "rkn-atlas", "haiku searching", "2 min"),
      ],
    },
    {
      id: "waiting",
      name: "Waiting for you",
      count: 2,
      emphasis: "strong",
      cards: [
        {
          key: "tunnel",
          title: "Tunnel drops on network switch",
          where: "acme-kit · fix/tunnel-netswitch",
          ask: "Tests are green. Build for arm64 and check on the emulator?",
          state: "question",
          tone: "accent",
          meta: "$0.47",
          primary: { label: "Build", onSelect: noop },
          open: { label: "Open", onSelect: noop },
        },
        {
          key: "prompt",
          title: "System prompt edit v15",
          where: "Molly's memory",
          ask: "Read the tests before editing, reply shorter.",
          state: "needs approval",
          tone: "accent",
          meta: "6 of 9 sessions",
          primary: { label: "Accept", onSelect: noop },
          open: { label: "Open", onSelect: noop },
        },
      ],
    },
    {
      id: "review",
      name: "In review",
      count: 1,
      emphasis: "base",
      cards: [
        {
          key: "split",
          title: "Split tunneling: shared rule format",
          where: "acme-kit · MR !212",
          state: "2 reviewer comments",
          tone: "muted",
          meta: "+340 −88",
        },
      ],
    },
    {
      id: "done",
      name: "Done",
      count: 4,
      emphasis: "muted",
      cards: [
        { key: "triage", title: "Shift ticket triage", where: "acme-app", state: "haiku", tone: "muted", meta: "yesterday", dim: true },
        {
          key: "flutter",
          title: "Update Flutter to 3.41",
          where: "acme-kit · MR !209",
          state: "merged",
          tone: "muted",
          meta: "yesterday",
          dim: true,
        },
      ],
    },
  ],
}

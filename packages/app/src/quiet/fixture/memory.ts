// Screen 10: the Memory screen on the mockup's sample content, verbatim. It seeds the fixture mode that the fidelity
// suite measures, so the app and the artboard show the same words. Nothing here is used on real data.
import type { Badge, Link, MemoryModel } from "@opencode/gui-plugins/memory/quiet"

const link = (label: string, muted = false): Link => ({ label, muted })

const card = (key: string, name: string, body: string, from: string): MemoryModel["waiting"]["cards"][number] => ({
  key,
  heading: "Remember a skill",
  origin: "learn",
  name,
  body,
  from,
  remember: link("Remember"),
  edit: link("Edit"),
  forget: link("Forget"),
})

const skill = (
  name: string,
  description: string,
  usage: string,
  actions: readonly [string, string],
  badge?: Badge,
  dim = false,
) => ({
  key: name,
  name,
  badge,
  description,
  dim,
  usage,
  actions: [link(actions[0]), link(actions[1], true)],
})

const event = (key: string, time: string, text: string, action?: string, dim = false) => ({
  key,
  time,
  text,
  dim,
  action: action ? link(action) : undefined,
})

export const memoryFixture: MemoryModel = {
  topbar: { title: "Memory", suffix: "Molly", note: "Last review 11:58" },
  heading: "What Molly learned",
  summary: [
    { text: "23 skills" },
    { text: "4 new this week", accent: "4 new" },
    { text: "61 facts" },
    { text: "18% fewer tokens per task" },
  ],
  tabs: {
    label: "Memory section",
    options: [
      { key: "skills", label: "Skills", active: true },
      { key: "facts", label: "Facts", active: false },
    ],
  },
  waiting: {
    title: "Waiting for you",
    count: "2",
    cards: [
      card(
        "c1",
        "android-netswitch-race",
        "On a network change, wait for the old core to close first, then start the new one.",
        "From: Tunnel drops on network switch.",
      ),
      card(
        "c2",
        "read-tests-before-edit",
        "In Dart projects, read the tests of a file before editing it.",
        "Seen in 6 of 9 sessions in sota-client.",
      ),
    ],
  },
  skills: {
    title: "Skills",
    filters: [
      { label: "All", active: true },
      { label: "New", active: false },
      { label: "Pinned", active: false },
      { label: "Rarely used", active: false },
    ],
    rows: [
      skill("flutter-test-first", "Run the nearest test file before and after a change in lib/.", "sota-client · used 14 times", ["Edit", "Unpin"], {
        kind: "pinned",
        label: "Pinned",
      }),
      skill("sing-box-migration", "Config keys that changed in sing-box 1.13 and how to map them.", "kittencore · used 9 times", ["Open", "Unlock"], {
        kind: "locked",
        label: "Locked",
      }),
      skill("lumea-log-triage", "Read a customer log bundle from newest to oldest and name the first failure.", "lumea-app · used 7 times", ["Edit", "Pin"], {
        kind: "new",
        label: "New",
      }),
      skill(
        "dart-format-on-save",
        "Format with dart format only on files the change touches.",
        "sota-client · used 2 times",
        ["Restore", "Delete"],
        { kind: "rolled-back", label: "Rolled back" },
        true,
      ),
      skill("arm64-emulator-check", "Build only for android-arm64 and install the APK with adb install -r.", "sota-client · used 5 times", ["Edit", "Pin"]),
    ],
  },
  settings: {
    items: [
      { label: "Review model", value: "Haiku 5.5" },
      { label: "Daily cap", value: "200k tokens", tabular: true },
      { label: "Never learn in", value: "2 folders" },
    ],
    change: link("Change"),
  },
  history: {
    title: "History",
    hint: "From the ledger. Roll back one entry or restore a snapshot.",
    rows: [
      event("h1", "12:04", "Added skill android-netswitch-race", "Roll back"),
      event("h2", "11:58", "Edited skill flutter-test-first", "Roll back"),
      event("h3", "Tue", "Pinned skill sing-box-migration"),
      event("h4", "Tue", "Rolled back: dart-format-on-save", "Restore", true),
      event("h5", "Mon", "Added skill lumea-log-triage", "Roll back"),
    ],
    footer: { text: "3 snapshots kept, newest before the last bulk approve", restore: link("Restore a snapshot") },
  },
}

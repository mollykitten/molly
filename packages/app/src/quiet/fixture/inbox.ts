import type { InboxEntry } from "../automations/model"
import type { InboxSessionRow } from "../inbox/model"

// The Inbox screen's sample content for the Lab: sessions that wait, sessions at work, and automation results.

const noop = () => {}

export const waitingRows: InboxSessionRow[] = [
  {
    key: "s1",
    title: "Move the billing worker to the new queue",
    project: "acme-app",
    state: "Needs approval",
    tone: "warn",
    ask: "bun run migrate --env staging",
    time: "12 minutes ago",
    open: noop,
  },
  {
    key: "s2",
    title: "Pick a name for the settings export",
    project: "molly",
    state: "Question",
    tone: "warn",
    ask: "Which format should the export use by default?",
    time: "4 minutes ago",
    open: noop,
  },
]

export const workingRows: InboxSessionRow[] = [
  {
    key: "s3",
    title: "Fix the flaky reconnect test",
    project: "acme-kit-connect",
    state: "Running",
    tone: "accent",
    time: "for 3 min",
    progress: { text: "2/5", label: "2 of 5 steps done" },
    open: noop,
  },
  {
    key: "s4",
    title: "Write the release notes for 1.9",
    project: "molly",
    state: "Running",
    tone: "accent",
    time: "for 18 min",
    open: noop,
  },
]

export const resultItems: InboxEntry[] = [
  {
    key: "r1",
    title: "Ticket triage: 14 handled, 2 need a reply",
    source: "Shift ticket triage · 09:12",
    body: "Two clients wrote again after the first answer. Both tickets are marked in Acme app.",
    badge: { text: "New", tone: "accent" },
    unread: true,
    open: noop,
    dismiss: noop,
  },
  {
    key: "r2",
    title: "Dependencies: 3 updates, none breaking",
    source: "Weekly dependency check · Mon",
    body: "",
    unread: false,
    open: noop,
    dismiss: noop,
  },
]

/** A result with nothing behind it to open: only Dismiss. */
export const noticeItem: InboxEntry = {
  key: "r3",
  title: "Backup finished",
  source: "Nightly backup · 03:00",
  body: "",
  unread: false,
  dismiss: noop,
}

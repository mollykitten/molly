// The sample content of mockup 14 (Quiet: automations and inbox), verbatim, for the Lab state the fidelity suite measures.
import type { AutomationsModel, InboxModel } from "../automations/model"
import type { QuietNav } from "../shell/model"
import { sessionNav } from "./mockup"

const noop = () => {}

const action = (label: string, muted = false) => ({ key: label, label, muted, onSelect: noop })

export const automations: AutomationsModel = {
  active: 3,
  paused: 1,
  next: "38 min",
  rows: [
    {
      key: "triage",
      name: "Shift ticket triage",
      where: "every weekday 09:00 · lumea-app",
      status: { icon: "run", tone: "busy", text: "Running, 2 min" },
      detail: "Haiku 5.5 · started 09:00",
      actions: [action("Stop", true)],
    },
    {
      key: "summary",
      name: "Weekly ticket summary",
      where: "at Fri 17:00 · lumea-app",
      status: { icon: "idle", tone: "muted", text: "Scheduled, Fri" },
      detail: "Last run Fri 17:00, 1 summary",
      actions: [action("Run now"), action("Pause", true)],
    },
    {
      key: "deps",
      name: "Nightly dependency check",
      where: "cron 0 3 * * * · sota-client",
      status: { icon: "fail", tone: "del", text: "Failed" },
      detail: "Timed out after 15 min. Waiting for you.",
      actions: [action("Run again"), action("Open", true)],
    },
    {
      key: "mr",
      name: "Review new merge requests",
      where: "on event: MR opened · sota-client",
      status: { icon: "idle", tone: "muted", text: "Waiting for an event" },
      detail: "Reviewed !212 yesterday",
      actions: [action("Pause", true)],
    },
    {
      key: "notes",
      name: "Monthly release notes",
      where: "every month, day 1 · kittencore",
      status: { icon: "pause", tone: "muted", text: "Paused" },
      detail: "Last run Nov 1",
      actions: [action("Resume")],
    },
  ],
  columns: [
    {
      id: "ideas",
      name: "Ideas",
      count: 1,
      emphasis: "base",
      cards: [
        { key: "summary", title: "Weekly ticket summary", where: "lumea-app", state: "Scheduled, Fri", tone: "muted", meta: "every Fri 17:00" },
      ],
    },
    {
      id: "progress",
      name: "In progress",
      count: 1,
      emphasis: "base",
      cards: [{ key: "triage", title: "Shift ticket triage", where: "lumea-app", state: "Haiku searching", tone: "busy", meta: "2 min" }],
    },
    {
      id: "waiting",
      name: "Waiting for you",
      count: 1,
      emphasis: "strong",
      cards: [
        {
          key: "deps",
          title: "Nightly dependency check",
          where: "sota-client",
          state: "Failed, timed out",
          tone: "del",
          icon: "fail",
          meta: "15 min",
          primary: { label: "Run again", onSelect: noop },
          open: { label: "Open", onSelect: noop },
        },
      ],
    },
  ],
}

export const inbox: InboxModel = {
  unread: 2,
  onDismissAll: noop,
  items: [
    {
      key: "triage",
      title: "Ticket triage: 14 handled, 2 need a reply",
      source: "Shift ticket triage · 09:12",
      body: "Two clients wrote again after the first answer. Both tickets are marked in Lumea.",
      badge: { text: "New", tone: "accent" },
      unread: true,
      open: noop,
      dismiss: noop,
    },
    {
      key: "summary",
      title: "Weekly summary draft is ready",
      source: "Weekly ticket summary · Fri 17:00",
      body: "Draft with the top 5 problems of the week, ready to read before you send it.",
      badge: { text: "New", tone: "accent" },
      unread: true,
      open: noop,
      dismiss: noop,
    },
    {
      key: "notes",
      title: "Release notes for 1.8.11",
      source: "Monthly release notes · Nov 1",
      body: "Nothing was posted. The draft is saved in kittencore.",
      unread: false,
      open: noop,
      dismiss: noop,
    },
  ],
}

/** The one sidebar, beside the Automations screen. */
export const automationsNav: QuietNav = sessionNav

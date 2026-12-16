import type { Learn } from "@molly/plugin-learn/rpc"
import { memoryText, type MemoryText } from "./strings"

const dictionary: Readonly<Record<string, string>> = memoryText

/** The English copy with its `{{name}}` placeholders filled and plurals picked, as the window's language does. */
export const englishText: MemoryText = {
  locale: "en-US",
  t: (key, params) => fill(memoryText[key], params),
  plural: (key, count, params) => fill(dictionary[count === 1 ? `${key}.one` : `${key}.other`] ?? key, { ...params, count }),
}

function fill(template: string, params: Record<string, string | number> | undefined) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""))
}

/** A fixed "now": Wednesday, 3 Dec 2025, 12:30 local time. */
export const NOW = new Date(2025, 11, 3, 12, 30).getTime()

const at = (day: number, hour: number, minute: number) => new Date(2025, 11, day, hour, minute).getTime()

/** What the learner would return for a small, realistic memory: the unit tests of the mapping and the controller read it. */
export function sampleOverview(): Learn.Overview {
  return {
    waiting: [
      {
        id: "cand_1",
        kind: "create",
        name: "android-netswitch-race",
        summary: "On a network change, wait for the old core to close first, then start the new one.",
        content: "---\nname: android-netswitch-race\n---\nbody",
        why: "A race on network switch.",
        project: "acme-kit",
        sessions: [{ id: "ses_1", title: "Tunnel drops on network switch" }],
        source: "review",
        flags: [],
        edited: false,
        created: at(3, 12, 4),
      },
      {
        id: "cand_2",
        kind: "fact",
        name: "The user writes in Russian.",
        summary: "The user writes in Russian.",
        content: "The user writes in Russian.",
        why: "Said in the chat.",
        store: "user",
        sessions: [],
        source: "assistant",
        flags: ["secret-like text"],
        edited: false,
        created: at(3, 11, 0),
      },
    ],
    skills: [
      {
        name: "flutter-test-first",
        description: "Run the nearest test file before and after a change in lib/.",
        project: "acme-kit",
        uses: 14,
        pinned: true,
        locked: false,
        isNew: false,
        rolledBack: false,
        sessions: [],
      },
      {
        name: "acme-proxy-migration",
        description: "Config keys that changed in acme-proxy 1.13 and how to map them.",
        uses: 0,
        pinned: false,
        locked: true,
        isNew: false,
        rolledBack: false,
        sessions: [],
      },
      {
        name: "acme-app-log-triage",
        description: "Read a customer log bundle from newest to oldest and name the first failure.",
        project: "acme-app",
        uses: 7,
        pinned: false,
        locked: false,
        isNew: true,
        rolledBack: false,
        sessions: [],
      },
      {
        name: "dart-format-on-save",
        description: "Format with dart format only on files the change touches.",
        uses: 2,
        pinned: false,
        locked: false,
        isNew: false,
        rolledBack: true,
        restore: "led_9",
        sessions: [],
      },
    ],
    facts: [{ store: "project", project: "acme-kit", projectKey: "k1", text: "Builds go through fvm.", sessions: [{ id: "ses_2", title: "Pin the SDK" }] }],
    history: [
      { entry: "led_8", ts: at(3, 12, 4), action: "create", subject: "skill", name: "android-netswitch-race", actor: "review", mode: "roll-back" },
      { entry: "led_7", ts: at(2, 11, 58), action: "pin", subject: "skill", name: "acme-proxy-migration", actor: "user", mode: "none" },
      { entry: "led_9", ts: at(2, 9, 0), action: "rollback", subject: "skill", name: "dart-format-on-save", actor: "user", mode: "restore" },
      { entry: "led_2", ts: at(1, 8, 0), action: "create", subject: "fact", name: "acme-kit", actor: "review", mode: "roll-back" },
    ],
    snapshots: [
      { id: "snap_2", ts: at(2, 8, 0), label: "before approving 3 candidates" },
      { id: "snap_1", ts: at(1, 8, 0), label: "before approving 2 candidates" },
    ],
    settings: { enabled: true, auto: true, apply: "auto", model: "anthropic/haiku-5.5", dailyTokens: 200_000, usedTokens: 1_000, folders: 2, factInterval: 10, skillInterval: 10 },
    lastReview: at(3, 11, 58),
  }
}

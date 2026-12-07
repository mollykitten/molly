import { describe, expect, test } from "bun:test"
import type { Subsessions } from "@molly/plugin-team/sessions/rpc"
import en from "./i18n/en"
import { quietInspectorModel, type QuietInspectorInput } from "./quiet/map"
import { quietLinkedSection } from "./quiet/linked"

const t: QuietInspectorInput["t"] = (key, params) =>
  en[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""))

const linked = (patch: Partial<Subsessions.Linked> = {}): Subsessions.Linked => ({
  sessionID: "ses_child",
  name: "fix-tunnel",
  title: "Fix the tunnel race",
  status: "working",
  directory: "/work/tunnel",
  branch: "molly/fix-tunnel",
  pr: null,
  initiation: "own_initiative",
  created: 1,
  ...patch,
})

const family = (patch: Partial<Subsessions.Family> = {}): Subsessions.Family => ({ parent: null, children: [], ...patch })

describe("quietLinkedSection", () => {
  test("a session that started others lists them with status, branch and pull request, each opening its session", () => {
    const opened: string[] = []

    const section = quietLinkedSection({
      t,
      hadChildren: true,
      onOpen: (id) => opened.push(id),
      family: family({
        children: [
          linked(),
          linked({ sessionID: "ses_two", name: "docs", title: "docs", status: "waiting", branch: null }),
          linked({ sessionID: "ses_three", name: "ci", status: "failed", pr: { url: "https://example.com/pull/412", number: 412 } }),
        ],
      }),
    })

    expect(section?.title).toBe("Linked sessions")
    expect(section?.parent).toBeUndefined()
    expect(section?.empty).toBeUndefined()
    expect(section?.items.map((row) => [row.name, row.status, row.label, row.branch, row.pr])).toEqual([
      ["fix-tunnel", "working", "Working", "molly/fix-tunnel", undefined],
      ["docs", "waiting", "Waiting for you", undefined, undefined],
      ["ci", "failed", "Failed", "molly/fix-tunnel", "PR #412"],
    ])

    section?.items[1]?.onOpen?.()
    expect(opened).toEqual(["ses_two"])
  })

  test("a session another started shows who started it, and the parent opens", () => {
    const opened: string[] = []

    const section = quietLinkedSection({
      t,
      hadChildren: false,
      onOpen: (id) => opened.push(id),
      family: family({ parent: linked({ sessionID: "ses_parent", name: "parent", title: "Tunnel drops on network switch", status: "idle" }) }),
    })

    expect(section?.parent?.label).toBe("Started by")
    expect(section?.parent?.row.title).toBe("Tunnel drops on network switch")
    expect(section?.items).toEqual([])
    section?.parent?.row.onOpen?.()
    expect(opened).toEqual(["ses_parent"])
  })

  test("a session whose sub-sessions are gone says so, but only if it ever had some", () => {
    expect(quietLinkedSection({ t, family: family(), hadChildren: true })).toEqual({
      title: "Linked sessions",
      items: [],
      empty: "No linked sessions",
    })

    expect(quietLinkedSection({ t, family: family(), hadChildren: false })).toBeUndefined()
  })

  test("no answer yet is no section", () => {
    expect(quietLinkedSection({ t, family: undefined, hadChildren: true })).toBeUndefined()
  })

  test("every status has its word", () => {
    const words = (["starting", "working", "idle", "waiting", "failed", "stopped"] as const).map(
      (status) => quietLinkedSection({ t, hadChildren: false, family: family({ children: [linked({ status })] }) })?.items[0]?.label,
    )

    expect(words).toEqual(["Starting", "Working", "Idle", "Waiting for you", "Failed", "Stopped"])
  })
})

describe("the inspector model", () => {
  test("carries the section when there is one, and an ordinary session's model stays as it was", () => {
    const section = quietLinkedSection({ t, hadChildren: true, family: family() })

    expect(quietInspectorModel({ t, chrome: {}, changes: [], linked: section }).linked).toBe(section)
    expect(quietInspectorModel({ t, chrome: {}, changes: [] })).toEqual({})
    expect(quietInspectorModel({ t, chrome: {}, changes: [], linked: undefined })).toEqual({})
  })

  test("a sub-session shows the environment it took: its name, own worktrees or the parent's, and what was left out", () => {
    const own = quietLinkedSection({
      t,
      hadChildren: false,
      family: family({
        parent: linked({ sessionID: "ses_parent", name: "parent", title: "Fix VPN" }),
        environment: {
          name: "Sota client",
          shared: false,
          folders: [{ origin: "/wt/kittencore", directory: "/wt/kittencore-2", branch: "molly/x", own: true }],
          skipped: [{ directory: "/Users/me/notes/", reason: "x" }],
        },
      }),
    })

    expect(own?.environment?.details).toEqual([
      { label: "Environment", value: "Sota client" },
      { label: "Worktrees", value: "Its own" },
    ])
    expect(own?.environment?.skipped).toBe("Not copied, not a git repository: notes")

    // A child that shares the parent's folders: what the text says of them follows the mode the child has now.
    const sharedIn = (permission?: Parameters<typeof quietLinkedSection>[0]["permission"]) =>
      quietLinkedSection({
        t,
        hadChildren: false,
        permission,
        family: family({ parent: linked({ name: "parent" }), environment: { name: null, shared: true, folders: [], skipped: [] } }),
      })

    expect(sharedIn("plan")?.environment?.details).toEqual([{ label: "Worktrees", value: "The parent's, read only" }])
    expect(sharedIn("plan")?.environment?.skipped).toBeUndefined()
    // After the user changed it, the text no longer claims "read only".
    expect(sharedIn("bypass")?.environment?.details).toEqual([{ label: "Worktrees", value: "The parent's, in bypass permissions mode" }])
    expect(sharedIn("manual")?.environment?.details).toEqual([{ label: "Worktrees", value: "The parent's, in manual mode" }])
    // Until the mode is known it says whose folders they are and nothing about writing.
    expect(sharedIn()?.environment?.details).toEqual([{ label: "Worktrees", value: "The parent's" }])
  })

  test("a sub-session that took nothing to show, and a session that is nobody's child, show no environment", () => {
    expect(quietLinkedSection({ t, hadChildren: false, family: family({ parent: linked({ name: "parent" }), environment: null }) })?.environment).toBeUndefined()
    expect(quietLinkedSection({ t, hadChildren: true, family: family({ children: [linked()] }) })?.environment).toBeUndefined()
  })
})

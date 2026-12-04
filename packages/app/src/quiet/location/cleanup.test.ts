import { describe, expect, test } from "bun:test"
import { keptLines, removeRemaining, removeWorktree, worktreesToOffer } from "./cleanup"

const WT = "/data/wt/abc/fix-vpn"

const recorded = { "molly.worktrees": [{ directory: WT, branch: "molly/fix-vpn" }] }

// `null` is a session that recorded nothing (a default parameter would take `undefined` for "not given").
const session = (metadata: Record<string, unknown> | null = recorded) =>
  ({
    id: "ses_1",
    projectID: "prj_1",
    location: { directory: WT },
    metadata: metadata ?? undefined,
  }) as never

const clean = { branch: "molly/fix-vpn", ignored: [], ignoredCount: 0, changed: [], changedCount: 0, unmerged: 0 }

type Fake = {
  /** What `inspect` answers, or a function of the directory it is asked about. */
  inspection?: object | ((directory: string) => object)
  inspectFails?: boolean
  worktrees?: { directory: string; strategy?: string }[]
  /** Pages of live sessions (directories), the way the server pages them. */
  pages?: string[][]
  remove?: (directory: string, force: boolean) => unknown
}

function api(options: Fake = {}) {
  const calls = { remove: [] as { directory: string; force: boolean }[], inspect: 0, lists: 0, queries: [] as Record<string, unknown>[] }
  const pages = options.pages ?? [[]]

  return {
    calls,
    api: {
      worktree: {
        list: async () => options.worktrees ?? [{ directory: "/dev/app" }, { directory: WT, strategy: "git" }],
        remove: async (body: { directory: string; force: boolean }) => {
          calls.remove.push({ directory: body.directory, force: body.force })
          const failure = options.remove?.(body.directory, body.force)
          if (failure) throw failure
        },
      },
      project: { list: async () => [{ id: "prj_1", canonical: "/dev/app" }] },
      session: {
        list: async (query: { cursor?: string }) => {
          calls.lists++
          calls.queries.push(query)
          const index = Number(query.cursor ?? 0)

          return {
            data: (pages[index] ?? []).map((directory, n) => ({ id: `ses_other_${index}_${n}`, location: { directory } })),
            cursor: { next: index + 1 < pages.length ? String(index + 1) : undefined },
          }
        },
      },
      location: { get: async () => ({ project: { id: "prj_1" } }) },
      rpc: () => ({
        inspect: async (body: { directory: string }) => {
          calls.inspect++
          if (options.inspectFails) throw new Error("offline")
          const answer = typeof options.inspection === "function" ? options.inspection(body.directory) : options.inspection

          return answer ?? clean
        },
      }),
    } as never,
  }
}

describe("worktreesToOffer", () => {
  test("the worktree the session made, clean and on its branch, is offered", async () => {
    expect(await worktreesToOffer(api().api, session())).toEqual({
      offers: [{ projectID: "prj_1", directory: WT, name: "fix-vpn", branch: "molly/fix-vpn" }],
      kept: [],
    })
  })

  test("a worktree the session did not record is never offered, however it looks", async () => {
    const fake = api()

    expect(await worktreesToOffer(fake.api, session(null))).toEqual({ offers: [], kept: [] })
    expect(await worktreesToOffer(fake.api, session({ "molly.worktrees": [{ directory: "/data/wt/abc/someone-elses" }] }))).toEqual({ offers: [], kept: [] })
    expect(fake.calls.inspect).toBe(0)
  })

  test("a recorded folder the server does not manage, or the checkout itself, is not offered", async () => {
    expect(await worktreesToOffer(api({ worktrees: [{ directory: WT }] }).api, session())).toEqual({ offers: [], kept: [] })
    expect(await worktreesToOffer(api().api, session({ "molly.worktrees": [{ directory: "/dev/app" }] }))).toEqual({ offers: [], kept: [] })
  })

  test("ignored files (a .env, node_modules) keep it, and are named", async () => {
    const found = await worktreesToOffer(
      api({ inspection: { ...clean, ignored: [".env", "node_modules/a.js"], ignoredCount: 2 } }).api,
      session(),
    )

    expect(found.offers).toEqual([])
    expect(found.kept).toEqual([{ directory: WT, name: "fix-vpn", reasons: [{ type: "ignored", names: [".env", "node_modules/a.js"], count: 2 }] }])
  })

  test("a detached HEAD, or a commit no branch has, keeps it", async () => {
    const detached = await worktreesToOffer(api({ inspection: { ...clean, branch: undefined, unmerged: 2 } }).api, session())

    expect(detached.offers).toEqual([])
    expect(detached.kept[0]?.reasons).toEqual([{ type: "branch", expected: "molly/fix-vpn", actual: undefined }, { type: "unmerged", count: 2 }])
  })

  test("modified or untracked files do not keep it: git refuses those on its own, and the dialog asks about them", async () => {
    const found = await worktreesToOffer(api({ inspection: { ...clean, changed: ["a.txt"], changedCount: 1 } }).api, session())

    expect(found.offers).toHaveLength(1)
  })

  test("another live session in the worktree, or in a folder inside it, on any page, keeps it", async () => {
    expect((await worktreesToOffer(api({ pages: [[WT]] }).api, session())).offers).toEqual([])
    expect((await worktreesToOffer(api({ pages: [["/x"], ["/y"], [`${WT}/packages/app`]] }).api, session())).offers).toEqual([])
    expect((await worktreesToOffer(api({ pages: [["/x"], [`${WT}-old`]] }).api, session())).offers).toHaveLength(1)
  })

  test("every page is read, not the first few sessions", async () => {
    const fake = api({ pages: [["/a"], ["/b"], ["/c"]] })
    await worktreesToOffer(fake.api, session())

    expect(fake.calls.lists).toBe(3)
  })

  test("a subagent's session in the worktree counts too: the list is not limited to root sessions", async () => {
    const fake = api({ pages: [[WT]] })

    expect((await worktreesToOffer(fake.api, session())).offers).toEqual([])
    expect(fake.calls.queries.every((query) => !("parentID" in query))).toBe(true)
  })

  test("commits git could not count keep it, as unchecked", async () => {
    const found = await worktreesToOffer(api({ inspection: { ...clean, unmerged: null } }).api, session())

    expect(found.offers).toEqual([])
    expect(found.kept).toEqual([{ directory: WT, name: "fix-vpn", reasons: [{ type: "unchecked" }] }])
  })

  test("a lookup that fails keeps it, as unchecked: nothing is removed on a guess", async () => {
    const found = await worktreesToOffer(api({ inspectFails: true }).api, session())

    expect(found.offers).toEqual([])
    expect(found.kept).toEqual([{ directory: WT, name: "fix-vpn", reasons: [{ type: "unchecked" }] }])
  })
})

const dirty = { data: { message: "contains modified or untracked files", forceRequired: true } }

const targets = [
  { projectID: "prj_1", directory: "/wt/a", name: "a", branch: "molly/a" },
  { projectID: "prj_1", directory: "/wt/b", name: "b", branch: "molly/b" },
  { projectID: "prj_1", directory: "/wt/c", name: "c", branch: "molly/c" },
]

describe("removeWorktree", () => {
  test("asks plainly, and reports uncommitted work instead of forcing", async () => {
    const fake = api({ remove: () => dirty })

    expect(await removeWorktree(fake.api, targets[0]!, false)).toEqual({ type: "dirty", message: "contains modified or untracked files" })
    expect(fake.calls.remove).toEqual([{ directory: "/wt/a", force: false }])
  })

  test("forces only when asked to", async () => {
    const fake = api()
    await removeWorktree(fake.api, targets[0]!, true)

    expect(fake.calls.remove).toEqual([{ directory: "/wt/a", force: true }])
  })
})

describe("removeRemaining", () => {
  /** Each target is clean on the branch it was made on. */
  const cleanOn = (directory: string) => ({ ...clean, branch: `molly/${directory.split("/").at(-1)}` })

  test("everything is looked at, then asked plainly, and what is clean goes", async () => {
    const fake = api({ inspection: cleanOn, remove: (directory) => (directory === "/wt/b" ? dirty : undefined) })
    const progress = await removeRemaining(fake.api, { remaining: targets, dirty: [] }, false)

    expect(fake.calls.inspect).toBe(3)
    expect(fake.calls.remove.map((call) => [call.directory, call.force])).toEqual([["/wt/a", false], ["/wt/b", false], ["/wt/c", false]])
    expect(progress.remaining.map((item) => item.name)).toEqual(["b"])
    expect(progress.dirty.map((item) => item.name)).toEqual(["b"])
  })

  test("a file git ignores that appeared while the dialog was open stops even the first, plain attempt", async () => {
    const fake = api({ inspection: (directory) => (directory === "/wt/b" ? { ...cleanOn(directory), ignored: [".env"], ignoredCount: 1 } : cleanOn(directory)) })
    const progress = await removeRemaining(fake.api, { remaining: targets, dirty: [] }, false)

    expect(fake.calls.remove.map((call) => call.directory)).toEqual(["/wt/a", "/wt/c"])
    expect(progress.kept).toEqual([{ directory: "/wt/b", name: "b", reasons: [{ type: "ignored", names: [".env"], count: 1 }] }])
    expect(progress.remaining).toEqual([])
  })

  test("a commit that appeared, a changed branch and a lookup that fails each stop the removal", async () => {
    const commit = api({ inspection: { ...cleanOn("/wt/a"), unmerged: 1 } })
    expect((await removeRemaining(commit.api, { remaining: [targets[0]!], dirty: [] }, false)).kept[0]?.reasons).toEqual([{ type: "unmerged", count: 1 }])
    expect(commit.calls.remove).toEqual([])

    const moved = api({ inspection: { ...cleanOn("/wt/a"), branch: "other" } })
    expect((await removeRemaining(moved.api, { remaining: [targets[0]!], dirty: [] }, false)).kept[0]?.reasons[0]?.type).toBe("branch")
    expect(moved.calls.remove).toEqual([])

    const offline = api({ inspectFails: true })
    expect((await removeRemaining(offline.api, { remaining: [targets[0]!], dirty: [] }, false)).kept[0]?.reasons).toEqual([{ type: "unchecked" }])
    expect(offline.calls.remove).toEqual([])
  })

  test("commits git could not count are not none: nothing is removed", async () => {
    const fake = api({ inspection: { ...cleanOn("/wt/a"), unmerged: null } })
    const progress = await removeRemaining(fake.api, { remaining: [targets[0]!], dirty: [] }, false)

    expect(fake.calls.remove).toEqual([])
    expect(progress.kept[0]?.reasons).toEqual([{ type: "unchecked" }])
  })

  test("forcing reaches only the folders refused for uncommitted work, after looking at them again", async () => {
    const fake = api({ inspection: cleanOn })
    const progress = await removeRemaining(fake.api, { remaining: [targets[1]!, targets[2]!], dirty: [targets[1]!] }, true)

    expect(fake.calls.inspect).toBe(2)
    expect(fake.calls.remove.map((call) => [call.directory, call.force])).toEqual([["/wt/b", true], ["/wt/c", false]])
    expect(progress.remaining).toEqual([])
  })

  test("a file git ignores that appeared since the offer stops the force", async () => {
    const fake = api({ inspection: { ...clean, branch: "molly/b", ignored: [".env"], ignoredCount: 1 } })
    const progress = await removeRemaining(fake.api, { remaining: [targets[1]!], dirty: [targets[1]!] }, true)

    expect(fake.calls.remove).toEqual([])
    expect(progress.kept).toEqual([{ directory: "/wt/b", name: "b", reasons: [{ type: "ignored", names: [".env"], count: 1 }] }])
    expect(progress.remaining).toEqual([])
  })

  test("a failure on one does not stop the rest, and is reported", async () => {
    const fake = api({ inspection: cleanOn, remove: (directory) => (directory === "/wt/a" ? new Error("disk on fire") : undefined) })
    const progress = await removeRemaining(fake.api, { remaining: targets, dirty: [] }, false)

    expect(fake.calls.remove).toHaveLength(3)
    expect(progress.remaining.map((item) => item.name)).toEqual(["a"])
    expect(progress.failure).toBe("disk on fire")
  })
})

describe("keptLines", () => {
  const t = (key: string, params?: Record<string, string | number>) => `${key} ${JSON.stringify(params ?? {})}`

  test("one line per reason, with the first ignored names and how many more", () => {
    const lines = keptLines(t, [
      { directory: WT, name: "fix-vpn", reasons: [{ type: "ignored", names: [".env", "a", "b"], count: 5 }, { type: "unmerged", count: 1 }] },
    ])

    expect(lines).toEqual([
      'quiet.worktree.kept.ignored {"name":"fix-vpn","names":".env, a, b","more":" +2"}',
      'quiet.worktree.kept.unmerged {"name":"fix-vpn","count":1}',
    ])
  })

  test("a detached HEAD, another branch and an unchecked folder each have their own line", () => {
    expect(keptLines(t, [{ directory: WT, name: "x", reasons: [{ type: "branch", expected: "m/x", actual: undefined }] }])[0]).toContain("kept.detached")
    expect(keptLines(t, [{ directory: WT, name: "x", reasons: [{ type: "branch", expected: "m/x", actual: "other" }] }])[0]).toContain("kept.branch")
    expect(keptLines(t, [{ directory: WT, name: "x", reasons: [{ type: "unchecked" }] }])[0]).toContain("kept.unchecked")
  })
})

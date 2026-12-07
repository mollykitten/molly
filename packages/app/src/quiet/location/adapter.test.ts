import { describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import type { MollyEnvironments } from "@opencode/schema/molly-environments"
import type { PromptProject } from "@/new-session/project/selector"
import { quietPlaceModel, type PlaceWorkspace } from "./adapter"

const molly: PromptProject = {
  id: "p-molly",
  name: "molly",
  worktree: "/dev/molly",
  vcs: "git",
  worktrees: [{ directory: "/dev/molly-wt" }],
}

const sota: PromptProject = { id: "p-sota", worktree: "/dev/sota-client", vcs: "git", worktrees: [{ directory: "/dev/sota-fix" }] }

const environment = (id: string, cwd: string, extra: string[] = []): MollyEnvironments.Environment => ({
  id,
  name: id,
  createdAt: 0,
  lastUsedAt: 0,
  target: { kind: "local", cwd, additionalFolders: extra, folderSettings: {} },
  settings: { worktree: false },
})

const t = (key: string, params?: Record<string, string | number>) => (params ? `${key}(${Object.values(params).join(",")})` : key)

/** A start screen in `molly` on its own checkout, with what the chip asked for recorded. */
function setup(input: { directory?: string; selection?: string; environments?: MollyEnvironments.Environment[] } = {}) {
  return createRoot((dispose) => {
    const [value, setValue] = createSignal(input.selection ?? "main")
    const [env, setEnv] = createSignal("local")
    const [asked, setAsked] = createSignal(false)
    const moves: [string, string | undefined, string][] = []

    const workspace: PlaceWorkspace = {
      selection: { value, set: setValue, picked: () => undefined, branch: () => {} },
      project: { root: () => "/dev/molly", workspaces: () => ["/dev/molly-wt"] },
      bar: { checkout: () => ({ branch: "dev" }) },
      branches: async () => [],
    }

    const place = quietPlaceModel({
      project: molly,
      projects: () => [molly, sota],
      directory: () => input.directory ?? "/dev/molly",
      workspace,
      newBranch: () => "",
      setNewBranch: () => {},
      t,
      moveTo: (directory, server, selection) => moves.push([directory, server, selection]),
      browse: () => {},
      worktrees: () => true,
      onDone: () => {},
      openRequest: { pending: asked, take: () => setAsked(false) },
      environment: {
        list: () => ({ environments: input.environments ?? [], local: { id: "local", name: "Local", settings: { worktree: false } }, branchPrefix: "molly" }),
        selected: env,
        select: setEnv,
        withoutWorktrees: () => false,
        setWithoutWorktrees: () => {},
        reload: () => {},
        save: async () => {},
        manage: () => {},
      },
    })

    return { place, moves, value, env, setEnv, setAsked, dispose }
  })
}

describe("the place chip", () => {
  test("names the project and its branch; the project's own row is chosen", () => {
    const { place, dispose } = setup()

    expect([place.label, place.tail, place.mode]).toEqual(["molly", "dev", "folder"])
    expect(place.recent.filter((row) => row.selected).map((row) => row.name)).toEqual(["molly"])
    dispose()
  })

  test("a folder in another project moves the draft there, on its own checkout", () => {
    const { place, moves, dispose } = setup({ selection: "create" })
    const row = place.recent.find((item) => item.name === "sota-client")!

    place.onRecent(row.id)
    expect(moves).toEqual([["/dev/sota-client", undefined, "main"]])
    dispose()
  })

  test("a worktree of another project moves the draft to that project, running in the worktree", () => {
    const { place, moves, dispose } = setup()
    const row = place.recent.find((item) => item.name === "sota-fix")!

    expect(row.hint).toBe("quiet.place.worktreeOf(sota-client)")
    place.onRecent(row.id)
    expect(moves).toEqual([["/dev/sota-client", undefined, "/dev/sota-fix"]])
    dispose()
  })

  test("a worktree of this project only changes where the session runs", () => {
    const { place, moves, value, dispose } = setup()

    place.onRecent(place.recent.find((item) => item.name === "molly-wt")!.id)
    expect(moves).toEqual([])
    expect(value()).toBe("/dev/molly-wt")
    expect([place.mode, place.label]).toEqual(["existing", "molly-wt"])
    dispose()
  })

  test("a folder inside the project is the place itself, not the checkout", () => {
    const { place, dispose } = setup({ directory: "/dev/molly/packages/app", selection: "/dev/molly/packages/app" })

    expect([place.mode, place.label]).toEqual(["folder", "app"])
    // Its project's row is not marked: the session does not run in the checkout.
    expect(place.recent.some((row) => row.selected)).toBe(false)
    dispose()
  })

  test("an ask to open the popover stays until the popover takes it", () => {
    const { place, setAsked, dispose } = setup()

    expect(place.openRequested).toBe(false)
    setAsked(true)
    expect(place.openRequested).toBe(true)
    place.onOpenRequest?.()
    expect(place.openRequested).toBe(false)
    dispose()
  })

  test("choosing a folder leaves a chosen environment", () => {
    const { place, env, setEnv, dispose } = setup({ environments: [environment("work", "/dev/sota-client")] })

    setEnv("work")
    expect([place.mode, place.label, place.tail]).toEqual(["environment", "work", "sota-client"])
    expect(place.recent.some((row) => row.selected)).toBe(false)
    place.onRecent(place.recent[0]!.id)
    expect(env()).toBe("local")
    dispose()
  })

  test("an environment names the repository of its main folder, and of extra folders in other ones", () => {
    const { place, setEnv, dispose } = setup({ environments: [environment("vpn", "/dev/sota-client", ["/dev/molly/docs", "/opt/sing-box"])] })

    expect(place.environments?.rows.map((row) => row.hint)).toEqual(["sota-client · quiet.env.hint.local · quiet.env.folders.many(2)"])
    setEnv("vpn")
    expect(place.environments?.summary).toBe("sota-client, docs (molly), sing-box")
    dispose()
  })

  test("a new worktree says so beside the project until a branch is typed", () => {
    const { place, dispose } = setup({ selection: "create" })

    expect([place.mode, place.label, place.tail]).toEqual(["new", "molly", "quiet.place.newTail"])
    dispose()
  })
})

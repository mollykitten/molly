import { describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import type { PromptProject } from "@/new-session/project/selector"
import type { List, ProjectSettings } from "@/quiet/projects/client"
import { quietPlaceModel, type PlaceWorkspace } from "./adapter"

const molly: PromptProject = {
  id: "p-molly",
  name: "molly",
  worktree: "/dev/molly",
  vcs: "git",
  worktrees: [{ directory: "/dev/molly-wt" }],
  time: { active: 20 },
}

const acmeKit: PromptProject = { id: "p-acme-kit", worktree: "/dev/acme-kit", vcs: "git", worktrees: [{ directory: "/dev/acme-kit-fix" }], time: { active: 10 } }

const t = (key: string, params?: Record<string, string | number>) => (params ? `${key}(${Object.values(params).join(",")})` : key)

const plural = (key: string, count: number) => `${key}(${count})`

/** A start screen in `molly` on its own checkout, with what the chip asked for recorded. */
function setup(input: { directory?: string; selection?: string; settings?: Record<string, ProjectSettings>; remote?: string; elsewhere?: boolean } = {}) {
  return createRoot((dispose) => {
    const [value, setValue] = createSignal(input.selection ?? "main")
    const [removed, setRemoved] = createSignal<readonly string[]>([])
    const [asked, setAsked] = createSignal(false)
    const moves: [string, string | undefined, string][] = []
    const saved: ProjectSettings[] = []
    const browsed: string[] = []

    const list: List = {
      projects: Object.entries(input.settings ?? {}).map(([projectID, settings]) => ({ projectID, directory: `/dev/${projectID}`, settings })),
      defaults: { worktree: false },
      branchPrefix: "molly",
    }

    const workspace: PlaceWorkspace = {
      selection: { value, set: setValue, picked: () => undefined, branch: () => {} },
      project: { root: () => "/dev/molly", workspaces: () => ["/dev/molly-wt"] },
      bar: { checkout: () => ({ branch: "dev" }) },
      branches: async () => [],
    }

    const place = quietPlaceModel({
      project: molly,
      projects: () => [acmeKit, molly],
      directory: () => input.directory ?? "/dev/molly",
      workspace,
      newBranch: () => "",
      setNewBranch: () => {},
      t,
      plural,
      moveTo: (directory, server, selection) => moves.push([directory, server, selection]),
      browse: () => {},
      remote: input.remote,
      elsewhere: input.elsewhere
        ? [
            { key: "sidecar", name: "laptop", current: true, browse: () => browsed.push("sidecar") },
            { key: "ssh:1", name: "build-host", current: false, browse: () => browsed.push("ssh:1") },
          ]
        : undefined,
      worktrees: () => true,
      onDone: () => {},
      openRequest: { pending: asked, take: () => setAsked(false) },
      settings: {
        list: () => list,
        removed,
        toggle: (path) => setRemoved(removed().includes(path) ? removed().filter((item) => item !== path) : [...removed(), path]),
        reload: () => {},
        save: async (settings) => void saved.push(settings),
        open: () => {},
      },
    })

    return { place, moves, value, saved, browsed, setAsked, dispose }
  })
}

describe("the place chip", () => {
  test("names the project and its branch; the project's row is chosen, the latest session first", () => {
    const { place, dispose } = setup()

    expect([place.label, place.tail, place.mode]).toEqual(["molly", "dev", "folder"])
    expect(place.recent.map((row) => [row.name, row.selected])).toEqual([
      ["molly", true],
      ["acme-kit", false],
    ])
    dispose()
  })

  test("another project moves the draft there, on its own checkout; the chosen one changes nothing", () => {
    const { place, moves, dispose } = setup({ selection: "create" })

    place.onRecent(place.recent.find((item) => item.name === "acme-kit")!.id)
    place.onRecent(place.recent.find((item) => item.name === "molly")!.id)
    expect(moves).toEqual([["/dev/acme-kit", undefined, "main"]])
    dispose()
  })

  test("a row carries the marks of its project's settings", () => {
    const { place, dispose } = setup({ settings: { "p-acme-kit": { additionalFolders: ["/dev/core", "/dev/proxy"], folderSettings: {}, worktree: true } } })

    expect(place.recent.find((row) => row.name === "acme-kit")?.hint).toBe("/dev/acme-kit · quiet.projects.badge.folders(2) · quiet.projects.badge.worktree")
    expect(place.recent.find((row) => row.name === "molly")?.hint).toBe("/dev/molly")
    dispose()
  })

  test("a worktree of this project or the folder itself only changes where the session runs", () => {
    const { place, moves, value, dispose } = setup()

    place.onExisting("/dev/molly-wt")
    expect([place.mode, place.label]).toEqual(["existing", "molly-wt"])
    place.onFolder()
    expect(value()).toBe("main")
    expect(moves).toEqual([])
    dispose()
  })

  test("a folder inside the project is the place itself, not the checkout, and stays it with no worktree", () => {
    const { place, value, dispose } = setup({ directory: "/dev/molly/packages/app", selection: "/dev/molly/packages/app" })

    expect([place.mode, place.label]).toEqual(["folder", "app"])
    place.onNew()
    place.onFolder()
    expect(value()).toBe("/dev/molly/packages/app")
    dispose()
  })

  test("the project's extra folders can be left out for this session, and the chip counts the ones kept", () => {
    const { place, dispose } = setup({ settings: { "p-molly": { additionalFolders: ["/dev/core", "/dev/proxy"], folderSettings: {}, worktree: false } } })

    expect(place.project?.foldersTitle).toBe("quiet.projects.badge.folders(2)")
    expect(place.tail).toBe("dev · quiet.projects.badge.folders(2)")
    place.project?.folders[0]?.onToggle()
    expect(place.project?.folders.map((folder) => [folder.name, folder.kept])).toEqual([
      ["core", false],
      ["proxy", true],
    ])
    expect(place.tail).toBe("dev · quiet.projects.badge.folders(1)")
    dispose()
  })

  test("saving keeps the folders the session keeps and its worktree choice", async () => {
    const { place, saved, dispose } = setup({
      selection: "create",
      settings: { "p-molly": { additionalFolders: ["/dev/core", "/dev/proxy"], folderSettings: { "/dev/core": { worktree: true } }, worktree: false } },
    })

    place.project?.folders[1]?.onToggle()
    place.project?.save.onSave()
    await Promise.resolve()
    expect(saved).toEqual([{ additionalFolders: ["/dev/core"], folderSettings: { "/dev/core": { worktree: true } }, worktree: true }])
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

  test("a new worktree says so beside the project until a branch is typed", () => {
    const { place, dispose } = setup({ selection: "create" })

    expect([place.mode, place.label, place.tail]).toEqual(["new", "molly", "quiet.place.newTail"])
    dispose()
  })

  test("a project on another server names it beside the chip", () => {
    const { place, dispose } = setup({ remote: "build-host" })

    expect([place.label, place.tail]).toEqual(["molly", "build-host · dev"])
    dispose()
  })

  test("a folder can be chosen on every other server, this computer by those words", () => {
    const { place, browsed, dispose } = setup({ elsewhere: true })

    expect(place.elsewhere?.map((item) => item.label)).toEqual(["quiet.place.browseHere", "quiet.place.browseOn(build-host)"])
    place.elsewhere?.[1]?.onBrowse()
    expect(browsed).toEqual(["ssh:1"])
    dispose()
  })
})

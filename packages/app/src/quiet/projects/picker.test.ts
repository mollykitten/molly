import { describe, expect, test } from "bun:test"
import type { List, ProjectSettings } from "./client"
import { badges, draftSettings, keptFolders, modelOf, projectStart, settingsOf, wantsWorktree } from "./picker"

const labels = { worktree: "worktree", folders: (count: number) => `+${count} ${count === 1 ? "folder" : "folders"}` }

const settings = (extra: Partial<ProjectSettings> = {}): ProjectSettings => ({ additionalFolders: [], folderSettings: {}, worktree: false, ...extra })

const list = (projects: Record<string, ProjectSettings>, defaults: List["defaults"] = { worktree: false }): List => ({
  projects: Object.entries(projects).map(([projectID, value]) => ({ projectID, directory: `/dev/${projectID}`, settings: value })),
  defaults,
  branchPrefix: "molly",
})

describe("badges", () => {
  test("the extra folders and the worktree, and nothing for a project without settings", () => {
    expect(badges(undefined, labels)).toEqual([])
    expect(badges(settings(), labels)).toEqual([])
    expect(badges(settings({ worktree: true, additionalFolders: ["/x"] }), labels)).toEqual(["+1 folder", "worktree"])
    expect(badges(settings({ additionalFolders: ["/x", "/y"] }), labels)).toEqual(["+2 folders"])
  })
})

describe("the defaults of a new draft", () => {
  test("the worktree comes from the project's settings, else from the defaults", () => {
    const files = list({ a: settings({ worktree: false }), b: settings({ worktree: true }) }, { worktree: true })

    expect(wantsWorktree(files, "a")).toBe(false)
    expect(wantsWorktree(files, "b")).toBe(true)
    expect(wantsWorktree(files, "none")).toBe(true)
    expect(wantsWorktree(undefined, "a")).toBe(false)
  })

  test("the model and effort come from the project's settings, else from the defaults", () => {
    const opus = { providerID: "anthropic", id: "claude-opus-5-5" }
    const sonnet = { providerID: "anthropic", id: "claude-sonnet-5-5" }
    const files = list({ a: settings({ model: opus, variant: "high" }), b: settings() }, { worktree: false, model: sonnet, variant: "low" })

    expect(modelOf(files, "a")).toEqual({ model: opus, variant: "high" })
    expect(modelOf(files, "b")).toEqual({ model: sonnet, variant: "low" })
    expect(modelOf(list({}), "a")).toEqual({ model: undefined, variant: undefined })
    expect(settingsOf(files, undefined)).toBeUndefined()
  })
})

describe("the folders of a session", () => {
  const project = settings({
    additionalFolders: ["/dev/core", "/dev/proxy"],
    folderSettings: { "/dev/core": { worktree: true, branch: "main" } },
    worktree: true,
    branch: "dev",
    model: { providerID: "anthropic", id: "claude-opus-5-5" },
    variant: "high",
  })

  test("a folder left out is not kept, and a project without settings keeps none", () => {
    expect(keptFolders(project, ["/dev/core/"])).toEqual(["/dev/proxy"])
    expect(keptFolders(undefined, [])).toEqual([])
  })

  test("the start carries only the kept folders and their settings; without any there is no project start", () => {
    const start = projectStart({ settings: project, removed: ["/dev/proxy"], main: { path: "/dev/kit", worktree: true, base: "dev" }, prefix: "molly", task: "Fix" })

    expect(start).toEqual({
      main: { path: "/dev/kit", worktree: true, base: "dev" },
      additionalFolders: ["/dev/core"],
      folderSettings: { "/dev/core": { worktree: true, branch: "main" } },
      prefix: "molly",
      typed: undefined,
      task: "Fix",
    })
    expect(projectStart({ settings: project, removed: ["/dev/core", "/dev/proxy"], main: { path: "/dev/kit", worktree: false }, prefix: "molly", task: "Fix" })).toBeUndefined()
  })

  test("saving the draft keeps the folders it keeps, its worktree choice, and the project's model and effort", () => {
    expect(draftSettings({ current: project, kept: ["/dev/core"], worktree: false })).toEqual({
      additionalFolders: ["/dev/core"],
      folderSettings: { "/dev/core": { worktree: true, branch: "main" } },
      worktree: false,
      model: { providerID: "anthropic", id: "claude-opus-5-5" },
      variant: "high",
    })
    expect(draftSettings({ kept: [], worktree: true, base: "dev" })).toEqual({ additionalFolders: [], folderSettings: {}, worktree: true, branch: "dev" })
  })
})
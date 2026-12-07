import { describe, expect, test } from "bun:test"
import type { MollyEnvironments } from "@opencode/schema/molly-environments"
import { chosen, fromDraft, hintOf, rows, suggestedName, withoutWorktrees, worktreeLine } from "./picker"

const labels = { worktree: "Worktree", local: "Local", folders: (count: number) => `+${count} ${count === 1 ? "folder" : "folders"}` }

const environment = (id: string, name: string, extra: { worktree?: boolean; folders?: string[] } = {}): MollyEnvironments.Environment => ({
  id,
  name,
  createdAt: 0,
  lastUsedAt: 0,
  target: { kind: "local", cwd: `/dev/${name}`, additionalFolders: extra.folders ?? [], folderSettings: {} },
  settings: { worktree: extra.worktree ?? false },
})

const list = (...environments: MollyEnvironments.Environment[]): MollyEnvironments.List => ({
  environments,
  local: { id: "local", name: "Local", settings: { worktree: false } },
  branchPrefix: "molly",
})

describe("hintOf", () => {
  test("how it starts, and the extra folders it brings", () => {
    expect(hintOf(environment("a", "a"), labels)).toBe("Local")
    expect(hintOf(environment("a", "a", { worktree: true }), labels)).toBe("Worktree")
    expect(hintOf(environment("a", "a", { worktree: true, folders: ["/x"] }), labels)).toBe("Worktree · +1 folder")
    expect(hintOf(environment("a", "a", { folders: ["/x", "/y"] }), labels)).toBe("Local · +2 folders")
  })
})

describe("rows", () => {
  test("the saved ones in the server's order, one selected, no row for working without one", () => {
    const result = rows({ list: list(environment("1", "acme-kit", { worktree: true }), environment("2", "core")), selected: "2", labels })

    expect(result.map((row) => [row.id, row.selected])).toEqual([["1", false], ["2", true]])
    expect(result[0]).toMatchObject({ name: "acme-kit", hint: "acme-kit · Worktree" })
  })

  test("the hint names the repository the main folder is in", () => {
    const repo = (path: string) => (path.startsWith("/dev/acme-kit") ? "acme-kit-app" : undefined)
    const result = rows({ list: list(environment("1", "acme-kit", { folders: ["/x"] }), environment("2", "core")), selected: "local", labels, repo })

    expect(result.map((row) => row.hint)).toEqual(["acme-kit-app · Local · +1 folder", "core · Local"])
  })

  test("nothing is selected while none is chosen or the chosen one is gone", () => {
    expect(rows({ list: list(environment("1", "acme-kit")), selected: "local", labels }).some((row) => row.selected)).toBe(false)
    expect(rows({ list: list(environment("1", "acme-kit")), selected: "removed", labels }).some((row) => row.selected)).toBe(false)
    expect(rows({ list: undefined, selected: "1", labels })).toEqual([])
  })
})

describe("chosen", () => {
  test("the saved environment, nothing for Local or a missing one", () => {
    const one = environment("1", "acme-kit")

    expect(chosen(list(one), "1")).toBe(one)
    expect(chosen(list(one), "local")).toBeUndefined()
    expect(chosen(list(one), "gone")).toBeUndefined()
    expect(chosen(undefined, "1")).toBeUndefined()
  })
})

describe("suggestedName and fromDraft", () => {
  test("the folder's name, numbered while taken (without regard to case)", () => {
    expect(suggestedName("/dev/molly", undefined)).toBe("molly")
    expect(suggestedName("/dev/molly/", list(environment("1", "Molly")))).toBe("molly 2")
    expect(suggestedName("/dev/molly", list(environment("1", "molly"), environment("2", "molly 2")))).toBe("molly 3")
  })

  test("what is saved is this folder with the draft's worktree choice", () => {
    expect(fromDraft({ name: " acme-kit ", cwd: "/dev/acme-kit", worktree: true, base: "dev" })).toEqual({
      name: "acme-kit",
      target: { kind: "local", cwd: "/dev/acme-kit", additionalFolders: [], folderSettings: {} },
      settings: { worktree: true, branch: "dev" },
    })
    expect(fromDraft({ name: "a", cwd: "/a", worktree: false }).settings).toEqual({ worktree: false })
  })
})

describe("the worktree line and skipping it", () => {
  const words = { from: (base: string) => `Worktree from ${base}`, current: "the current branch", extras: "Worktrees in the extra folders" }

  const withTrees = (settings: MollyEnvironments.Settings, folderSettings: Record<string, MollyEnvironments.FolderSettings> = {}): MollyEnvironments.Environment => ({
    ...environment("a", "a", { folders: ["/x"] }),
    target: { kind: "local", cwd: "/dev/a", additionalFolders: ["/x"], folderSettings },
    settings,
  })

  test("says where the main worktree starts from, or that only the extra folders get one", () => {
    expect(worktreeLine(withTrees({ worktree: true, branch: "dev" }), words)).toBe("Worktree from dev")
    expect(worktreeLine(withTrees({ worktree: true }), words)).toBe("Worktree from the current branch")
    expect(worktreeLine(withTrees({ worktree: false }, { "/x": { worktree: true } }), words)).toBe("Worktrees in the extra folders")
    expect(worktreeLine(withTrees({ worktree: false }), words)).toBeUndefined()
  })

  test("skipping keeps every folder and turns every worktree off, and leaves the original alone", () => {
    const original = withTrees({ worktree: true, branch: "dev" }, { "/x": { worktree: true, branch: "main" } })
    const skipped = withoutWorktrees(original)

    expect(skipped.target.cwd).toBe("/dev/a")
    expect(skipped.target.additionalFolders).toEqual(["/x"])
    expect(skipped.settings).toEqual({ worktree: false, branch: "dev" })
    expect(skipped.target.folderSettings).toEqual({ "/x": { worktree: false, branch: "main" } })
    expect(original.settings.worktree).toBe(true)
    expect(original.target.folderSettings["/x"]?.worktree).toBe(true)
  })
})

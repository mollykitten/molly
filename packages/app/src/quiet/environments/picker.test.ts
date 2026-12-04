import { describe, expect, test } from "bun:test"
import type { MollyEnvironments } from "@opencode/schema/molly-environments"
import { chosen, fromDraft, hintOf, rows, suggestedName } from "./picker"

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
  const local = { name: "Local · molly", hint: "Current folder" }

  test("Local first, then the saved ones in the server's order, one selected", () => {
    const result = rows({ list: list(environment("1", "sota", { worktree: true }), environment("2", "core")), selected: "2", local, labels })

    expect(result.map((row) => [row.id, row.selected])).toEqual([["local", false], ["1", false], ["2", true]])
    expect(result[1]).toMatchObject({ name: "sota", hint: "Worktree" })
  })

  test("Local is selected by default and when the chosen one is gone", () => {
    expect(rows({ list: list(environment("1", "sota")), selected: "local", local, labels })[0]?.selected).toBe(true)
    expect(rows({ list: list(environment("1", "sota")), selected: "removed", local, labels }).map((row) => row.selected)).toEqual([true, false])
    expect(rows({ list: undefined, selected: "1", local, labels })).toEqual([{ id: "local", name: "Local · molly", hint: "Current folder", selected: true }])
  })
})

describe("chosen", () => {
  test("the saved environment, nothing for Local or a missing one", () => {
    const one = environment("1", "sota")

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
    expect(fromDraft({ name: " sota ", cwd: "/dev/sota", worktree: true, base: "dev" })).toEqual({
      name: "sota",
      target: { kind: "local", cwd: "/dev/sota", additionalFolders: [], folderSettings: {} },
      settings: { worktree: true, branch: "dev" },
    })
    expect(fromDraft({ name: "a", cwd: "/a", worktree: false }).settings).toEqual({ worktree: false })
  })
})

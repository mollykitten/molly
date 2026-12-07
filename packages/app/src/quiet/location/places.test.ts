import { describe, expect, test } from "bun:test"
import { environmentRepos, folderName, foldersLine, parentOf, projectName, recentPlaces, repoOf, searchPlaces, type PlaceProject } from "./places"

const molly = {
  name: "molly",
  worktree: "/Users/a/dev/molly",
  sandboxes: ["/Users/a/dev/molly/.claude/worktrees/picker"],
  worktrees: [{ directory: "/Users/a/dev/molly/.claude/worktrees/picker" }, { directory: "/Users/a/dev/molly" }],
}

const sota = { worktree: "/Users/a/dev/work/sota-client" }

const core = { name: "sota-core", worktree: "/Users/a/dev/sota-core" }

const worktreeOf = (repo: string) => `Worktree of ${repo}`

describe("names and places", () => {
  test("a folder's name, and where it is with the home folder as ~", () => {
    expect(folderName("/Users/a/dev/molly/")).toBe("molly")
    expect(parentOf("/Users/a/dev/molly")).toBe("~/dev")
    expect(parentOf("/home/a/x")).toBe("~")
    expect(parentOf("/srv/repos/x")).toBe("/srv/repos")
  })
})

describe("repoOf", () => {
  test("the project whose checkout or worktree holds the folder, the deepest one", () => {
    expect(repoOf("/Users/a/dev/molly/packages/app", [molly, sota])).toBe(molly)
    expect(repoOf("/Users/a/dev/molly/.claude/worktrees/picker/src", [molly, sota])).toBe(molly)
    expect(repoOf("/Users/a/dev/work/sota-client", [molly, sota])).toBe(sota)
    expect(repoOf("/Users/a/elsewhere", [molly, sota])).toBeUndefined()

    const nested = { name: "inner", worktree: "/Users/a/dev/molly/vendor/inner" }

    expect(repoOf("/Users/a/dev/molly/vendor/inner/x", [molly, nested])).toBe(nested)
  })
})

describe("recentPlaces", () => {
  test("each project, then its worktrees, in the order given; the root is not listed twice", () => {
    const rows = recentPlaces({ projects: [molly, sota], worktreeOf })

    expect(rows.map((row) => [row.name, row.hint, row.worktree])).toEqual([
      ["molly", "~/dev", undefined],
      ["picker", "Worktree of molly", "/Users/a/dev/molly/.claude/worktrees/picker"],
      ["sota-client", "~/dev/work", undefined],
    ])
  })

  test("the row of the folder the session runs in is chosen, on its server only", () => {
    const here = recentPlaces({ projects: [molly, sota], worktreeOf, current: { directory: "/Users/a/dev/molly/.claude/worktrees/picker" } })

    expect(here.filter((row) => row.selected).map((row) => row.name)).toEqual(["picker"])

    const remote = { ...sota, server: { key: "remote", name: "devbox" } }
    const rows = recentPlaces({ projects: [remote], worktreeOf, current: { directory: sota.worktree } })

    expect(rows[0]).toMatchObject({ hint: "devbox", selected: false })
    expect(recentPlaces({ projects: [remote], worktreeOf, current: { server: "remote", directory: sota.worktree } })[0]?.selected).toBe(true)
  })

  test("nothing is chosen while the place is a new worktree or an environment", () => {
    expect(recentPlaces({ projects: [molly], worktreeOf }).some((row) => row.selected)).toBe(false)
  })

  test("the same checkout on two servers is two rows", () => {
    const rows = recentPlaces({ projects: [{ ...sota, server: { key: "a", name: "A" } }, { ...sota, server: { key: "b", name: "B" } }], worktreeOf })

    expect(rows.map((row) => row.hint)).toEqual(["A", "B"])
  })

  test("a search keeps rows by name or hint; without one only the first few show", () => {
    const rows = recentPlaces({ projects: [molly, sota, core], worktreeOf })

    expect(searchPlaces(rows, "SOTA").map((row) => row.name)).toEqual(["sota-client", "sota-core"])
    expect(searchPlaces(rows, "worktree of").map((row) => row.name)).toEqual(["picker"])

    const many = Array.from({ length: 12 }, (_, n) => ({ name: `p${n}`, hint: "~/dev" }))

    expect(searchPlaces(many, " ")).toHaveLength(8)
    expect(searchPlaces(many, "p11").map((row) => row.name)).toEqual(["p11"])
  })
})

describe("an environment's repositories", () => {
  const repo = (path: string) => {
    const found = repoOf<PlaceProject>(path, [molly, sota, core])

    return found ? projectName(found) : undefined
  }

  test("the main folder's repository, and the other ones of the extra folders", () => {
    expect(environmentRepos({ cwd: "/Users/a/dev/work/sota-client", additionalFolders: ["/Users/a/dev/sota-core/kittencore", "/Users/a/dev/sota-core/vpn", "/Users/a/dev/work/sota-client/ios"] }, repo)).toEqual({
      main: "sota-client",
      extras: ["sota-core"],
    })
    expect(environmentRepos({ cwd: "/tmp/scratch", additionalFolders: ["/opt/sing-box"] }, repo)).toEqual({ main: "scratch", extras: ["sing-box"] })
  })

  test("the folders in a line, each with its repository when that is named otherwise", () => {
    expect(foldersLine({ cwd: "/Users/a/dev/work/sota-client", additionalFolders: ["/Users/a/dev/sota-core/kittencore", "/opt/sing-box"] }, repo)).toBe(
      "sota-client, kittencore (sota-core), sing-box",
    )
  })
})

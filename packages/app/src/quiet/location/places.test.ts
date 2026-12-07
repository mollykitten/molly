import { describe, expect, test } from "bun:test"
import { environmentRepos, folderName, foldersLine, homePath, projectName, recentPlaces, repoOf, searchPlaces, type PlaceProject } from "./places"

const molly = {
  name: "molly",
  worktree: "/Users/a/dev/molly",
  sandboxes: ["/Users/a/dev/molly/.claude/worktrees/picker"],
  worktrees: [{ directory: "/Users/a/dev/molly/.claude/worktrees/picker" }, { directory: "/Users/a/dev/molly" }],
}

const acmeKit = { worktree: "/Users/a/dev/work/acme-kit" }

const core = { name: "acme-kit-core", worktree: "/Users/a/dev/acme-kit-core" }

const worktreeOf = (repo: string) => `Worktree of ${repo}`

describe("names and places", () => {
  test("a folder's name, and its whole path with the home folder as ~", () => {
    expect(folderName("/Users/a/dev/molly/")).toBe("molly")
    expect(homePath("/Users/a/dev/molly/")).toBe("~/dev/molly")
    expect(homePath("/home/a")).toBe("~")
    expect(homePath("/srv/repos/x")).toBe("/srv/repos/x")
  })
})

describe("repoOf", () => {
  test("the project whose checkout or worktree holds the folder, the deepest one", () => {
    expect(repoOf("/Users/a/dev/molly/packages/app", [molly, acmeKit])).toBe(molly)
    expect(repoOf("/Users/a/dev/molly/.claude/worktrees/picker/src", [molly, acmeKit])).toBe(molly)
    expect(repoOf("/Users/a/dev/work/acme-kit", [molly, acmeKit])).toBe(acmeKit)
    expect(repoOf("/Users/a/elsewhere", [molly, acmeKit])).toBeUndefined()

    const nested = { name: "inner", worktree: "/Users/a/dev/molly/vendor/inner" }

    expect(repoOf("/Users/a/dev/molly/vendor/inner/x", [molly, nested])).toBe(nested)
  })
})

describe("recentPlaces", () => {
  test("each project, then its worktrees; the hint is the whole path, cut at its start; the root is not listed twice", () => {
    const rows = recentPlaces({ projects: [molly, acmeKit], worktreeOf })

    expect(rows.map((row) => [row.name, row.hint, row.clip, row.worktree])).toEqual([
      ["acme-kit", "~/dev/work/acme-kit", "start", undefined],
      ["molly", "~/dev/molly", "start", undefined],
      ["picker", "Worktree of molly", "end", "/Users/a/dev/molly/.claude/worktrees/picker"],
    ])
  })

  test("projects in one folder differ by the end of their paths", () => {
    const a = { worktree: "/Users/a/dev/smoke/one-place/proj-a" }
    const b = { worktree: "/Users/a/dev/smoke/one-place/proj-b" }

    expect(recentPlaces({ projects: [a, b], worktreeOf }).map((row) => row.hint)).toEqual([
      "~/dev/smoke/one-place/proj-a",
      "~/dev/smoke/one-place/proj-b",
    ])
  })

  test("the order does not follow the server's activity order: used first, then by name, then by path", () => {
    const a = { name: "proj-a", worktree: "/x/proj-a" }
    const b = { name: "proj-b", worktree: "/x/proj-b" }
    const home = { name: "Home", worktree: "/x/home" }
    const used = { name: "zeta", worktree: "/x/zeta", used: true }
    const names = (projects: PlaceProject[]) => recentPlaces({ projects, worktreeOf }).map((row) => row.name)

    expect(names([b, home, used, a])).toEqual(["zeta", "Home", "proj-a", "proj-b"])
    // The same projects after a project was touched (the server lists it first): the same rows.
    expect(names([a, used, b, home])).toEqual(names([b, home, used, a]))

    const twin = { name: "proj-a", worktree: "/w/proj-a" }

    expect(recentPlaces({ projects: [a, twin], worktreeOf }).map((row) => row.hint)).toEqual(["/w/proj-a", "/x/proj-a"])
  })

  test("the row of the folder the session runs in is chosen, on its server only", () => {
    const here = recentPlaces({ projects: [molly, acmeKit], worktreeOf, current: { directory: "/Users/a/dev/molly/.claude/worktrees/picker" } })

    expect(here.filter((row) => row.selected).map((row) => row.name)).toEqual(["picker"])

    const remote = { ...acmeKit, server: { key: "remote", name: "devbox" } }
    const rows = recentPlaces({ projects: [remote], worktreeOf, current: { directory: acmeKit.worktree } })

    expect(rows[0]).toMatchObject({ hint: "devbox", selected: false })
    expect(recentPlaces({ projects: [remote], worktreeOf, current: { server: "remote", directory: acmeKit.worktree } })[0]?.selected).toBe(true)
  })

  test("nothing is chosen while the place is a new worktree or an environment", () => {
    expect(recentPlaces({ projects: [molly], worktreeOf }).some((row) => row.selected)).toBe(false)
  })

  test("the same checkout on two servers is two rows", () => {
    const rows = recentPlaces({ projects: [{ ...acmeKit, server: { key: "a", name: "A" } }, { ...acmeKit, server: { key: "b", name: "B" } }], worktreeOf })

    expect(rows.map((row) => row.hint)).toEqual(["A", "B"])
  })

  test("a search keeps rows by name or hint; without one only the first few show", () => {
    const rows = recentPlaces({ projects: [molly, acmeKit, core], worktreeOf })

    expect(searchPlaces(rows, "ACME-KIT").map((row) => row.name)).toEqual(["acme-kit", "acme-kit-core"])
    expect(searchPlaces(rows, "worktree of").map((row) => row.name)).toEqual(["picker"])

    const many = Array.from({ length: 12 }, (_, n) => ({ name: `p${n}`, hint: "~/dev" }))

    expect(searchPlaces(many, " ")).toHaveLength(8)
    expect(searchPlaces(many, "p11").map((row) => row.name)).toEqual(["p11"])
  })
})

describe("an environment's repositories", () => {
  const repo = (path: string) => {
    const found = repoOf<PlaceProject>(path, [molly, acmeKit, core])

    return found ? projectName(found) : undefined
  }

  test("the main folder's repository, and the other ones of the extra folders", () => {
    expect(environmentRepos({ cwd: "/Users/a/dev/work/acme-kit", additionalFolders: ["/Users/a/dev/acme-kit-core/acme-core", "/Users/a/dev/acme-kit-core/vpn", "/Users/a/dev/work/acme-kit/ios"] }, repo)).toEqual({
      main: "acme-kit",
      extras: ["acme-kit-core"],
    })
    expect(environmentRepos({ cwd: "/tmp/scratch", additionalFolders: ["/opt/acme-proxy"] }, repo)).toEqual({ main: "scratch", extras: ["acme-proxy"] })
  })

  test("the folders in a line, each with its repository when that is named otherwise", () => {
    expect(foldersLine({ cwd: "/Users/a/dev/work/acme-kit", additionalFolders: ["/Users/a/dev/acme-kit-core/acme-core", "/opt/acme-proxy"] }, repo)).toBe(
      "acme-kit, acme-core (acme-kit-core), acme-proxy",
    )
  })
})

import { describe, expect, test } from "bun:test"
import { folderName, homePath, recentPlaces, repoOf, searchPlaces, type PlaceProject } from "./places"

const molly = {
  name: "molly",
  worktree: "/Users/a/dev/molly",
  sandboxes: ["/Users/a/dev/molly/.claude/worktrees/picker"],
  worktrees: [{ directory: "/Users/a/dev/molly/.claude/worktrees/picker" }, { directory: "/Users/a/dev/molly" }],
}

const acmeKit = { worktree: "/Users/a/dev/work/acme-kit" }

const core = { name: "acme-kit-core", worktree: "/Users/a/dev/acme-kit-core" }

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
  test("one row a project, its worktrees not listed; the hint is the whole path, cut at its start", () => {
    const rows = recentPlaces({ projects: [molly, acmeKit] })

    expect(rows.map((row) => [row.name, row.hint, row.clip])).toEqual([
      ["acme-kit", "~/dev/work/acme-kit", "start"],
      ["molly", "~/dev/molly", "start"],
    ])
  })

  test("the marks of a project's settings follow its path", () => {
    const rows = recentPlaces({ projects: [molly, acmeKit], marks: (project) => (project === molly ? ["+2 folders", "worktree"] : []) })

    expect(rows.map((row) => row.hint)).toEqual(["~/dev/work/acme-kit", "~/dev/molly · +2 folders · worktree"])
  })

  test("the project with the latest session comes first, then the ones without activity by name", () => {
    const a = { name: "proj-a", worktree: "/x/proj-a" }
    const b = { name: "proj-b", worktree: "/x/proj-b", time: { active: 20 } }
    const home = { name: "Home", worktree: "/x/home" }
    const used = { name: "zeta", worktree: "/x/zeta", used: true, time: { active: 30 } }
    const names = (projects: PlaceProject[]) => recentPlaces({ projects }).map((row) => row.name)

    expect(names([b, home, used, a])).toEqual(["zeta", "proj-b", "Home", "proj-a"])

    const twin = { name: "proj-a", worktree: "/w/proj-a" }

    expect(recentPlaces({ projects: [a, twin] }).map((row) => row.hint)).toEqual(["/w/proj-a", "/x/proj-a"])
  })

  test("the draft's project is chosen, on its server only", () => {
    const here = recentPlaces({ projects: [molly, acmeKit], current: { directory: "/Users/a/dev/molly" } })

    expect(here.filter((row) => row.selected).map((row) => row.name)).toEqual(["molly"])

    const remote = { ...acmeKit, server: { key: "remote", name: "devbox" } }
    const rows = recentPlaces({ projects: [remote], current: { directory: acmeKit.worktree } })

    expect(rows[0]).toMatchObject({ hint: "devbox", selected: false })
    expect(recentPlaces({ projects: [remote], current: { server: "remote", directory: acmeKit.worktree } })[0]?.selected).toBe(true)
  })

  test("the same checkout on two servers is two rows", () => {
    const rows = recentPlaces({ projects: [{ ...acmeKit, server: { key: "a", name: "A" } }, { ...acmeKit, server: { key: "b", name: "B" } }] })

    expect(rows.map((row) => row.hint)).toEqual(["A", "B"])
  })

  test("a search keeps rows by name or hint; without one only the first few show", () => {
    const rows = recentPlaces({ projects: [molly, acmeKit, core] })

    expect(searchPlaces(rows, "ACME-KIT").map((row) => row.name)).toEqual(["acme-kit", "acme-kit-core"])

    const many = Array.from({ length: 12 }, (_, n) => ({ name: `p${n}`, hint: "~/dev" }))

    expect(searchPlaces(many, " ")).toHaveLength(8)
    expect(searchPlaces(many, "p11").map((row) => row.name)).toEqual(["p11"])
  })
})

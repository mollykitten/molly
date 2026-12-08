import { describe, expect, test } from "bun:test"
import {
  draftTarget,
  keepsFallback,
  keptWorktree,
  markFallbackDraft,
  nextDraftPlace,
  readLastPlace,
  readStartFrom,
  startedLocally,
  startPlace,
  writeLastPlace,
  writeStartFrom,
} from "./last-place"

const memory = () => {
  const items = new Map<string, string>()

  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) }
}

describe("the last place", () => {
  test("is written and read back", () => {
    const storage = memory()
    const place = { server: "local", directory: "/dev/molly", worktree: "/dev/molly-wt", projectID: "prj-1" }

    writeLastPlace(place, storage)
    expect(readLastPlace(storage)).toEqual(place)
  })

  test("nothing stored, damaged or incomplete reads as nothing", () => {
    const storage = memory()

    expect(readLastPlace(storage)).toBeUndefined()
    storage.setItem("molly.place.last", "{not json")
    expect(readLastPlace(storage)).toBeUndefined()
    storage.setItem("molly.place.last", JSON.stringify({ server: "local" }))
    expect(readLastPlace(storage)).toBeUndefined()
    storage.setItem("molly.place.last", JSON.stringify({ server: "local", directory: "/a", worktree: 3, projectID: "" }))
    expect(readLastPlace(storage)).toEqual({ server: "local", directory: "/a", worktree: undefined, projectID: undefined })
  })

  test("a place written before projects had settings reads without its environment", () => {
    const storage = memory()

    storage.setItem("molly.place.last", JSON.stringify({ server: "local", directory: "/a", environment: "env-1" }))
    expect(readLastPlace(storage)).toEqual({ server: "local", directory: "/a", worktree: undefined, projectID: undefined })
  })

  test("storage that throws is a place not kept, never an error", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("blocked")
      },
    }

    expect(() => writeLastPlace({ server: "s", directory: "/a" }, broken)).not.toThrow()
    expect(readLastPlace(broken)).toBeUndefined()
  })

  test("a draft keeps a folder of its own, never main or a worktree still to be made", () => {
    expect(keptWorktree("main")).toBeUndefined()
    expect(keptWorktree("create")).toBeUndefined()
    expect(keptWorktree(undefined)).toBeUndefined()
    expect(keptWorktree("/dev/molly-wt")).toBe("/dev/molly-wt")
  })
})

describe("a started session's default for the project", () => {
  const worktrees = ["/data/worktree/molly/fix-vpn"]

  test("the checkout and a plain subfolder are local", () => {
    expect(startedLocally("main", "/dev/molly", worktrees)).toBe(true)
    expect(startedLocally("/dev/molly", "/dev/molly", worktrees)).toBe(true)
    expect(startedLocally("/dev/molly/packages/app", "/dev/molly", worktrees)).toBe(true)
  })

  test("a new or existing worktree is not", () => {
    expect(startedLocally("create", "/dev/molly", worktrees)).toBe(false)
    expect(startedLocally("/data/worktree/molly/fix-vpn", "/dev/molly", worktrees)).toBe(false)
  })
})

describe("where the next draft opens", () => {
  const last = { server: "local", directory: "/dev/molly", worktree: "/dev/molly-wt", projectID: "prj-molly" }
  const known = (server: string, directory: string) => server === "local" && directory === "/dev/molly"

  test("in the last place while its server and project are there", () => {
    expect(nextDraftPlace({ last, known })).toEqual(last)
    expect(nextDraftPlace({ last: { ...last, directory: "/gone" }, known })).toBeUndefined()
    expect(nextDraftPlace({ last: undefined, known })).toBeUndefined()
  })

  test("a project asked for wins, and keeps the last worktree only when it is the same folder", () => {
    expect(nextDraftPlace({ asked: { server: "local", directory: "/dev/acme-kit" }, last, known })).toEqual({ server: "local", directory: "/dev/acme-kit" })
    expect(nextDraftPlace({ asked: { server: "local", directory: "/dev/molly/" }, last, known })).toEqual({ ...last, directory: "/dev/molly/" })
    expect(nextDraftPlace({ asked: { server: "remote", directory: "/dev/molly" }, last, known })).toEqual({ server: "remote", directory: "/dev/molly" })
  })
})

describe("the next draft with two servers, where B answers later", () => {
  const last = { server: "B", directory: "/dev/molly", worktree: "/dev/molly-wt" }
  const fallback = { server: "A", directory: "/dev/acme-kit" }
  const a = { key: "A", loaded: true, knows: (directory: string) => directory === "/dev/acme-kit" }
  const loadingB = { key: "B", loaded: false, knows: () => false }
  const readyB = { key: "B", loaded: true, knows: (directory: string) => directory === "/dev/molly" }

  test("the redirect waits for B while it loads, instead of opening on A", () => {
    expect(draftTarget({ last, asked: fallback, byKey: false, servers: [a, loadingB], patient: true })).toBe("wait")
  })

  test("once B has loaded, the draft opens in the last place on B", () => {
    expect(draftTarget({ last, asked: fallback, byKey: false, servers: [a, readyB], patient: true })).toEqual({
      place: last,
      fallback: false,
    })
  })

  test("when the time is up, it falls back to A and marks the draft as a fallback", () => {
    expect(draftTarget({ last, asked: fallback, byKey: false, servers: [a, loadingB], patient: false })).toEqual({
      place: fallback,
      fallback: true,
    })
  })

  test("a server that is not listed is not waited for", () => {
    expect(draftTarget({ last, asked: fallback, byKey: false, servers: [a], patient: true })).toEqual({
      place: fallback,
      fallback: true,
    })
  })

  test("a project asked for by key opens at once and is no fallback", () => {
    expect(draftTarget({ last, asked: fallback, byKey: true, servers: [a, loadingB], patient: true })).toEqual({
      place: fallback,
      fallback: false,
    })
  })

  test("with no last place there is nothing to wait for or keep", () => {
    expect(draftTarget({ asked: fallback, byKey: false, servers: [a, loadingB], patient: true })).toEqual({
      place: fallback,
      fallback: false,
    })
  })
})

describe("a draft the fallback opened", () => {
  const opened = { server: "A", directory: "/dev/acme-kit" }

  test("does not write its place until the user moves it, then writes like any draft", () => {
    markFallbackDraft("draft-1", opened)
    expect(keepsFallback("draft-1", { ...opened, projectID: "prj-acme-kit" })).toBe(true)
    expect(keepsFallback("draft-1", { ...opened, worktree: "/dev/acme-kit-wt" })).toBe(false)
    // The mark is gone: going back to the first folder is a choice too.
    expect(keepsFallback("draft-1", opened)).toBe(false)
  })

  test("a draft without the mark always writes", () => {
    expect(keepsFallback("draft-2", opened)).toBe(false)
  })
})

describe("where a new session starts", () => {
  const last = { server: "local", directory: "/dev/molly", worktree: "/dev/molly-wt" }
  const defaultProject = { server: "local", directory: "/Users/me/Documents/Default Project" }
  const known = (_server: string, directory: string) => directory === defaultProject.directory

  test("Last project is the last place, even with a Default Project at hand", () => {
    expect(startPlace({ from: "last", last, defaultProject, known })).toEqual(last)
  })

  test("Default Project is the Default Project's folder", () => {
    expect(startPlace({ from: "default", last, defaultProject, known })).toEqual(defaultProject)
  })

  test("Default Project without its folder, or one the server does not know, is the last place", () => {
    expect(startPlace({ from: "default", last, known })).toEqual(last)
    expect(startPlace({ from: "default", last, defaultProject, known: () => false })).toEqual(last)
  })

  test("the choice is kept, and anything but Default Project reads as Last project", () => {
    const storage = memory()

    expect(readStartFrom(storage)).toBe("last")
    writeStartFrom("default", storage)
    expect(readStartFrom(storage)).toBe("default")
    storage.setItem("molly.place.start", "elsewhere")
    expect(readStartFrom(storage)).toBe("last")
  })
})

import { describe, expect, test } from "bun:test"
import { nest, statusOf, type SubsessionSource } from "./subsessions"

type Entry = { session: SubsessionSource }

const root = (id: string): Entry => ({ session: { id } })

const child = (id: string, parentID: string, created = 0, marker = id): Entry => ({
  session: {
    id,
    metadata: {
      "molly.subsession": {
        sessionID: marker,
        parentID,
        name: id,
        initiation: "user_asked",
        context: "fresh",
        worktree: true,
        directory: `/work/${id}`,
        created,
      },
    },
  },
})

const ids = (list: readonly Entry[]) => list.map((entry) => entry.session.id)

describe("statusOf", () => {
  test("maps the inbox statuses to the four marks", () => {
    expect(statusOf("approval")).toBe("waiting")
    expect(statusOf("input")).toBe("waiting")
    expect(statusOf("working")).toBe("working")
    expect(statusOf("failed")).toBe("failed")
    expect(statusOf("done")).toBe("idle")
    expect(statusOf("ready")).toBe("idle")
  })
})

describe("nest", () => {
  test("keeps plain sessions as roots in their order", () => {
    const { roots, childrenOf } = nest([root("a"), root("b")])

    expect(ids(roots)).toEqual(["a", "b"])
    expect(childrenOf("a")).toEqual([])
  })

  test("nests a child under a parent in the list, sorted by when it was started", () => {
    const { roots, childrenOf } = nest([child("c2", "p", 20), root("p"), child("c1", "p", 10), root("other")])

    expect(ids(roots)).toEqual(["p", "other"])
    expect(ids(childrenOf("p"))).toEqual(["c1", "c2"])
    expect(childrenOf("other")).toEqual([])
  })

  test("a child whose parent is not in the list stays a root", () => {
    const { roots, childrenOf } = nest([root("a"), child("orphan", "gone")])

    expect(ids(roots)).toEqual(["a", "orphan"])
    expect(childrenOf("gone")).toEqual([])
  })

  test("ignores a marker that names another session, as a subagent inherits one", () => {
    const { roots, childrenOf } = nest([root("p"), child("agent", "p", 0, "someone-else")])

    expect(ids(roots)).toEqual(["p", "agent"])
    expect(childrenOf("p")).toEqual([])
  })

  test("a sub-session of a sub-session joins the children of the top session", () => {
    const { roots, childrenOf } = nest([root("p"), child("c", "p", 1), child("g", "c", 2)])

    expect(ids(roots)).toEqual(["p"])
    expect(ids(childrenOf("p"))).toEqual(["c", "g"])
    expect(childrenOf("c")).toEqual([])
  })

  test("a loop of parents and a session that names itself keep every session visible", () => {
    const { roots } = nest([child("a", "b"), child("b", "a"), child("self", "self")])

    expect(ids(roots).toSorted()).toEqual(["a", "b", "self"])
  })
})

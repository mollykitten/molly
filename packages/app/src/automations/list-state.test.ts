import { describe, expect, test } from "bun:test"
import type { ServerHealth } from "@/runtime/server/health-machine"
import { firstError, listLoading, listRetrying, serverLink, type ListQuery } from "./list-state"

const query = (patch: Partial<ListQuery> = {}): ListQuery => ({
  isPending: false,
  isError: false,
  isFetching: false,
  fetchStatus: "idle",
  error: null,
  ...patch,
})

describe("a poll that fails after a good load", () => {
  // TanStack keeps the data of a query whose refetch fails: status turns to error, isPending stays false.
  const failed = query({ isError: true, error: new Error("socket closed") })

  test("is an error to show, not a load", () => {
    expect(firstError([failed])?.message).toBe("socket closed")
    expect(listLoading([failed])).toBe(false)
  })

  test("retrying is a refetch of the failed query only", () => {
    expect(listRetrying([failed])).toBe(false)
    expect(listRetrying([query({ ...failed, isFetching: true }), query()])).toBe(true)
  })
})

describe("loading", () => {
  test("a first fetch in flight is loading", () => {
    expect(listLoading([query({ isPending: true, isFetching: true, fetchStatus: "fetching" })])).toBe(true)
  })

  test("a paused first fetch (offline) is not an endless load", () => {
    expect(listLoading([query({ isPending: true, fetchStatus: "paused" })])).toBe(false)
  })
})

describe("server link", () => {
  // SAFETY: serverLink reads only `type`; the other fields of a health are not touched.
  const health = (type: ServerHealth["type"]) => ({ type }) as ServerHealth

  test("a connected server is ready, unless its only query is paused", () => {
    expect(
      serverLink({ connected: 1, health: [], queries: [query({ isPending: true, fetchStatus: "fetching" })] }),
    ).toBe("ready")
    expect(serverLink({ connected: 1, health: [], queries: [query({ isPending: true, fetchStatus: "paused" })] })).toBe(
      "offline",
    )
    expect(
      serverLink({ connected: 1, health: [], queries: [query({ isPending: true, fetchStatus: "paused" }), query()] }),
    ).toBe("ready")
  })

  test("a server that is still being checked or started is connecting", () => {
    for (const type of ["checking", "starting", "healthy"] as const)
      expect(serverLink({ connected: 0, health: [health(type)], queries: [] })).toBe("connecting")

    expect(serverLink({ connected: 0, health: [undefined], queries: [] })).toBe("connecting")
  })

  test("servers that are down, signed out or incompatible, or none at all, are offline", () => {
    for (const type of ["unreachable", "unauthorized", "incompatible", "auth", "stopped"] as const)
      expect(serverLink({ connected: 0, health: [health(type)], queries: [] })).toBe("offline")

    expect(serverLink({ connected: 0, health: [], queries: [] })).toBe("offline")
  })

  test("one server on its way keeps the screen connecting even when another is down", () => {
    expect(serverLink({ connected: 0, health: [health("unreachable"), health("checking")], queries: [] })).toBe(
      "connecting",
    )
  })
})

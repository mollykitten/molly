import { canUseServer, type ServerHealth } from "@/runtime/server/health-machine"

// The pure part of what the automations screen reads off its list queries and its servers, so the states it shows can
// be tested without a server: a poll that fails keeps its rows, a paused query is not "loading", no server is not "loading".

/** The slice of a TanStack query the screen reads. */
export type ListQuery = {
  readonly isPending: boolean
  readonly isError: boolean
  readonly isFetching: boolean
  readonly fetchStatus: "fetching" | "paused" | "idle"
  readonly error: Error | null
}

/** `ready`: a server answers or is being asked. `connecting`: one is on its way. `offline`: none can be reached. */
export type ServerLink = "ready" | "connecting" | "offline"

export const firstError = (queries: readonly ListQuery[]) => queries.find((query) => query.isError)?.error ?? undefined

/** A first load is in flight. A paused one (the browser is offline) waits for the network and is not loading. */
export const listLoading = (queries: readonly ListQuery[]) =>
  queries.some((query) => query.isPending && query.fetchStatus !== "paused")

export const listRetrying = (queries: readonly ListQuery[]) =>
  queries.some((query) => query.isError && query.isFetching)

const allPaused = (queries: readonly ListQuery[]) =>
  queries.length > 0 && queries.every((query) => query.isPending && query.fetchStatus === "paused")

/**
 * Whether there is a server to read from. A server that has not answered its health check yet, or answered and has no
 * context yet, is connecting; one that is unreachable, signed out, stopped or incompatible is not coming, so the screen says
 * there is no connection instead of waiting for it.
 */
export function serverLink(input: {
  connected: number
  health: readonly (ServerHealth | undefined)[]
  queries: readonly ListQuery[]
}): ServerLink {
  if (input.connected > 0) return allPaused(input.queries) ? "offline" : "ready"

  return input.health.some((health) => canUseServer(health) || health?.type === "starting") ? "connecting" : "offline"
}

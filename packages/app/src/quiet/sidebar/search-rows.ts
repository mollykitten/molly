import type { MollySidebar } from "@opencode/schema/molly-sidebar"
import type { QuietSearch, QuietSearchRow } from "../shell/model"

// The rows of the sidebar's search, from what each server answered: one row per session, the title with its matched words and,
// when words were found in a message, the first such line. Pure, so it is tested without a server.

export type ServerAnswer = {
  /** The server's key, as the sidebar's row keys carry it. */
  server: string
  /** Its answer; `undefined` when the call failed (the server has no sidebar RPC, the connection dropped). */
  output: MollySidebar.SearchOutput | undefined
}

/** How many rows the list shows at most. Each server answers 20; this keeps two servers from filling the sidebar. */
export const MAX_ROWS = 30

const time = (iso: string, fallback: string) => {
  const parsed = Date.parse(iso)

  return Number.isNaN(parsed) ? Date.parse(fallback) || 0 : parsed
}

export function rowOf(server: string, result: MollySidebar.Result, project: (directory: string) => string): QuietSearchRow {
  const titleMatch = result.matches.find((match) => match.messageID === undefined)
  const message = result.matches.find((match) => match.messageID !== undefined)

  // The server marks the words of the title in the snippet it returns for a title match; that is the title when it fits it.
  const titleRanges = titleMatch && titleMatch.snippet === result.title ? titleMatch.ranges : []

  const row: QuietSearchRow = {
    key: `${server}\0${result.sessionID}`,
    title: result.title,
    titleRanges,
    project: project(result.directory),
    time: message ? time(message.time, result.updated) : time(result.updated, result.updated),
    archived: result.archived,
  }

  if (message) {
    row.messageID = message.messageID
    row.snippet = message.snippet
    row.snippetRanges = message.ranges
  }

  return row
}

/**
 * What the field shows for the answers of every server. `building` wins over `ready` (some history is not searchable yet, and
 * `progress` is the least advanced server's), `off` only when no server has an index, `failed` only when no server answered.
 */
export function mergeSearch(
  query: string,
  answers: readonly ServerAnswer[],
  project: (server: string, directory: string) => string,
): QuietSearch {
  const answered = answers.flatMap((answer) => (answer.output ? [{ server: answer.server, output: answer.output }] : []))

  if (answered.length === 0) return { query, status: "failed", results: [], truncated: false }

  const live = answered.filter((answer) => answer.output.status !== "off")

  if (live.length === 0) return { query, status: "off", results: [], truncated: false }

  const building = live.filter((answer) => answer.output.status === "building")

  const results = live
    .flatMap((answer) => answer.output.results.map((result) => rowOf(answer.server, result, (directory) => project(answer.server, directory))))
    .sort((left, right) => right.time - left.time)

  const search: QuietSearch = {
    query,
    status: building.length > 0 ? "building" : "ready",
    results: results.slice(0, MAX_ROWS),
    truncated: live.some((answer) => answer.output.truncated) || results.length > MAX_ROWS,
  }

  if (building.length > 0) search.progress = Math.min(...building.map((answer) => answer.output.progress ?? 0))

  return search
}

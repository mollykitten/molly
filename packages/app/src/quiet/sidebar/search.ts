import { createEffect, createSignal, on, onCleanup } from "solid-js"
import type { QuietSearch } from "../shell/model"
import type { ServerSidebar } from "./state"
import { mergeSearch, type ServerAnswer } from "./search-rows"

/** How long the field waits after a keystroke before it asks. The index answers in well under this, so it is for the typing, not the server. */
export const DEBOUNCE_MS = 150

/** While an index is still reading history, the answer is asked again at this pace so the list fills in. */
export const BUILD_POLL_MS = 2_000

const IDLE: QuietSearch = { query: "", status: "idle", results: [], truncated: false }

/** A query with no letter or digit (only punctuation) has nothing to look for. */
export const searchable = (query: string) => /[\p{L}\p{N}]/u.test(query)

/**
 * The sidebar's search over every server's transcripts. It asks after a short pause, ignores an answer that arrives after a
 * newer question, keeps the last list on screen while the next one is on its way, and asks again while an index is building.
 */
export function createSidebarSearch(input: {
  servers: () => readonly { server: string; sidebar: ServerSidebar }[]
  /** The name of the project a folder on a server belongs to. */
  project: (server: string, directory: string) => string
}) {
  const [query, setQuery] = createSignal("")
  const [state, setState] = createSignal<QuietSearch>(IDLE)

  let sequence = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const clear = () => {
    if (timer !== undefined) clearTimeout(timer)

    timer = undefined
  }

  onCleanup(clear)

  const ask = async (text: string, raw: string, token: number) => {
    const answers: ServerAnswer[] = await Promise.all(
      input.servers().map(async ({ server, sidebar }) => ({
        server,
        output: await sidebar.search({ query: text }).catch(() => undefined),
      })),
    )

    // A newer question was asked while this one was on its way.
    if (token !== sequence) return

    // The field keeps what was typed (a trailing space too); the answer was asked with the trimmed text.
    const next: QuietSearch = { ...mergeSearch(text, answers, input.project), query: raw }

    setState(next)

    if (next.status === "building") {
      clear()
      timer = setTimeout(() => {
        if (token === sequence) void ask(text, raw, token)
      }, BUILD_POLL_MS)
    }
  }

  createEffect(
    on(query, (value) => {
      const text = value.trim()

      sequence += 1
      clear()

      if (!text) return setState({ ...IDLE, query: value })

      if (!searchable(text)) return setState({ query: value, status: "ready", results: [], truncated: false })

      const token = sequence

      // The last list stays while the next one is asked for; a first question shows "searching" with nothing under it.
      setState((current) => ({ ...current, query: value, status: "searching" }))
      timer = setTimeout(() => void ask(text, value, token), DEBOUNCE_MS)
    }),
  )

  /** A session unarchived from its hit: the row stays where it is and no longer says it is archived. */
  const unarchived = (key: string) =>
    setState((current) =>
      current.results.some((row) => row.key === key && row.archived)
        ? { ...current, results: current.results.map((row) => (row.key === key ? { ...row, archived: false } : row)) }
        : current,
    )

  return { query, setQuery, state, unarchived }
}

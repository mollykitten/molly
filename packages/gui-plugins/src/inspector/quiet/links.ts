// What the Repos buttons say to the server. They run the slash commands `/link` and `/unlink` through the session's
// command endpoint, the same path as the composer: the links plugin keeps that door shut to agents on purpose, so there
// is no endpoint of its own. The text below is what the plugin's `words()` reads: a pair of quotes keeps a path with
// spaces together, and a quote inside a path cannot be written at all.

/** A command ready to send, or the reason it cannot be written. */
export type LinkCommand =
  | { readonly ok: true; readonly name: "link" | "unlink"; readonly text: string }
  | { readonly ok: false; readonly error: "empty" | "quote" }

/** The repo names the plugin accepts (a plain word); anything else is read as a path. */
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** Words `/unlink` and `/link` read as something other than a repo's name: `all` removes every link, the others are verbs. */
const RESERVED: ReadonlySet<string> = new Set(["all", "status", "trust", "list"])

const quoted = (value: string): string | undefined => (value.includes('"') ? undefined : `"${value}"`)

/** `/link "<path>"` for a folder the user picked. */
export function linkCommand(path: string): LinkCommand {
  if (path.trim() === "") return { ok: false, error: "empty" }

  const text = quoted(path)

  return text === undefined ? { ok: false, error: "quote" } : { ok: true, name: "link", text }
}

/**
 * `/unlink "<path>"` for a linked repo. By its path, not its name: a name that a group of the user's shares, or `all`, would
 * remove more than this row if the list on screen were stale, and a path only ever names the one folder. Only a path that
 * cannot be written (it holds a quote) falls back to a plain name that is neither `all` nor empty.
 */
export function unlinkCommand(repo: { readonly name: string; readonly path: string }): LinkCommand {
  if (repo.path.trim() !== "") {
    const text = quoted(repo.path)

    if (text !== undefined) return { ok: true, name: "unlink", text }
  }

  if (PLAIN_NAME.test(repo.name) && !RESERVED.has(repo.name.toLowerCase())) return { ok: true, name: "unlink", text: `"${repo.name}"` }

  return { ok: false, error: repo.path.trim() === "" ? "empty" : "quote" }
}

/**
 * The server's own words for a refused command, as they are; undefined when the failure carries none. The client throws
 * a declared error body as an `Error` whose message is the body's, so that is all there is to read.
 */
export function commandError(cause: unknown): string | undefined {
  return cause instanceof Error && cause.message.trim() !== "" ? cause.message : undefined
}

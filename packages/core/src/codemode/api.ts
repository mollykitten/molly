export * as CodeModeApi from "./api.js"

import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Context, Effect, Layer } from "effect"

export interface Interface {
  readonly fetch: (request: Request) => Effect.Effect<Response, Error>
}

/** Sends a Code Mode `opencode://` request to this process's OpenCode API. The server provides the real one. */
export class Service extends Context.Service<Service, Interface>()("@opencode/CodeModeApi") {}

const failing = (message: string): Interface => ({ fetch: () => Effect.fail(new Error(message)) })

export const unavailable = failing("opencode:// URLs are unavailable in this environment.")

export const disabled = failing(
  'opencode:// URLs are off. molly turns them on only when OPENCODE_FLAGS=opencode_api is set in the server\'s own environment; config does not.',
)

export const node = makeGlobalNode({
  service: Service,
  layer: Layer.succeed(Service, unavailable),
  deps: [],
})

/**
 * Route segments an agent cannot reach with `opencode://`: the user's terminals and their ptys (whose screen the user
 * never sent to the agent) and, with `restore`, the files of a session put back by the user. A segment is compared
 * after decoding, in any case, so `%74erminal`, `Terminal` and `a//terminal` are the same segment.
 */
const FORBIDDEN_SEGMENTS = new Set(["terminal", "persistent-pty", "pty"])

/** Decodes a URL path segment until it stops changing, so a double-encoded name is read as what the server will. */
function decoded(segment: string) {
  let current = segment

  for (let round = 0; round < 4; round++) {
    const next = safeDecode(current)

    if (next === undefined) return undefined

    if (next === current) return current.toLowerCase()
    current = next
  }

  return undefined
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

/**
 * Whether a normalized API pathname names a route the agent must not call: any route under a terminal or pty, and the
 * `restore` of any session. A path that cannot be decoded is refused rather than guessed at.
 */
export function forbidden(pathname: string) {
  const segments = pathname.split("/").flatMap((segment) => {
    const value = decoded(segment)

    return value === undefined ? [undefined] : value.split("/")
  })

  if (segments.some((segment) => segment === undefined)) return true

  const named = segments.filter((segment): segment is string => !!segment)

  return named.some((segment) => FORBIDDEN_SEGMENTS.has(segment)) || (named[1] === "session" && named.at(-1) === "restore")
}

/**
 * The API path and query an `opencode:///api/...` URL names, with `/api/session/current` naming the calling session.
 * Only that form is accepted: no host (which keeps `opencode://<host>/` free for reaching another server later) and
 * nothing outside `/api/`.
 */
export function path(raw: string, sessionID: string) {
  const parsed = URL.parse(raw)
  if (!parsed || !raw.startsWith("opencode:///") || !parsed.pathname.startsWith("/api/"))
    return Effect.fail(
      new TypeError(`Invalid opencode URI "${raw}": use opencode:///api/..., for example "opencode:///api/session".`),
    )
  const pathname = parsed.pathname.replace(/^\/api\/session\/current(?=\/|$)/, `/api/session/${sessionID}`)
  if (forbidden(pathname))
    return Effect.fail(
      new TypeError(
        `opencode:// cannot reach "${parsed.pathname}": the user's terminals and restoring a session's files are not available to the agent.`,
      ),
    )
  return Effect.succeed(`${pathname}${parsed.search}`)
}

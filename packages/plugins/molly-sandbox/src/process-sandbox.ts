import os from "node:os"
import { createEngine, type ProcessSandbox } from "./engine.js"
import { canonical } from "./paths.js"

export type { ProcessSandbox }
export { hasBackend, scrub } from "./config.js"

// A formatter is not a shell command, so the shell hook never sees it. The server starts it for a session, and it runs code the
// session may have written (`prettier.config.js`, a `.prettierrc.js`, a plugin in `node_modules`). This gives it the profile that
// session's shell commands run under, from the same engine, so the two cannot drift apart.
//
// An engine is kept per worktree and home: it caches what it finds about the repository's git directories, and a formatter runs after
// every write of the session.

const engines = new Map<string, ReturnType<typeof createEngine>>()
const MAX_ENGINES = 64

/**
 * What a process the server starts for `sessionID` runs under (a formatter), in the worktree `root`. `platform` is for tests.
 * Never throws: a profile that cannot be built is `refused`, with the reason.
 */
export function processSandbox(input: {
  sessionID?: string
  /** The session's directory (the Location's). */
  root: string
  env?: Record<string, string | undefined>
  home?: string
  platform?: NodeJS.Platform
}): ProcessSandbox {
  try {
    const env = input.env ?? process.env
    const home = input.home ?? os.homedir()
    const platform = input.platform ?? process.platform
    // The engine reads `env` at each call, so an environment object a test changes is not frozen into a cached engine: key by identity too.
    const key = [canonical(input.root), home, platform, env.MOLLY_HOME ?? "", env.XDG_DATA_HOME ?? ""].join("\0")
    let engine = engines.get(key)
    if (!engine) {
      if (engines.size >= MAX_ENGINES) engines.clear()
      engine = createEngine({ root: input.root, env, home, platform })
      engines.set(key, engine)
    }
    return engine.forProcess(input.sessionID)
  } catch (error) {
    return { kind: "refused", reason: `molly-sandbox could not set up the sandbox: ${error instanceof Error ? error.message : String(error)}` }
  }
}

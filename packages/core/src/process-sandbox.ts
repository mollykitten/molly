export * as ProcessSandbox from "./process-sandbox.js"

import { processSandbox, scrub } from "@molly/plugin-sandbox/process-sandbox"

/**
 * A program the server starts for a session, but not as that session's shell command, runs under the profile that session's shell
 * commands run under: the same `sandbox-exec` profile, the same write boundary (the worktree, the temp folders, a sub-session's
 * keep-out folders), the same closed credential paths and server port. The formatter is the first such program. It runs code the
 * session may have written (`prettier.config.js`, a plugin in `node_modules`), so running it outside the profile would hand the session
 * the server's own rights.
 *
 * - The user turned the sandbox off for every agent: the program runs as before, the way a shell command does then.
 * - There is no backend and the person allowed commands to run without one: the program runs unwrapped, without the variables a
 *   command there is not given (`scrubEnv`).
 * - A profile cannot be built (not macOS without that consent, a folder the profile cannot hold, `sandbox-exec` gone): the program does not run. Fail closed.
 * - The session is in Plan mode: its profile is read-only, so a program that rewrites a file is not run either.
 * - Otherwise `sandbox-exec -f <profile> <program> ...` with a small environment: the server's own is not passed on, so no provider key,
 *   registration or token reaches it. `PATH` is, because the program is a node or bun tool of the project.
 */

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec"

/**
 * The only variables of the server's environment that reach a confined program. A tool needs to find node and bun (`PATH`), a home for
 * its caches, a temp folder and a locale; nothing else is the program's business.
 */
const KEEP = ["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "SHELL", "__CF_USER_TEXT_ENCODING"] as const

const FALLBACK_PATH = "/usr/bin:/bin:/usr/sbin:/sbin"

export type Plan =
  /** No sandbox applies: run the program as it is, with the server's environment extended by the formatter's own. */
  /** With `env`, run it with exactly that; without, with the server's environment extended by the formatter's own. */
  | { readonly kind: "plain"; readonly env?: Record<string, string | undefined> }
  /** Run `command` with `args` and exactly `env`. */
  | {
      readonly kind: "sandboxed"
      readonly command: string
      readonly args: readonly string[]
      readonly env: Record<string, string>
    }
  /** Do not run it, and say why. */
  | { readonly kind: "refused"; readonly reason: string }
  /** The session is in Plan mode, whose profile writes nothing: a program that rewrites a file would only fail, so it is not run. */
  | { readonly kind: "readOnly" }

export interface Options {
  /** The program and its arguments, as the formatter would run them. */
  readonly command: string
  readonly args: readonly string[]
  /** Variables the program is given besides the minimal ones (the formatter's `environment`). */
  readonly environment?: Readonly<Record<string, string>>
  /** The session that wrote the file; none means no sub-session's boundary applies, only the session-independent profile. */
  readonly session?: string
  /** The session's directory (the Location's). */
  readonly root: string
  readonly env?: Record<string, string | undefined>
  readonly home?: string
  /** For tests; defaults to the host platform. */
  readonly platform?: NodeJS.Platform
}

/** The minimal environment of a confined program: `PATH` and the few variables a tool needs, then what the formatter asked for. */
export const minimalEnv = (source: Record<string, string | undefined>, extra?: Readonly<Record<string, string>>): Record<string, string> => {
  const env: Record<string, string> = {}
  for (const name of KEEP) {
    const value = source[name]
    if (value !== undefined && value !== "") env[name] = value
  }
  env.PATH ??= FALLBACK_PATH
  return { ...env, ...extra }
}

export const confine = (options: Options): Plan => {
  const sandbox = processSandbox({
    sessionID: options.session,
    root: options.root,
    env: options.env,
    home: options.home,
    platform: options.platform,
  })
  if (sandbox.kind === "off") {
    if (!sandbox.scrubEnv) return { kind: "plain" }
    const env = { ...(options.env ?? process.env) }
    scrub(env, sandbox.scrubEnv)
    return { kind: "plain", env: { ...env, ...options.environment } }
  }
  if (sandbox.kind === "refused") return { kind: "refused", reason: sandbox.reason }
  if (sandbox.plan) return { kind: "readOnly" }
  return {
    kind: "sandboxed",
    command: SANDBOX_EXEC,
    args: ["-f", sandbox.profile, options.command, ...options.args],
    env: minimalEnv(options.env ?? process.env, options.environment),
  }
}

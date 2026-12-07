export * as FileBoundary from "./file-boundary.js"

import { fileBoundary, type FileBoundary as Boundary } from "@molly/plugin-sandbox/file-boundary"
import { collectStream } from "@opencode/util/process"
import { Effect, Stream } from "effect"
import nodePath from "node:path"
import { ChildProcess } from "effect/process"
import type { ChildProcessSpawner } from "effect/process/ChildProcessSpawner"
import type { Environment } from "./environment/index.js"
import { Failed, NotFound, type Files } from "./environment/files.js"

/**
 * The file tools of a sub-session write through a helper under a sandbox profile.
 *
 * `edit`, `write` and `patch` act in the server's process, and a check of the path text before the write is only a hint: a
 * background process of the child can swap a directory for a link into its parent's folder between the check and the write. A
 * sub-session's writes (write, append, mkdir, remove, move) therefore run in a `sandbox-exec` child that keeps out of the folders the
 * session keeps out of (`$MOLLY_HOME/sandbox/family/<id>.json`, the same closing as its shell), so the kernel decides by the real
 * path at the moment of the write. Reads stay native. A session that is nobody's recorded sub-session, one that keeps out of nothing,
 * a remote environment and a platform without `sandbox-exec` are not touched.
 */

const SANDBOX_EXEC = "/usr/bin/sandbox-exec"
const NOT_FOUND = 44
const MAX_ERROR_BYTES = 64 * 1024
const utf8 = new TextDecoder()

// BSD userland (macOS): no GNU `stat -c`. Every program is named by its absolute path and the helper's PATH holds only the system
// directories, so nothing the child planted in a directory on the server's PATH can run inside the helper. The target's absence is
// read with `-e`/`-L`, which does not follow a final link. `Files.move` moves into an existing directory (as the local driver does);
// `mv -h` keeps a symbolic link at the end from being followed, so a link is replaced like the local rename does.
const MV = "/bin/mv"
const writeScript = `/bin/mkdir -p -- "$2" && /bin/cat > "$1"`
const appendScript = `/bin/cat >> "$1"`
const mkdirScript = `/bin/mkdir -p -- "$1"`
const removeScript = `/bin/rm -rf -- "$1"`
const moveScript = `
[ -e "$1" ] || [ -L "$1" ] || exit ${NOT_FOUND}
if [ -d "$2" ] && [ ! -L "$2" ]; then dest="$3"; else dest="$2"; fi
if [ -d "$dest" ] && [ ! -L "$dest" ]; then
  # A rename never goes into a directory that is already at the destination: it replaces an empty one with a directory, and
  # refuses anything else. (\`mv\` alone would move the source inside it.)
  if [ -d "$1" ] && [ ! -L "$1" ]; then /bin/rmdir -- "$dest" || exit 1; else echo "mv: $dest: Is a directory" >&2; exit 1; fi
fi
${MV} -f -h -- "$1" "$dest"
`
const HELPER_ENV = { LC_ALL: "C", PATH: "/usr/bin:/bin" }

/** Environments whose writes run under a boundary, so what runs after a write (a formatter) knows it is not the session's own. */
const bounded = new WeakSet<object>()
export const isBounded = (environment: Environment.Interface): boolean => bounded.has(environment)
/** Marks `environment` as one whose writes run under a boundary (`apply` does it; exposed for a test of what reads the mark). */
export const mark = (environment: Environment.Interface): Environment.Interface => {
  bounded.add(environment)
  return environment
}

const REFUSED = /operation not permitted/i
const refusal = (boundary: Boundary) =>
  `Writing there is closed by the sandbox: this session keeps out of ${boundary.keepOut.join(", ")}. ` +
  `A sub-session cannot write into its parent's folders.`

export interface Options {
  /** The session's directory (the Location's). */
  readonly root: string
  readonly env?: Record<string, string | undefined>
  readonly home?: string
  /** For tests; defaults to the host platform. */
  readonly platform?: NodeJS.Platform
}

/** The boundary of this session's file writes, if it has one here. */
export const boundaryOf = (environment: Environment.Interface, sessionID: string, options: Options): Boundary | undefined =>
  environment.local && (options.platform ?? process.platform) === "darwin"
    ? fileBoundary({ sessionID, root: options.root, env: options.env, home: options.home })
    : undefined

/** `files` with its writes run under `boundary`. */
export const guardFiles = (files: Files, spawner: ChildProcessSpawner["Service"], boundary: Boundary): Files => {
  type Result = { readonly exitCode: number; readonly stderr: string }
  const run = (path: string, script: string, args: ReadonlyArray<string> = [], stdin?: Uint8Array): Effect.Effect<Result, Failed> =>
    Effect.scoped(
      Effect.gen(function* () {
        const command = ChildProcess.make(SANDBOX_EXEC, ["-p", boundary.profile, "/bin/sh", "-c", script, "sh", path, ...args], {
          env: HELPER_ENV,
          extendEnv: false,
          stdin: stdin === undefined ? undefined : Stream.make(stdin),
        })
        const handle = yield* spawner.spawn(command).pipe(Effect.mapError((cause) => new Failed({ path, cause })))
        // The output of a helper is a handful of bytes at most; stdout is read so a full pipe can never hold it.
        const [, stderr, exitCode] = yield* Effect.all(
          [collectStream(handle.stdout, MAX_ERROR_BYTES), collectStream(handle.stderr, MAX_ERROR_BYTES), handle.exitCode],
          { concurrency: "unbounded" },
        ).pipe(Effect.mapError((cause) => new Failed({ path, cause })))
        return { exitCode: Number(exitCode), stderr: utf8.decode(stderr.buffer).trim() }
      }),
    )
  const failure = (path: string, result: Result) => {
    const detail = result.stderr || `Process exited with code ${result.exitCode}`
    return new Failed({ path, cause: new Error(REFUSED.test(detail) ? `${refusal(boundary)} (${detail})` : detail) })
  }
  const complete = (path: string, result: Result): Effect.Effect<void, Failed> =>
    result.exitCode === 0 ? Effect.void : Effect.fail(failure(path, result))
  // Paths travel as arguments of the shell, so any name works (spaces, quotes, a leading `-`, a line break) but a NUL, which no
  // argument can hold: refuse it as a failure of the write, not a crash of the tool.
  const checked = <A>(path: string, values: ReadonlyArray<string>, then: () => Effect.Effect<A, Failed>) =>
    values.some((value) => value.includes("\0"))
      ? Effect.fail(new Failed({ path, cause: new Error("A path with a NUL character cannot be written.") }))
      : then()
  return {
    ...files,
    write: (path, bytes) =>
      checked(path, [path], () => run(path, writeScript, [nodePath.dirname(path)], bytes)).pipe(
        Effect.flatMap((result) => complete(path, result)),
      ),
    append: (path, bytes) =>
      checked(path, [path], () => run(path, appendScript, [], bytes)).pipe(Effect.flatMap((result) => complete(path, result))),
    mkdir: (path) => checked(path, [path], () => run(path, mkdirScript)).pipe(Effect.flatMap((result) => complete(path, result))),
    remove: (path) => checked(path, [path], () => run(path, removeScript)).pipe(Effect.flatMap((result) => complete(path, result))),
    move: (from, to) =>
      checked(from, [from, to], () => run(from, moveScript, [to, nodePath.join(to, nodePath.basename(from))])).pipe(
        Effect.flatMap((result): Effect.Effect<void, NotFound | Failed> => {
          if (result.exitCode === 0) return Effect.void
          return Effect.fail(result.exitCode === NOT_FOUND ? new NotFound({ path: from }) : failure(from, result))
        }),
      ),
  }
}

/**
 * `environment` for a session's file writes: the same environment with its writes under the session's boundary, or the
 * environment itself when the session has none.
 */
export const apply = (environment: Environment.Interface, sessionID: string, options: Options): Environment.Interface => {
  const boundary = boundaryOf(environment, sessionID, options)
  if (boundary === undefined) return environment
  return mark({ ...environment, files: guardFiles(environment.files, environment.spawner, boundary) })
}

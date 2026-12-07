export * as FileBoundary from "./file-boundary.js"

import { fileBoundary, type FileBoundary as Boundary } from "@molly/plugin-sandbox/file-boundary"
import { collectStream } from "@opencode/util/process"
import { Effect, Stream } from "effect"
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

// BSD userland (macOS): no GNU `stat -c`. The target's absence is read with `-e`/`-L`, which does not follow a final link.
const moveScript = `
[ -e "$1" ] || [ -L "$1" ] || exit ${NOT_FOUND}
if [ -d "$2" ] && [ ! -L "$2" ]; then dest="$2/$(basename -- "$1")"; else dest="$2"; fi
mv -- "$1" "$dest"
`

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
          env: { LC_ALL: "C" },
          extendEnv: true,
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
  const failure = (path: string, result: Result) =>
    new Failed({ path, cause: new Error(result.stderr || `Process exited with code ${result.exitCode}`) })
  const complete = (path: string, result: Result): Effect.Effect<void, Failed> =>
    result.exitCode === 0 ? Effect.void : Effect.fail(failure(path, result))
  return {
    ...files,
    write: (path, bytes) => run(path, `mkdir -p -- "$(dirname -- "$1")" && cat > "$1"`, [], bytes).pipe(Effect.flatMap((result) => complete(path, result))),
    append: (path, bytes) => run(path, `cat >> "$1"`, [], bytes).pipe(Effect.flatMap((result) => complete(path, result))),
    mkdir: (path) => run(path, `mkdir -p -- "$1"`).pipe(Effect.flatMap((result) => complete(path, result))),
    remove: (path) => run(path, `rm -rf -- "$1"`).pipe(Effect.flatMap((result) => complete(path, result))),
    move: (from, to) =>
      run(from, moveScript, [to]).pipe(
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
  return boundary === undefined ? environment : { ...environment, files: guardFiles(environment.files, environment.spawner, boundary) }
}

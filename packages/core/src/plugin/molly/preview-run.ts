export * as PreviewRun from "./preview-run.js"

import type { MollyPreview } from "@opencode/schema/molly-preview"
import { Effect } from "effect"
import type { Shell } from "../../shell.js"

/**
 * How long to wait for a stopped server to end. The shell service sends SIGTERM and SIGKILLs after 3 s, so the wait has to
 * be longer than that, or a server that ignores SIGTERM is reported as ended while its process is still alive.
 */
export const HALT_WAIT = "5 seconds"

/** What a preview shell carries in its metadata so a later look (or a restarted server) knows it is one. */
export const metaOf = (metadata: Record<string, unknown>): { name: string; port: number } | undefined => {
  const value = metadata.preview
  if (typeof value !== "object" || value === null) return undefined
  const { name, port } = value as { name?: unknown; port?: unknown }
  return typeof name === "string" && typeof port === "number" ? { name, port } : undefined
}

type Stopper = Pick<Shell.Interface, "list" | "stop" | "wait">

/** Stops a server and waits for the shell to end, so the list the caller reads next does not show it. */
export const halt = (shell: Stopper, id: string) =>
  Effect.gen(function* () {
    yield* shell.stop(id as never, "killed")
    yield* shell.wait(id as never).pipe(Effect.timeout(HALT_WAIT))
  }).pipe(Effect.ignore)

/** The preview servers the shell service lists now. */
export const listed = (shell: Pick<Shell.Interface, "list">) =>
  shell.list().pipe(Effect.map((list) => list.filter((info) => metaOf(info.metadata)).map((info) => info.id as string)))

/**
 * Stops the servers in `ids`. Run once when the plugin starts, on the ids `listed` found before anything here could start
 * one: a command the daemon kept through a planned restart is back in the list, nobody in this process started it, and a
 * dev server must not outlive the Molly that started it. The ids are taken first so a server started a moment later is not
 * in the way of the sweep.
 */
export const sweep = (shell: Stopper, ids: readonly string[]) =>
  Effect.forEach(ids, (id) => halt(shell, id), { concurrency: "unbounded", discard: true })

/**
 * How a server that ended is shown. `killed` is a stop (the person's Stop, or Molly shutting down), whatever code the
 * signal left (143 for SIGTERM): it is "exited", not a failure. Otherwise a non-zero code, or an exit before the port ever
 * answered, is a failure.
 */
export const endState = (
  info: { readonly status: string; readonly exit?: number | undefined },
  wasReady: boolean,
): MollyPreview.RunState => {
  if (info.status === "killed") return "exited"
  const failed = info.exit !== undefined && info.exit !== 0
  return failed || !wasReady ? "failed" : "exited"
}

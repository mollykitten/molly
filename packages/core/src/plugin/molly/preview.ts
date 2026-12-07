export * as MollyPreviewPlugin from "./preview.js"

import net from "node:net"
import os from "node:os"
import path from "node:path"
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { ToolFailure } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import type { Context } from "@opencode/plugin/effect/plugin"
import { MollyPreview } from "@opencode/schema/molly-preview"
import { isServerPort } from "@molly/plugin-sandbox/boundary"
import { readSessionMode } from "@molly/plugin-sandbox/session-mode"
import { Effect, Schema, Semaphore } from "effect"
import { Location } from "../../location.js"
import { Permission } from "../../permission.js"
import { Shell } from "../../shell.js"
import type { Shell as ShellSchema } from "@opencode/schema/shell"

type ShellInfo = ShellSchema.Info
import { JudgeTrust } from "./judge-trust.js"
import { MollyHome } from "./home.js"
import { PreviewConfig } from "./preview-config.js"

export const PLUGIN_ID = "molly.preview"

/** How long `preview.start` waits for the port to accept a connection before it says the server is still starting. */
const START_WAIT_MS = 20_000
/** How long the background check keeps looking, for a server that is slow to build. */
const READY_WINDOW_MS = 120_000
const POLL_MS = 400
const LOG_TAIL = 8192
/** The servers that ended and are still shown, so a crash does not vanish from the list. */
const KEEP_ENDED = 8

/** Whether something accepts a connection on the port, on either loopback address `localhost` can mean. */
const accepts = (port: number) =>
  Effect.promise(
    () =>
      new Promise<boolean>((resolve) => {
        let pending = 2
        let done = false
        const finish = (ok: boolean) => {
          if (done) return
          if (ok) {
            done = true
            resolve(true)
          } else if (--pending === 0) resolve(false)
        }
        for (const host of ["127.0.0.1", "::1"]) {
          const socket = net.connect({ port, host })
          socket.setTimeout(300)
          socket.once("connect", () => {
            socket.destroy()
            finish(true)
          })
          socket.once("timeout", () => {
            socket.destroy()
            finish(false)
          })
          socket.once("error", () => {
            socket.destroy()
            finish(false)
          })
        }
      }),
  )

const StartInput = Schema.Struct({
  name: Schema.String.annotate({
    description: "The name of a configuration in launch.json, as `preview.list` shows it",
  }),
})
const NameInput = Schema.Struct({
  name: Schema.String.annotate({ description: "The name of a running preview server" }),
})

/**
 * Preview servers (`docs/molly/preview.md`): the dev servers a project names in `.molly/launch.json` or `.claude/launch.json`.
 *
 * - The files run commands, so nothing starts until the person approves them, pinned to their content (`JudgeTrust`, in
 *   `$MOLLY_HOME/preview/trust.json`). The only writer is `approve`, which must send the hash the page showed; there is no
 *   command and no agent tool for it, and `$MOLLY_HOME` is not writable by agents.
 * - A server starts through the shell service, the way the shell tool starts a command, so the sandbox's `shell.create.before`
 *   hook wraps it. That hook leaves a command alone in some cases (the sandbox is off, a remote machine, an escape the person
 *   approved). The `before` step below runs after the hooks and refuses unless the shell is the sandbox's wrapper, so
 *   nothing from a launch file ever starts without it.
 * - The URL is `http://localhost:<port>` built from the file's port; the port is never one of the Molly server's.
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx: Context) {
    const shell = yield* Shell.Service
    const permission = yield* Permission.Service
    const location = yield* Location.Service
    const scope = yield* Effect.scope
    const writing = Semaphore.makeUnsafe(1)

    const directory = ctx.location.directory as string
    const project = location.project.directory as string
    const root = directory === project || directory.startsWith(project + path.sep) ? project : directory
    // The approval belongs to the folder the files are read from, not to the repository: two worktrees of one repository
    // can have different launch files, and each is approved on its own.
    const canonical = (() => {
      try {
        return realpathSync(root)
      } catch {
        return root
      }
    })()
    const trustFile = path.join(MollyHome.preview(), JudgeTrust.FILE)

    const readTrust = Effect.sync(() => {
      try {
        return JudgeTrust.parse(readFileSync(trustFile, "utf8"))
      } catch {
        return JudgeTrust.parse(undefined)
      }
    })
    const writeTrust = (projects: JudgeTrust.Projects) =>
      Effect.sync(() => {
        mkdirSync(path.dirname(trustFile), { recursive: true })
        writeFileSync(trustFile, JudgeTrust.render(projects), { mode: 0o600 })
      })

    const loaded = () => PreviewConfig.load(root)
    const gateOf = (entries: readonly PreviewConfig.Entry[]) =>
      Effect.gen(function* () {
        if (entries.length === 0) return { state: "none" as const, hash: undefined }
        const hash = PreviewConfig.fingerprint(entries)
        return { state: JudgeTrust.state(yield* readTrust, canonical, hash), hash }
      })

    const ports = () => ({ env: process.env, home: os.homedir() })
    const problemOf = (entry: PreviewConfig.Entry) =>
      isServerPort(entry.port, ports()) ? "That port belongs to the Molly server." : undefined

    // --- what runs -------------------------------------------------------------------------------------------------
    type Tracked = {
      readonly name: string
      readonly port: number
      readonly session: string | undefined
      readonly startedAt: number
    }
    /** The preview servers this process started or found running, by shell id. A server that ended stays for a while. */
    const tracked = new Map<string, Tracked>()
    const ready = new Set<string>()
    const ended: { id: string; state: MollyPreview.RunState; exitCode: number | undefined }[] = []

    const metaOf = (metadata: Record<string, unknown>): { name: string; port: number } | undefined => {
      const value = metadata.preview
      if (typeof value !== "object" || value === null) return undefined
      const { name, port } = value as { name?: unknown; port?: unknown }
      return typeof name === "string" && typeof port === "number" ? { name, port } : undefined
    }

    const adopt = (info: ShellInfo): Tracked | undefined => {
      const known = tracked.get(info.id)
      if (known) return known
      const meta = metaOf(info.metadata)
      if (!meta) return undefined
      const session = typeof info.metadata.sessionID === "string" ? info.metadata.sessionID : undefined
      const entry = { ...meta, session, startedAt: info.time.started }
      tracked.set(info.id, entry)
      return entry
    }

    const running = Effect.fnUntraced(function* () {
      const rows: MollyPreview.Running[] = []
      for (const info of yield* shell.list()) {
        const meta = adopt(info)
        if (!meta) continue
        const accepting = ready.has(info.id) || (yield* accepts(meta.port))
        if (accepting) ready.add(info.id)
        rows.push({
          id: info.id,
          name: meta.name,
          port: meta.port,
          url: PreviewConfig.urlOf(meta.port),
          ...(meta.session ? { session: meta.session } : {}),
          state: accepting ? "ready" : "starting",
          startedAt: meta.startedAt,
        })
      }
      for (const item of ended) {
        const meta = tracked.get(item.id)
        if (!meta) continue
        rows.push({
          id: item.id,
          name: meta.name,
          port: meta.port,
          url: PreviewConfig.urlOf(meta.port),
          ...(meta.session ? { session: meta.session } : {}),
          state: item.state,
          startedAt: meta.startedAt,
          ...(item.exitCode !== undefined ? { exitCode: item.exitCode } : {}),
        })
      }
      return rows.toSorted((a, b) => b.startedAt - a.startedAt)
    })

    const state = Effect.fnUntraced(function* () {
      const found = loaded()
      const gate = yield* gateOf(found.entries)
      return {
        files: found.files,
        configs: found.entries.map((entry) => {
          const problem = problemOf(entry)
          return {
            name: entry.name,
            command: PreviewConfig.commandOf(entry),
            port: entry.port,
            source: entry.source,
            ...(problem ? { problem } : {}),
          }
        }),
        problems: found.problems,
        gate: gate.state,
        ...(gate.hash ? { hash: gate.hash } : {}),
        running: yield* running(),
      } satisfies MollyPreview.State
    })

    /** Stops a server and waits a moment for the shell to end, so the list the caller reads next does not show it. */
    const halt = (id: string) =>
      Effect.gen(function* () {
        yield* shell.stop(id as never, "killed")
        yield* shell.wait(id as never).pipe(Effect.timeout("3 seconds"))
      }).pipe(Effect.ignore)

    // --- the page --------------------------------------------------------------------------------------------------
    const rpc = yield* ctx.rpc
      .register(MollyPreview.Definition, {
        state: () => state().pipe(Effect.orDie),
        approve: ({ hash }, call) =>
          Effect.gen(function* () {
            const found = loaded()
            if (found.entries.length === 0)
              return yield* Effect.fail(call.error("missing", "There is no launch file to approve.", {}))
            if (PreviewConfig.fingerprint(found.entries) !== hash)
              return yield* Effect.fail(call.error("stale", "The launch files changed since they were shown.", {}))
            yield* writeTrust(JudgeTrust.approve(yield* readTrust, canonical, hash))
            yield* notify()
          }).pipe(
            Semaphore.withPermit(writing),
            Effect.andThen(() => state().pipe(Effect.orDie)),
          ),
        stop: ({ id }, call) =>
          Effect.gen(function* () {
            const owned = (yield* shell.list()).find((info) => info.id === id && metaOf(info.metadata))
            if (!owned) return yield* Effect.fail(call.error("unknown", "That is not a running preview server.", {}))
            yield* halt(owned.id)
          }).pipe(Effect.andThen(() => state().pipe(Effect.orDie))),
      })
      .pipe(Effect.orDie)
    const notify = (): Effect.Effect<void> => rpc.events.emit("changed", {}).pipe(Effect.ignore)

    // --- starting and watching -------------------------------------------------------------------------------------
    /** Runs after the sandbox hook: refuses unless the shell is the sandbox's own wrapper, before anything is spawned. */
    const sandboxed = (invocation: { readonly shell: string }) =>
      invocation.shell.startsWith(path.join(MollyHome.dir(), "sandbox", "bin") + path.sep)
        ? Effect.void
        : Effect.fail(
            new ToolFailure({
              message:
                "The sandbox is not wrapping this command (it is off, this is a remote machine, or an escape applies), and Molly does not start a launch file's command without it. Turn the sandbox on in Settings, then try again.",
            }),
          )

    const tail = (id: string) =>
      Effect.gen(function* () {
        const head = yield* shell.output(id as never, { limit: 1 })
        const out = yield* shell.output(id as never, { cursor: Math.max(0, head.size - LOG_TAIL), limit: LOG_TAIL })
        return out.output
      }).pipe(Effect.orElseSucceed(() => ""))

    /** Watches one server: ready when the port answers, ended when the shell exits. Runs in the plugin's scope. */
    const watch = (id: string, meta: Tracked) =>
      Effect.gen(function* () {
        const began = Date.now()
        const exit = Effect.gen(function* () {
          const info = yield* shell.wait(id as never)
          const failed = info.exit !== undefined && info.exit !== 0
          ended.unshift({ id, state: failed || !ready.has(id) ? "failed" : "exited", exitCode: info.exit })
          ended.splice(KEEP_ENDED)
          ready.delete(id)
          yield* notify()
        }).pipe(Effect.ignore)
        yield* Effect.forkIn(exit, scope)
        while (Date.now() - began < READY_WINDOW_MS) {
          if (ready.has(id)) return
          if (yield* accepts(meta.port)) {
            ready.add(id)
            yield* notify()
            if (meta.session)
              yield* rpc.events
                .emit("ready", { session: meta.session, name: meta.name, url: PreviewConfig.urlOf(meta.port) })
                .pipe(Effect.ignore)
            return
          }
          if (ended.some((item) => item.id === id)) return
          yield* Effect.sleep(POLL_MS)
        }
      }).pipe(Effect.ignore)

    const configFor = (name: string) =>
      Effect.gen(function* () {
        const found = loaded()
        const gate = yield* gateOf(found.entries)
        if (found.entries.length === 0)
          return yield* new ToolFailure({
            message: found.problems[0] ?? "There is no .molly/launch.json or .claude/launch.json in this project.",
          })
        if (gate.state !== "trusted")
          return yield* new ToolFailure({
            message: `The launch files ${gate.state === "changed" ? "changed since the person approved them" : "are not approved yet"}. Ask the person to review and approve them in the Servers section of the right panel; nothing starts until then.`,
          })
        const entry = found.entries.find((item) => item.name === name)
        if (!entry)
          return yield* new ToolFailure({
            message: `There is no configuration called "${name}". Known: ${found.entries.map((item) => item.name).join(", ")}.`,
          })
        return entry
      })

    const start = (input: typeof StartInput.Type, context: Parameters<typeof Permission.invocation>[0]) =>
      Effect.gen(function* () {
        const entry = yield* configFor(input.name)
        const existing = (yield* running()).find(
          (item) => item.name === entry.name && (item.state === "starting" || item.state === "ready"),
        )
        if (existing) return { content: `"${entry.name}" is already running at ${existing.url} (${existing.state}).` }
        const problem = problemOf(entry)
        if (problem) return yield* new ToolFailure({ message: `"${entry.name}" cannot start: ${problem}` })
        if (readSessionMode({ sessionID: context.sessionID }) === "plan")
          return yield* new ToolFailure({
            message:
              "Plan mode keeps the sandbox read-only and offline, so a dev server cannot start. Leave plan mode first.",
          })
        if (yield* accepts(entry.port))
          return yield* new ToolFailure({
            message: `Port ${entry.port} already has something listening on it. Stop that first, or change the port in launch.json.`,
          })
        const command = PreviewConfig.commandOf(entry)
        yield* permission
          .assert({
            action: "preview",
            resources: [`${entry.name}: ${command}`],
            save: [`${entry.name}: ${command}`],
            ...Permission.invocation(context),
          })
          .pipe(
            Effect.mapError(
              (error) => new ToolFailure({ message: error instanceof Error ? error.message : String(error) }),
            ),
          )
        const info = yield* shell
          .create(
            {
              command,
              cwd: root,
              metadata: {
                sessionID: context.sessionID,
                background: true,
                preview: { name: entry.name, port: entry.port },
              },
            },
            sandboxed,
          )
          .pipe(
            Effect.mapError((error) =>
              error instanceof ToolFailure
                ? error
                : new ToolFailure({ message: "The server could not be started.", error }),
            ),
          )
        const meta = adopt(info)!
        yield* Effect.forkIn(watch(info.id, meta), scope)
        yield* notify()
        const began = Date.now()
        while (Date.now() - began < START_WAIT_MS) {
          if (ready.has(info.id) || (yield* accepts(entry.port))) {
            ready.add(info.id)
            return {
              content: `"${entry.name}" is up at ${PreviewConfig.urlOf(entry.port)}. The person's browser pane opens it. Read output with preview.logs.`,
            }
          }
          const current = yield* shell.get(info.id).pipe(Effect.orElseSucceed(() => undefined))
          if (current && current.status !== "running") {
            return yield* new ToolFailure({
              message: `"${entry.name}" exited with code ${current.exit ?? "?"} before it was ready.\n${yield* tail(info.id)}`,
            })
          }
          yield* Effect.sleep(POLL_MS)
        }
        return {
          content: `"${entry.name}" is starting at ${PreviewConfig.urlOf(entry.port)} and does not answer yet. Check preview.logs.`,
        }
      })

    const find = (name: string) =>
      Effect.gen(function* () {
        const found = (yield* running()).find(
          (item) => item.name === name && (item.state === "starting" || item.state === "ready"),
        )
        if (!found) return yield* new ToolFailure({ message: `"${name}" is not running.` })
        return found
      })

    yield* ctx.tool
      .transform((editor) => {
        editor.namespace({
          name: "preview",
          description:
            "Dev servers the project names in launch.json: start one under the sandbox, read its output, stop it. The person sees it in the browser pane.",
        })
        editor.add({
          name: "list",
          description:
            "The servers launch.json defines (name, command, port), whether the person approved the file, and which ones run.",
          input: Schema.Struct({}),
          options: { namespace: "preview", codemode: { idempotent: true } },
          execute: () =>
            Effect.gen(function* () {
              const current = yield* state()
              const lines = [
                current.configs.length === 0 ? "No launch file." : `Launch files: ${current.gate}.`,
                ...current.configs.map(
                  (item) =>
                    `- ${item.name}: ${item.command} (port ${item.port}, ${item.source})${item.problem ? ` [${item.problem}]` : ""}`,
                ),
                ...current.running.map((item) => `- running ${item.name}: ${item.url} (${item.state})`),
                ...current.problems,
              ]
              return { content: lines.join("\n") }
            }),
        })
        editor.add({
          name: "start",
          description:
            "Start a dev server by the name it has in launch.json, under the session's sandbox. Needs the person's approval of the launch file. The preview opens in the browser pane when it answers.",
          input: StartInput,
          options: { namespace: "preview", codemode: true },
          execute: (input, context) => start(input, context),
        })
        editor.add({
          name: "logs",
          description: "The last output of a running preview server.",
          input: NameInput,
          options: { namespace: "preview", codemode: { idempotent: true } },
          execute: (input) =>
            find(input.name).pipe(
              Effect.flatMap((item) => tail(item.id)),
              Effect.map((content) => ({ content: content || "(no output yet)" })),
            ),
        })
        editor.add({
          name: "stop",
          description: "Stop a running preview server.",
          input: NameInput,
          options: { namespace: "preview", codemode: true },
          execute: (input) =>
            Effect.gen(function* () {
              const item = yield* find(input.name)
              yield* halt(item.id)
              yield* notify()
              return { content: `Stopped "${input.name}".` }
            }),
        })
      })
      .pipe(Effect.orDie)

    // A dev server does not outlive Molly: when the plugin's scope closes (the server stops), the preview servers stop.
    yield* Effect.addFinalizer(() =>
      shell.list().pipe(
        Effect.flatMap((list) =>
          Effect.forEach(
            list.filter((info) => metaOf(info.metadata)),
            (info) => shell.stop(info.id, "killed").pipe(Effect.ignore),
            { discard: true },
          ),
        ),
        Effect.ignore,
      ),
    )
  }),
})

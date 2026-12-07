import { app } from "electron"
import type { Endpoint } from "@opencode/client/service"
import { Context, Effect, FileSystem, Layer, Option, Path, Schema } from "effect"
import { ServiceHold, SidecarChanged } from "../../shared/ipc-rpc/events"
import { serverDirectoryName } from "../../shared/molly-identity"
import { CHANNEL } from "../constants"
import { emitIpcEvent } from "../ipc-events"
import { ApplicationLifecycle } from "../lifecycle"
import { endsApp } from "../lifecycle/machine"
import { Shutdown } from "../lifecycle/shutdown"
import { applyMollyServiceEnv } from "../molly-isolation"
import { getRendererWindows } from "../windows"
import { BackgroundServiceMachine } from "./background-service-machine"
import { cleanStages } from "./cli-stages"
import { envFingerprint } from "@opencode/client/service-env"
import { keptStages, serviceVersion, shouldRetryEnsure } from "./cli-version"
import { DesktopCli } from "./desktop-cli"
import { getKeepServiceRunning } from "./keep-running"
import { SidecarCredentials } from "./sidecar-credentials"
import { takeSidecarProbe } from "./sidecar-probe"
import { inspectIncumbent, waitForIdleIncumbent } from "./takeover"
import { createHold, type HoldStore } from "./takeover-hold"

export * as BackgroundService from "./background-service"

const RegisteredService = Schema.Struct({ version: Schema.optional(Schema.String) })

export interface Interface {
  readonly connection: Effect.Effect<SidecarCredentials.Data>
  readonly reconnect: Effect.Effect<SidecarCredentials.Data>
  /** Whether the app is holding back from replacing an older service that may be running a turn. */
  readonly hold: Effect.Effect<{ readonly held: boolean; readonly active: number | null }>
  /** The user chose to stop the older service now. */
  readonly restartNow: Effect.Effect<void>
}

/** How often a held replacement looks again at whether the older service has gone idle. */
const HOLD_POLL_MS = 2000

export class Service extends Context.Service<Service, Interface>()("opencode/desktop/BackgroundService") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const context = yield* Effect.context<FileSystem.FileSystem | Path.Path | DesktopCli.Service>()
    const lifecycle = yield* ApplicationLifecycle.Service
    const shutdown = yield* Shutdown.Service

    // Every window shows why the app waits for an older service; a window that opens meanwhile asks for the state.
    const hold = createHold((next) =>
      getRendererWindows().forEach((win) =>
        emitIpcEvent(win.webContents, new ServiceHold({ held: next.held, active: next.held ? next.active : null })),
      ),
    )

    // Fires when the app quits for good: a held replacement then gives up instead of going on to stop the old service.
    const quitting = new AbortController()

    const machine = yield* BackgroundServiceMachine.make({
      probe: probe().pipe(Effect.provide(context)),
      ensure: (mode) => ensure(mode, hold, quitting.signal).pipe(Effect.provide(context)),
      publish: (data) => {
        SidecarCredentials.set(data)
        // Every window moves its requests and event stream to the new origin, not only the one that reconnected.
        const event = new SidecarChanged({ url: data.url })
        getRendererWindows().forEach((win) => emitIpcEvent(win.webContents, event))
      },
    })

    // The service outlives the app unless the user turned that off. A relaunch or an update handoff keeps it either
    // way: the next app adopts it, or replaces it when its version differs.
    const remove = yield* shutdown.add({
      stop: Effect.suspend(() => {
        if (!endsApp(lifecycle.state()) || getKeepServiceRunning()) return Effect.void

        // A service the app is still holding back from replacing may be running a turn this app never adopted: quitting
        // leaves it, as it would if the service were kept running.
        const held = hold.state().held

        quitting.abort()

        return machine.dispose.pipe(
          Effect.andThen(
            held ? Effect.logInfo("leaving the older background service, which may be running a turn") : stop(),
          ),
          Effect.provide(context),
        )
      }),
      resume: Effect.void,
    })

    yield* Effect.addFinalizer(() => Effect.sync(remove))

    return Service.of({
      connection: machine.connection,
      reconnect: machine.reconnect,
      hold: Effect.sync(() => {
        const state = hold.state()

        return { held: state.held, active: state.held ? state.active : null }
      }),
      restartNow: Effect.sync(() => void hold.requestRestart()),
    })
  }),
)

// A compatible service the entry module already found is adopted at once; the machine still verifies it with
// `ensure("initial")` (which also completes a terminal handoff), off the renderer's path.
const probe = Effect.fn("BackgroundService.probe")(function* () {
  const service = yield* Effect.promise(takeSidecarProbe)

  if (!service) return undefined
  const setup = yield* prepare("initial")

  return (yield* adopt(setup, service, true)).credentials
})

const ensure = Effect.fn("BackgroundService.ensure")(function* (
  mode: BackgroundServiceMachine.ConnectMode,
  hold: HoldStore,
  quitting: AbortSignal,
) {
  const runFork = Effect.runForkWith(yield* Effect.context<FileSystem.FileSystem | Path.Path>())
  const setup = yield* prepare(mode)

  // Not on a reconnect: that one takes whichever service runs, which is what keeps a window alive when its service dies.
  if (mode === "initial") yield* awaitIdleIncumbent(setup, hold, quitting)

  const run = (version = setup.version) =>
    setup.client.Service.ensure({
      file: setup.file,
      version,
      // A fixed port makes a second contender fail to bind and back off; port 0 never collides, so two
      // services could boot against the same database.
      command: [
        ...setup.cli.command,
        "serve",
        "--service",
        ...(setup.isolated ? ["--hostname", "0.0.0.0", "--port", String(0x0c0c)] : []),
      ],
      onStart: (reason, previousVersion) =>
        runFork(Effect.logInfo("v2 CLI background service starting", { reason, previousVersion })),
    })

  const service = yield* Effect.tryPromise(() =>
    run().catch((error) => {
      if (!shouldRetryEnsure(setup.version, error instanceof Error ? error.message : String(error))) throw error

      return run(setup.cli.version + envFingerprint(process.env))
    }),
  )

  const ready = yield* adopt(setup, service, false)

  // Only packaged and isolated builds run a staged copy; any other binary sits in the source tree.
  // Keep both the bundled stage and the running server's stage so its executable stays on disk. This runs only
  // once `Service.ensure` settled which server runs, never for a probed one it may still replace.
  if (mode === "initial" && (app.isPackaged || setup.isolated) && setup.cli.binary && ready.runningVersion)
    runFork(
      cleanStages(setup.cli.binary, { keep: keptStages(setup.cli.version, ready.runningVersion) }).pipe(
        Effect.catch((error) => Effect.logError("failed to clean staged v2 CLIs", { error })),
      ),
    )

  return ready.credentials
})

/**
 * `Service.ensure` replaces a registered service whose version is not the one this app needs by stopping it, which ends
 * a turn that is running in it. So a service that is running one, or that cannot say, is left alone until it is idle
 * (the windows say so and offer "restart now"). Only a service that answers is waited for: a registration whose owner is
 * gone, and a version that matches, go straight to `Service.ensure`. The check and the stop are two steps, so a turn
 * that starts in between is still lost.
 */
const awaitIdleIncumbent = Effect.fn("BackgroundService.awaitIdleIncumbent")(function* (
  setup: Effect.Success<ReturnType<typeof prepare>>,
  hold: HoldStore,
  quitting: AbortSignal,
) {
  if (setup.version === undefined) return
  const runFork = Effect.runForkWith(yield* Effect.context<FileSystem.FileSystem | Path.Path>())
  const required = setup.version
  const file = setup.file ?? setup.client.fallback()

  const result = yield* Effect.promise(() =>
    waitForIdleIncumbent({
      inspect: () => inspectIncumbent({ file, required }),
      hold,
      pollMs: HOLD_POLL_MS,
      signal: quitting,
      onWaiting: (incumbent) =>
        runFork(
          Effect.logInfo("older background service may be running a turn, waiting before replacing it", {
            incumbent,
            required,
          }),
        ),
    }),
  )

  // The app is quitting: nothing may be replaced now, and the failure only reaches a machine that is already disposed.
  if (result.outcome === "aborted") return yield* Effect.fail(new Error("Background service is disposed"))

  if (result.outcome === "restarted")
    yield* Effect.logWarning("restarting the older background service at the user's request")
  else if (result.waited) yield* Effect.logInfo("the older background service is idle, replacing it")
})

const stop = Effect.fn("BackgroundService.stop")(function* () {
  const path = yield* Path.Path
  const reuse = !app.isPackaged && process.env.OPENCODE_DESKTOP_REUSE_SERVER === "1"

  // A reused development server belongs to whoever started it.
  if (reuse) return
  const client = yield* Effect.promise(() => import("@opencode/client/service"))
  yield* Effect.logInfo("stopping v2 background service on quit")
  yield* Effect.tryPromise(() => client.Service.stop({ file: serviceFile(path, false), pty: "clear" })).pipe(
    Effect.catch((error) => Effect.logError("failed to stop v2 background service on quit", { error })),
  )
})

const prepare = Effect.fn("BackgroundService.prepare")(function* (mode: BackgroundServiceMachine.ConnectMode) {
  yield* Effect.logInfo("starting v2 background service")
  const path = yield* Path.Path
  const desktopCli = yield* DesktopCli.Service
  const reuse = !app.isPackaged && process.env.OPENCODE_DESKTOP_REUSE_SERVER === "1"
  const isolated = !app.isPackaged && !reuse && process.env.OPENCODE_DESKTOP_ISOLATED_SERVER === "1"
  const cli = yield* desktopCli.resolve

  if (isolated) process.env.XDG_STATE_HOME = app.getPath("userData")
  // After the login-shell environment was merged: the server must not see the shell's XDG directories.
  applyMollyServiceEnv()

  // After the environment is applied: its privacy settings are part of the version the service must register.
  const version = reuse
    ? undefined
    : serviceVersion({ channel: CHANNEL, isolated, mode, version: cli.version, env: process.env })

  const client = yield* Effect.promise(() => import("@opencode/client/service"))

  const file = serviceFile(path, reuse)

  return { cli, client, file, isolated, version }
})

function serviceFile(path: Path.Path, reuse: boolean) {
  if (reuse) return process.env.OPENCODE_DESKTOP_REUSE_SERVICE_FILE || undefined

  return process.env.OPENCODE_DESKTOP_SERVER_CHANNEL === "local"
    ? path.join(
        process.env.XDG_STATE_HOME ?? path.join(app.getPath("home"), ".local", "state"),
        serverDirectoryName(process.env),
        "service-local.json",
      )
    : undefined
}

const adopt = Effect.fn("BackgroundService.adopt")(function* (
  setup: Effect.Success<ReturnType<typeof prepare>>,
  service: Endpoint,
  probed: boolean,
) {
  const fs = yield* FileSystem.FileSystem

  if (service.auth?.type !== "basic") throw new Error("V2 CLI background service did not provide authentication")
  const url = new URL(service.url)

  if (url.hostname === "0.0.0.0") url.hostname = "127.0.0.1"

  const runningVersion = yield* fs.readFileString(setup.file ?? setup.client.fallback()).pipe(
    Effect.map(
      (text) =>
        Option.getOrUndefined(Schema.decodeUnknownOption(Schema.fromJsonString(RegisteredService))(text))?.version,
    ),
    Effect.orElseSucceed(() => undefined),
  )

  yield* Effect.logInfo("v2 CLI background service ready", {
    version: setup.version,
    runningVersion,
    probed,
    ...endpoint(url.origin),
  })

  return {
    credentials: { url: url.origin, password: service.auth.password } satisfies SidecarCredentials.Data,
    runningVersion,
  }
})

function endpoint(url: string | undefined) {
  if (!url || !URL.canParse(url)) return {}
  const parsed = new URL(url)

  return { url, hostname: parsed.hostname, port: parsed.port }
}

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
import { keptStages, meetsRequirement, serviceRequirement, shouldRetryEnsure } from "./cli-version"
import { DesktopCli } from "./desktop-cli"
import { getKeepServiceRunning } from "./keep-running"
import { SidecarCredentials } from "./sidecar-credentials"
import { takeSidecarProbe } from "./sidecar-probe"
import { ensureService } from "./ensure-service"
import { createHold, type Hold, type HoldStore } from "./takeover-hold"

export * as BackgroundService from "./background-service"

const RegisteredService = Schema.Struct({ version: Schema.optional(Schema.String) })

export interface Interface {
  readonly connection: Effect.Effect<SidecarCredentials.Data>
  readonly reconnect: Effect.Effect<SidecarCredentials.Data>
  /** Whether the app is holding back from replacing an older service that may be running a turn. */
  readonly hold: Effect.Effect<ReturnType<typeof describeHold>>
  /** The user chose to stop the older service now. */
  readonly restartNow: Effect.Effect<void>
}

/** What a window is told about the hold; the details are null while nothing is held. */
function describeHold(state: Hold) {
  return state.held
    ? ({ held: true, active: state.active, reason: state.reason, differs: state.differs } as const)
    : ({ held: false, active: null, reason: null, differs: null } as const)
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
      getRendererWindows().forEach((win) => emitIpcEvent(win.webContents, new ServiceHold(describeHold(next)))),
    )

    // Fires when the app quits for good: a held replacement then gives up instead of going on to stop the old service.
    const quitting = new AbortController()

    const machine = yield* BackgroundServiceMachine.make({
      probe: probe().pipe(Effect.provide(context)),
      ensure: (mode, attempt) => ensure(mode, hold, quitting.signal, attempt).pipe(Effect.provide(context)),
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

        // A service the app is holding back from replacing, or has not yet found out about, may be running a turn this
        // app never adopted: quitting leaves it, as it would if the service were kept running.
        const held = hold.state().held || hold.examining()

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
      hold: Effect.sync(() => describeHold(hold.state())),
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
  attempt?: AbortSignal,
) {
  const runFork = Effect.runForkWith(yield* Effect.context<FileSystem.FileSystem | Path.Path>())
  // From the first moment: finding the CLI can take a while, and a quit in it must not stop a service nobody has looked at.
  const unexamined = hold.examine()
  const setup = yield* prepare(mode).pipe(Effect.onError(() => Effect.sync(unexamined)))
  const requirement = setup.requirement

  const run = (guard: { readonly beforeReplace: () => Promise<void> }, version: string | ((version: string) => boolean) | undefined) =>
    setup.client.Service.ensure({
      file: setup.file,
      version,
      beforeReplace: guard.beforeReplace,
      // A reconnect may meet a service that is busy and slow to answer: it is not stopped for that.
      recoverUnresponsive: mode !== "reconnect",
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

  const accepts = requirement ? (registered: string) => meetsRequirement(requirement, registered) : undefined

  // Every mode goes through the same waiting: a reconnect also stops a service that does not meet the requirement.
  const service = yield* Effect.tryPromise(() => {
    const ensured = ensureService({
      requirement,
      file: setup.file ?? setup.client.fallback(),
      hold,
      signal: attempt ? AbortSignal.any([quitting, attempt]) : quitting,
      pollMs: HOLD_POLL_MS,
      run: (guard) =>
        run(guard, accepts).catch((error) => {
          // A reused development server belongs to whoever started it: a failed start of it is not retried by replacing it.
          if (!requirement) throw error

          if (!shouldRetryEnsure(requirement.exact, error instanceof Error ? error.message : String(error))) throw error

          return run(guard, setup.cli.version + envFingerprint(process.env))
        }),
      onWaiting: (incumbent) =>
        runFork(
          Effect.logInfo("older background service may be running a turn, waiting before replacing it", {
            incumbent,
            required: requirement?.exact ?? requirement?.fingerprint,
          }),
        ),
      onRestartRequested: () =>
        runFork(Effect.logWarning("restarting the older background service at the user's request")),
      onIdle: () => runFork(Effect.logInfo("the older background service is idle, replacing it")),
    })

    // `ensureService` has taken over (it began its own look synchronously, when there is a requirement).
    unexamined()

    return ensured
  })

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
  const requirement = reuse
    ? undefined
    : serviceRequirement({ channel: CHANNEL, isolated, mode, version: cli.version, env: process.env })

  const client = yield* Effect.promise(() => import("@opencode/client/service"))

  const file = serviceFile(path, reuse)

  return { cli, client, file, isolated, requirement }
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
    version: setup.requirement?.exact,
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

#!/usr/bin/env bun
// Measures how long a packaged Molly takes from launch to its home screen, stage by stage, and prints the medians.
//
//   bun script/molly-startup-bench.ts --app "<path>/Molly Beta.app" [--label name] [--runs 5]
//        [--mode cold|warm|first|upgrade|heavy|both|a,b] [--from <older Molly Beta.app>] [--sessions 3000] [--projects 30]
//        [--out <dir>] [--port 19600] [--timeout 90] [--keep 1] [--logs 1]
//
// Every launch goes through script/molly-smoke-launch.sh (fake home, mock keychain; the app and its service are stopped
// when the launch ends), so it never touches the real account. It gives the app its own service port (a real Molly on
// this machine holds the default one) and MOLLY_STARTUP_TRACE=1.
//
// How the home screen is found:
//   default  over the Chrome DevTools protocol, polled every 50 ms. Only a debug-channel build (`Molly Beta.app` or a dev
//            build) opens the port; this script gives the launch OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT.
//   --logs   for a release build ("Molly.app"), which opens no port: the time of the `home` mark the renderer writes into
//            renderer.log. The build needs the trace (this branch on); an older release build cannot be measured.
//
// Modes (several with a comma; `both` is cold,warm):
//   cold     a new fake home for every run: no profile, no GPU or code caches, no CLI staged, no service. What the first
//            launch after an install pays, minus the onboarding (the settings file marks it done).
//   warm     one fake home, launched once and thrown away, then measured: the profile and caches are there, the service
//            of the discarded launch has been stopped by the launcher, so the app starts it again.
//   heavy    as warm, but the profile holds --sessions sessions (default 3000) in --projects projects (default 30).
//   first    as cold, but the onboarding is not skipped: the first launch of a new install, which opens a draft session.
//   upgrade  (needs --from <older Molly Beta.app>) a new fake home in which the older version's service is already running:
//            what a user meets on the first launch after an update when the old service outlived the last window. Run it on
//            a RELEASE build (`Molly.app`, with --logs 1): only a release replaces a service of another CLI version. A Beta
//            takes any CLI version whose privacy settings match, so on a Beta this measures adopting the older service.
//
// What it records per run, in ms after the launcher was spawned (t0):
//   main.*       the marks the main process writes into main.log (entry, ready, window, ... layers, shown)
//   service.*    "background service starting" and "ready" lines of main.log (time of the line)
//   mark.*       the renderer's start marks (`startupMark` in the app package: renderer.entry, renderer.rendered, splash,
//                plugin-servers.ready, plugin.<id> for each window plugin as it settles, home), when the build has them
//   renderer.origin, fcp, splash   the renderer's time origin, its first contentful paint, and the splash in the DOM
//   home         the home screen is in the DOM (the number that matters)
//
// Nothing here is sent anywhere. Results go to <out>/<label>/<mode>-<n>.json and <out>/<label>/summary.md.
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { Database } from "bun:sqlite"
import { createServer } from "node:net"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { launchOf, parseMainLog, parseRendererLog, summarize, type Run } from "../packages/desktop/perf/startup-log"

// The home screen's own content (not the shell frame around it), or the composer a first launch opens a draft in.
const HOME_SELECTOR = '.q-home, [data-component="composer-editor"][contenteditable="true"]'
// The startup splash and the overlay it fades out with: the window is not usable while either is there.
const SPLASH_SELECTOR =
  '[data-component="startup-splash"], [class*="startup-overlay"], [data-component*="startup-overlay"]'

type Info = Record<string, string | number | boolean>

// Every older service this script started, so a failure never leaves one running.
const startedOld = new Set<number>()

const args = parseArgs(process.argv.slice(2))
const app = args.app ? resolve(args.app) : ""
if (!app || !existsSync(app)) fail("--app <path to Molly Beta.app> is required and must exist")
const exeName = plist(app, "CFBundleExecutable") ?? "Molly"
const bundleId = plist(app, "CFBundleIdentifier") ?? "software.kitten.molly"
const version = plist(app, "CFBundleShortVersionString") ?? "?"
const label = args.label ?? `${version}-${bundleId.split(".").pop()}`
// The label names a folder that is deleted and recreated (`work`): no path separators, no `..`.
if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label)) fail(`--label must be letters, digits, . _ - and not start with . or -: ${label}`)
const runs = Number(args.runs ?? 5)
const modes = (args.mode === "both" || args.mode === undefined ? ["cold", "warm"] : args.mode.split(",")) as (
  | "cold"
  | "warm"
  | "upgrade"
)[]
const from = args.from ? resolve(args.from) : undefined
if (modes.includes("upgrade") && (!from || !existsSync(from)))
  fail("--mode upgrade needs --from <older Molly Beta.app>")
const timeoutMs = Number(args.timeout ?? 90) * 1000
const basePort = Number(args.port ?? 19600)
const out = resolve(args.out ?? join(homedir(), "dev", "molly-smoke", "startup"))
const launcher = join(dirname(new URL(import.meta.url).pathname), "molly-smoke-launch.sh")
// Not under /tmp: the sandbox treats temp directories as writable (see molly-smoke-launch.sh --help).
const work = join(out, label, "work")
const results = join(out, label)
mkdirSync(results, { recursive: true })

const all: Run[] = []
let port = basePort
for (const mode of modes) {
  const warmRoot = join(work, mode === "heavy" ? "heavy" : "warm")
  if (mode === "warm" || mode === "heavy") {
    rmSync(warmRoot, { recursive: true, force: true })
    log(`${mode}: priming launch (discarded)`)
    await once("warm", 0, warmRoot, port++, { discard: true })
    if (mode === "heavy")
      seedSessions(join(warmRoot, "home"), Number(args.sessions ?? 3000), Number(args.projects ?? 30))
  }
  for (let n = 1; n <= runs; n++) {
    const reuse = mode === "warm" || mode === "heavy"
    const root = reuse ? warmRoot : join(work, `${mode}-${n}`)
    if (!reuse) rmSync(root, { recursive: true, force: true })
    log(`${mode} ${n}/${runs}`)
    const run = await once(mode, n, root, port++, { discard: false })
    if (run) {
      all.push(run)
      writeFileSync(join(results, `${mode}-${n}.json`), JSON.stringify(run, null, 2))
      log(`  home at ${run.stages.home ?? "never"} ms`)
    }
  }
  if (!args.keep) rmSync(work, { recursive: true, force: true })
}
if (!args.keep) rmSync(work, { recursive: true, force: true })

const summary = summarize(label, all, modes)
writeFileSync(join(results, "summary.md"), summary)
console.log(summary)
if (!all.length || all.some((run) => run.stages.home === undefined)) process.exitCode = 1

async function once(
  mode: "cold" | "warm" | "first" | "upgrade" | "heavy",
  n: number,
  root: string,
  debugPort: number,
  opts: { discard: boolean },
): Promise<Run | undefined> {
  mkdirSync(join(root, "home"), { recursive: true })
  if (mode !== "first") skipOnboarding(join(root, "home"))
  await seedServicePort(join(root, "home"))
  const old = mode === "upgrade" ? await startOldService(join(root, "home")) : undefined
  const t0 = Date.now()
  const child = spawn(launcher, [root, "--app", app], {
    env: { ...process.env, OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT: String(debugPort), MOLLY_STARTUP_TRACE: "1" },
    stdio: ["ignore", "ignore", "ignore"],
    detached: false,
  })
  const exited = new Promise<number | null>((done) => child.on("exit", (code) => done(code)))
  let watch: Awaited<ReturnType<typeof watchRenderer>> | undefined
  try {
    watch = args.logs
      ? await watchLogs(join(root, "home"), t0, timeoutMs, exited)
      : await watchRenderer(debugPort, t0, timeoutMs, exited)
  } finally {
    // The launcher stops the app and its service on SIGTERM; wait for it so the next run starts clean.
    child.kill("SIGTERM")
    await Promise.race([exited, sleep(15_000)])
    if (child.exitCode === null) child.kill("SIGKILL")
    leftovers(root)
    if (old) stopPid(old)
  }
  if (opts.discard) return undefined
  const stages: Record<string, number> = { ...watch.stages }
  readLogs(join(root, "home"), t0, stages)
  return { mode, n, stages }
}

async function watchRenderer(port: number, t0: number, timeout: number, exited: Promise<number | null>) {
  const stages: Record<string, number> = {}
  const info: Info = {}
  const deadline = t0 + timeout
  let socket: WebSocket | undefined
  let nextId = 1
  const pending = new Map<number, (value: unknown) => void>()

  const evaluate = (expression: string) =>
    new Promise<any>((done) => {
      if (!socket || socket.readyState !== 1) return done(undefined)
      const id = nextId++
      pending.set(id, done)
      socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true } }))
      setTimeout(() => {
        if (pending.delete(id)) done(undefined)
      }, 2000)
    })

  const probe = `(() => { try { return JSON.stringify({
      splash: !!document.querySelector(${JSON.stringify(SPLASH_SELECTOR)}),
      home: !!document.querySelector(${JSON.stringify(HOME_SELECTOR)}),
      marks: performance.getEntriesByType("mark").filter(m => m.name.startsWith("molly.")).map(m => [m.name, performance.timeOrigin + m.startTime]),
      fcp: (performance.getEntriesByName("first-contentful-paint")[0] || {}).startTime,
      origin: performance.timeOrigin,
    }) } catch (e) { return "{}" } })()`

  let exitedEarly = false
  void exited.then(() => (exitedEarly = true))
  let sawTarget = false
  while (Date.now() < deadline && !exitedEarly) {
    if (!socket || socket.readyState > 1) {
      const target = await pageTarget(port)
      if (target) {
        sawTarget = true
        socket = await connect(target, pending)
      }
    }
    const raw = await evaluate(probe)
    const state = raw?.result?.result?.value ? JSON.parse(raw.result.result.value) : undefined
    if (state) {
      const now = Date.now()
      if (state.splash && stages.splash === undefined) stages.splash = now - t0
      if (state.home && stages["home.mounted"] === undefined) stages["home.mounted"] = now - t0
      if (!state.splash && stages.splash !== undefined && stages["splash.gone"] === undefined)
        stages["splash.gone"] = now - t0
      if (state.fcp && stages.fcp === undefined) stages.fcp = Math.round(state.origin + state.fcp - t0)
      if (state.origin && stages["renderer.origin"] === undefined)
        stages["renderer.origin"] = Math.round(state.origin - t0)
      for (const [name, at] of state.marks as [string, number][])
        stages[`mark.${name.slice(6)}`] ??= Math.round(at - t0)
      // Ready: the home content is there and nothing covers it.
      if (state.home && !state.splash && stages.splash !== undefined) {
        stages.home = now - t0
        break
      }
    }
    await sleep(50)
  }
  if (stages.home === undefined) {
    info.failed = exitedEarly ? "app exited" : sawTarget ? "home screen never appeared" : "no debug port"
    if (!sawTarget) {
      process.stderr.write(
        `no DevTools target on port ${port}: is ${app} a debug-channel build (Molly Beta.app)? A release build does not open it.\n`,
      )
    }
  }
  try {
    socket?.close()
  } catch {}
  return { stages, info }
}

// For a release build, which opens no debugging port: wait for the renderer to write its `home` mark into renderer.log
// (the build must have the trace, and the launch has MOLLY_STARTUP_TRACE=1). `home` is then that mark: the home content is
// mounted, which does not say whether the splash has left yet.
async function watchLogs(home: string, t0: number, timeout: number, exited: Promise<number | null>) {
  const stages: Record<string, number> = {}
  const info: Info = {}
  let exitedEarly = false
  void exited.then(() => (exitedEarly = true))
  while (Date.now() < t0 + timeout && !exitedEarly) {
    const seen: Record<string, number> = {}
    readLogs(home, t0, seen)
    if (seen["mark.home"] !== undefined) {
      stages.home = seen["mark.home"]
      stages["home.mounted"] = seen["mark.home"]
      break
    }
    await sleep(100)
  }
  if (stages.home === undefined) info.failed = exitedEarly ? "app exited" : "no home mark in renderer.log"
  return { stages, info }
}

async function pageTarget(port: number): Promise<string | undefined> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) })
    const list = (await res.json()) as { type: string; url: string; webSocketDebuggerUrl?: string }[]
    const page = list.find((t) => t.type === "page" && t.url.startsWith("oc://")) ?? list.find((t) => t.type === "page")
    return page?.webSocketDebuggerUrl
  } catch {
    return undefined
  }
}

function connect(url: string, pending: Map<number, (value: unknown) => void>) {
  return new Promise<WebSocket>((done) => {
    const ws = new WebSocket(url)
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data))
      pending.get(message.id)?.(message)
      pending.delete(message.id)
    }
    ws.onopen = () => done(ws)
    ws.onerror = () => done(ws)
  })
}

// The logs of the newest launch in the home: main.log (marks and service lines) and renderer.log (`[startup]` lines when
// the build has the trace). A log of an earlier launch in the same home (the warm priming one) is skipped by its entry mark.
function readLogs(home: string, t0: number, stages: Record<string, number>) {
  const data = join(home, "Library", "Application Support")
  if (!existsSync(data)) return
  const id = readdirSync(data).find((name) => name.startsWith("software.kitten.molly"))
  if (!id) return
  const logs = join(data, id, "logs")
  if (!existsSync(logs)) return
  for (const dir of readdirSync(logs).sort().reverse()) {
    const main = join(logs, dir, "main.log")
    if (!existsSync(main)) continue
    const text = launchOf(readFileSync(main, "utf8"), t0)
    if (text === undefined) continue
    Object.assign(stages, parseMainLog(text, t0))
    const renderer = join(logs, dir, "renderer.log")
    if (existsSync(renderer)) Object.assign(stages, parseRendererLog(readFileSync(renderer, "utf8"), t0))
    return
  }
}

function skipOnboarding(home: string) {
  for (const channel of ["software.kitten.molly", "software.kitten.molly.beta", "software.kitten.molly.dev"]) {
    const dir = join(home, "Library", "Application Support", channel)
    if (channel !== bundleId) continue
    mkdirSync(dir, { recursive: true })
    const file = join(dir, "opencode.settings")
    if (!existsSync(file)) writeFileSync(file, JSON.stringify({ firstLaunchOnboardingComplete: true }))
  }
}

// The managed service takes a fixed port (47474) unless the home's config says another one, and a real Molly on this
// machine holds 47474. The app only creates ~/.config/molly/service.json when it is missing, so a fake home that
// already has one keeps its own port.
async function seedServicePort(home: string) {
  const file = join(home, ".config", "molly", "service.json")
  if (existsSync(file)) return
  const port = await new Promise<number>((done, reject) => {
    const probe = createServer()
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address()
      probe.close(() => done(typeof address === "object" && address ? address.port : 0))
    })
  })
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ port }) + "\n", { mode: 0o600 })
}

// A returning user's profile is bigger than an empty one: `count` sessions in `projects` projects, written straight into
// the home's database after the priming launch has created it and stopped (the file is closed then). Sessions only, with
// titles and times: it measures what the home screen and the server do per session, not what a long transcript costs.
function seedSessions(home: string, count: number, projects: number) {
  const db = new Database(join(home, ".local", "share", "molly", "opencode.db"))
  const now = Date.now()
  const hex = (n: number) =>
    [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("")
  try {
    insertSessions(db, home, count, projects, now, hex)
  } catch (error) {
    fail(
      `could not seed the database (the project and session_v2 tables may have changed; update seedSessions): ${error}`,
    )
  } finally {
    db.close()
  }
  log(`  seeded ${count} sessions in ${projects} projects`)
}

function insertSessions(
  db: Database,
  home: string,
  count: number,
  projects: number,
  now: number,
  hex: (n: number) => string,
) {
  db.exec("BEGIN")
  const project = db.prepare(
    "INSERT INTO project (id, worktree, vcs, name, time_created, time_updated, time_active, sandboxes) VALUES (?, ?, NULL, ?, ?, ?, ?, '[]')",
  )
  const session = db.prepare(
    "INSERT INTO session_v2 (id, project_id, slug, directory, title, version, time_created, time_updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
  const ids: { id: string; dir: string }[] = []
  for (let i = 0; i < projects; i++) {
    const dir = join(home, "proj", `p${i}`)
    mkdirSync(dir, { recursive: true })
    const id = hex(20)
    ids.push({ id, dir })
    project.run(id, dir, `project ${i}`, now - i * 1000, now - i * 1000, now - i * 1000)
  }
  for (let i = 0; i < count; i++) {
    const p = ids[i % projects]!
    const at = now - i * 60_000
    session.run(
      `ses_${hex(13)}`,
      p.id,
      `session-${i}`,
      p.dir,
      `Session ${i}: fix the thing in module ${i % 97}`,
      "0.3.0",
      at,
      at,
    )
  }
  db.exec("COMMIT")
}

// An older Molly's service already running in the home, as it is for a user who updates: it outlived the last window.
// The older app's bundled CLI is started with the environment the app gives its service (mollyServiceEnv).
async function startOldService(home: string) {
  const cli = join(from!, "Contents", "Resources", "opencode-cli")
  if (!existsSync(cli)) fail(`no opencode-cli in ${from}`)
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined && !key.startsWith("XDG_")) env[key] = value
  Object.assign(env, {
    HOME: home,
    CFFIXED_USER_HOME: home,
    OPENCODE_DIR_NAME: "molly",
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_FREE_MODELS: "1",
    OPENCODE_BRAND: "molly",
  })
  const child = spawn(cli, ["serve", "--service"], { env, stdio: "ignore", detached: true })
  child.unref()
  // From the spawn on: a failure while it starts must stop it too.
  if (child.pid !== undefined) startedOld.add(child.pid)
  const registration = join(home, ".local", "state", "molly", "service.json")
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline && !existsSync(registration)) await sleep(100)
  if (!existsSync(registration)) fail("the older service did not register in 30 s")
  await sleep(1500)
  // The registration names the process that serves; the spawned pid may be a launcher in front of it.
  const registered = JSON.parse(readFileSync(registration, "utf8")) as { pid?: number }
  const pid = registered.pid ?? child.pid!
  startedOld.add(pid)
  return pid
}

function stopPid(pid: number) {
  // Stopped (or gone) means it is no longer ours to stop: a later `fail` must not signal a pid the system reused.
  startedOld.delete(pid)
  try {
    process.kill(pid, 0)
  } catch {
    return
  }
  try {
    process.kill(pid, "SIGTERM")
  } catch {}
  const end = Date.now() + 3000
  while (Date.now() < end) {
    try {
      process.kill(pid, 0)
    } catch {
      return
    }
    spawnSync("sleep", ["0.1"])
  }
  try {
    process.kill(pid, "SIGKILL")
  } catch {}
}

// Whatever a stopped launch left inside its root (the launcher does this too; this is the check).
function leftovers(root: string) {
  const found = spawnSync("pgrep", ["-f", "--", `${root}/home`], { encoding: "utf8" }).stdout.trim()
  if (!found) return
  for (const pid of found.split("\n")) {
    try {
      process.kill(Number(pid), "SIGKILL")
    } catch {}
  }
  log(`  stopped leftovers: ${found.split("\n").join(" ")}`)
}

function plist(bundle: string, key: string) {
  const res = spawnSync("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, join(bundle, "Contents", "Info.plist")], {
    encoding: "utf8",
  })
  return res.status === 0 ? res.stdout.trim() : undefined
}

function parseArgs(argv: string[]) {
  const parsed: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (!arg.startsWith("--")) fail(`unexpected argument: ${arg}`)
    const value = argv[++i]
    if (value === undefined) fail(`${arg} needs a value`)
    parsed[arg.slice(2)] = value
  }
  return parsed
}

function log(message: string) {
  process.stderr.write(`${message}\n`)
}

function fail(message: string): never {
  // An older service this script started must not outlive it.
  for (const pid of [...startedOld]) stopPid(pid)
  process.stderr.write(`molly-startup-bench: ${message}\n`)
  process.exit(2)
}

function sleep(ms: number) {
  return new Promise((done) => setTimeout(done, ms))
}

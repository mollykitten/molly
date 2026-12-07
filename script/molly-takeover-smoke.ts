#!/usr/bin/env bun
// Launches a packaged release Molly over a stand-in older service and shows what the app does with it.
//
//   bun script/molly-takeover-smoke.ts --app "<path>/Molly.app" --mode busy [--busy 12] [--same-cli] [--bundle-id software.kitten.molly.beta] [--label name] [--out dir]
//
// The stand-in is a small process registered in a fake home as a service of another version. It answers /api/info and
// /api/session/active (one running session for `--busy` seconds in `busy` mode, none in `idle` mode), logs every request
// it gets and logs SIGTERM when it is stopped. Everything goes through script/molly-smoke-launch.sh (fake home, mock
// keychain, app and its service stopped at the end), so a real Molly on the machine is never touched. The release
// channel replaces a service of another version; a Beta build replaces one whose privacy settings differ (it takes any CLI
// version). `--same-cli` registers the stand-in with the app's own CLI version and no environment fingerprint: the same
// CLI started without the privacy settings, which must be held and replaced just like an older version.
//
// Expected: `idle` replaces the stand-in at once (SIGTERM about 0.5 s after launch). `busy` must not: the stand-in is
// asked for /api/session/active every 2 s and gets its SIGTERM only after it went idle.
import { spawn, spawnSync } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import { parseArgs } from "node:util"

// The stand-in's pid, from what it registered; `fail` stops it, so it is declared before anything can fail.
let olderPid: number | undefined

const { values } = parseArgs({
  options: {
    app: { type: "string" },
    mode: { type: "string", default: "busy" },
    busy: { type: "string", default: "12" },
    "same-cli": { type: "boolean", default: false },
    "bundle-id": { type: "string", default: "software.kitten.molly" },
    label: { type: "string", default: "takeover" },
    out: { type: "string", default: join(homedir(), "dev", "molly-smoke", "startup", "takeover") },
  },
})

if (!values.app || !existsSync(values.app)) fail("--app <path to Molly.app> is required")
if (values.mode !== "busy" && values.mode !== "idle") fail("--mode is busy or idle")
// The label names a folder that is deleted and recreated: no path separators, no `..`.
if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(values.label!)) fail("--label may only contain letters, digits, . _ - and must not start with . or -")

const app = values.app!
// `--out` is where the label's folder is deleted and recreated: it must be a folder of results, not a place that matters.
if (!isAbsolute(values.out!) || values.out === "/" || values.out === homedir())
  fail("--out must be an absolute path to a results folder, not / or your home")
const busySeconds = values.mode === "busy" ? Number(values.busy) : 0
const launcher = join(import.meta.dir, "molly-smoke-launch.sh")
const root = join(values.out!, values.label!)
const home = join(root, "home")
const events = join(root, "stand-in.log")
const registration = join(home, ".local", "state", "molly", "service.json")
const bundleId = values["bundle-id"]!

rmSync(root, { recursive: true, force: true })
mkdirSync(home, { recursive: true })

// The app's own service gets a port of its own, so it never meets a Molly that runs on this machine.
const port = await new Promise<number>((done) => {
  const probe = createServer()
  probe.listen(0, "127.0.0.1", () => {
    const address = probe.address()
    probe.close(() => done(typeof address === "object" && address ? address.port : 0))
  })
})
mkdirSync(join(home, ".config", "molly"), { recursive: true })
writeFileSync(join(home, ".config", "molly", "service.json"), JSON.stringify({ port }) + "\n")
mkdirSync(join(home, "Library", "Application Support", bundleId), { recursive: true })
writeFileSync(
  join(home, "Library", "Application Support", bundleId, "opencode.settings"),
  JSON.stringify({ firstLaunchOnboardingComplete: true }),
)

// The version the stand-in registers: another version, or the app's own CLI without the environment fingerprint.
const bundledCli = join(app, "Contents", "Resources", "opencode-cli.version")
if (values["same-cli"] && !existsSync(bundledCli)) fail("--same-cli needs the app's opencode-cli.version")
const standInVersion = values["same-cli"] ? readFileSync(bundledCli, "utf8").trim() : "0.0.1+older"

const standIn = join(root, "stand-in.ts")
writeFileSync(
  standIn,
  `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
const log = (line: string) => appendFileSync(${JSON.stringify(events)}, new Date().toISOString() + " " + line + "\\n")
const busyUntil = Date.now() + ${busySeconds * 1000}
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const path = new URL(request.url).pathname
    log("GET " + path)
    if (path === "/api/info") return Response.json({ version: ${JSON.stringify(standInVersion.split("+")[0])}, pid: process.pid })
    if (path === "/api/session/active")
      return Response.json({ data: Date.now() < busyUntil ? { ses_stand_in: { type: "running" } } : {} })
    return new Response("not found", { status: 404 })
  },
})
mkdirSync(dirname(${JSON.stringify(registration)}), { recursive: true })
writeFileSync(
  ${JSON.stringify(registration)},
  JSON.stringify({ id: "stand-in", version: ${JSON.stringify(standInVersion)}, url: "http://127.0.0.1:" + server.port, pid: process.pid, password: "stand-in" }),
)
log("registered, busy for ${busySeconds}s")
process.on("SIGTERM", () => {
  log("SIGTERM received")
  process.exit(0)
})
setInterval(() => {}, 1000)
`,
)
const older = spawn("bun", [standIn], { stdio: "ignore", detached: true })
older.unref()
// Until it registers, the spawned process is the best pid there is; `fail` must be able to stop it.
olderPid = older.pid
for (let i = 0; i < 100 && !existsSync(registration); i++) await Bun.sleep(100)
if (!existsSync(registration)) fail("the stand-in did not register")
// Its pid comes from what it registered, read now: later the registration is the app's own service's.
olderPid = (JSON.parse(readFileSync(registration, "utf8")) as { id?: string; pid?: number }).pid

const launch = spawn(launcher, [root, "--app", app], {
  stdio: "ignore",
  env: { ...process.env, MOLLY_STARTUP_TRACE: "1" },
})
const exited = new Promise((done) => launch.on("exit", done))
const started = Date.now()
const logs = join(home, "Library", "Application Support", bundleId, "logs")
let ready = false

while (Date.now() - started < 90_000 && !ready) {
  ready = spawnSync("grep", ["-rl", "v2 CLI background service ready", logs], { encoding: "utf8" }).stdout.trim() !== ""
  if (!ready) await Bun.sleep(500)
}

const readyAfter = Date.now() - started
await Bun.sleep(1000)
launch.kill("SIGTERM")
await Promise.race([exited, Bun.sleep(15_000)])
stopStandIn()

console.log(
  `${values.label}: mode ${values.mode}${values["same-cli"] ? " (same CLI, no fingerprint)" : ""}, the app's own service ready: ${ready} (${readyAfter} ms after launch)\n`,
)
console.log(existsSync(events) ? readFileSync(events, "utf8") : "(the stand-in logged nothing)")
const mainLog = spawnSync("find", [logs, "-name", "main.log"], { encoding: "utf8" }).stdout.split("\n")[0]
if (mainLog)
  console.log(
    spawnSync(
      "grep",
      ["-nE", "older background|replacing|restarting|background service (starting|ready)|reason", mainLog],
      {
        encoding: "utf8",
      },
    ).stdout,
  )
if (!ready) process.exitCode = 1

/** The stand-in is ours: it never outlives the script, whatever went wrong. */
function stopStandIn() {
  if (olderPid === undefined) return
  const pid = olderPid

  olderPid = undefined

  // It may have exited already and its pid been given to something else: only a process that still runs this script is ours.
  const command = spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout
  if (!command.includes(standIn)) return

  try {
    process.kill(pid, "SIGKILL")
  } catch {}
}

function fail(message: string): never {
  stopStandIn()
  console.error(`molly-takeover-smoke: ${message}`)
  process.exit(2)
}

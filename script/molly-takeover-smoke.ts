#!/usr/bin/env bun
// Launches a packaged release Molly over a stand-in older service and shows what the app does with it.
//
//   bun script/molly-takeover-smoke.ts --app "<path>/Molly.app" --mode busy [--busy 12] [--label name] [--out dir]
//
// The stand-in is a small process registered in a fake home as a service of another version. It answers /api/info and
// /api/session/active (one running session for `--busy` seconds in `busy` mode, none in `idle` mode), logs every request
// it gets and logs SIGTERM when it is stopped. Everything goes through script/molly-smoke-launch.sh (fake home, mock
// keychain, app and its service stopped at the end), so a real Molly on the machine is never touched. The release
// channel is the one that replaces a service of another version; a Beta build attaches to whatever runs.
//
// Expected: `idle` replaces the stand-in at once (SIGTERM about 0.5 s after launch). `busy` must not: the stand-in is
// asked for /api/session/active every 2 s and gets its SIGTERM only after it went idle.
import { spawn, spawnSync } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { homedir } from "node:os"
import { join } from "node:path"
import { parseArgs } from "node:util"

const { values } = parseArgs({
  options: {
    app: { type: "string" },
    mode: { type: "string", default: "busy" },
    busy: { type: "string", default: "12" },
    label: { type: "string", default: "takeover" },
    out: { type: "string", default: join(homedir(), "dev", "molly-smoke", "startup", "takeover") },
  },
})

if (!values.app || !existsSync(values.app)) fail("--app <path to Molly.app> is required")
if (values.mode !== "busy" && values.mode !== "idle") fail("--mode is busy or idle")

const app = values.app!
const busySeconds = values.mode === "busy" ? Number(values.busy) : 0
const launcher = join(import.meta.dir, "molly-smoke-launch.sh")
const root = join(values.out!, values.label!)
const home = join(root, "home")
const events = join(root, "stand-in.log")
const registration = join(home, ".local", "state", "molly", "service.json")
const bundleId = "ai.molly.desktop"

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
    if (path === "/api/info") return Response.json({ version: "0.0.1", pid: process.pid })
    if (path === "/api/session/active")
      return Response.json({ data: Date.now() < busyUntil ? { ses_stand_in: { type: "running" } } : {} })
    return new Response("not found", { status: 404 })
  },
})
mkdirSync(dirname(${JSON.stringify(registration)}), { recursive: true })
writeFileSync(
  ${JSON.stringify(registration)},
  JSON.stringify({ id: "stand-in", version: "0.0.1+older", url: "http://127.0.0.1:" + server.port, pid: process.pid, password: "stand-in" }),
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
for (let i = 0; i < 100 && !existsSync(registration); i++) await Bun.sleep(100)
if (!existsSync(registration)) fail("the stand-in did not register")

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
try {
  process.kill(older.pid!, "SIGKILL")
} catch {}

console.log(
  `${values.label}: mode ${values.mode}, the app's own service ready: ${ready} (${readyAfter} ms after launch)\n`,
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

function fail(message: string): never {
  console.error(`molly-takeover-smoke: ${message}`)
  process.exit(2)
}

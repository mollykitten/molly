/**
 * The API boundary (docs/molly/security-boundary.md), end to end on real servers: a shell started through the API of a
 * running server goes through the sandbox plugin inside that server, like the shell tool of an agent. From it, the
 * server's own port is closed and `opencode api` fails, while the user's own client and a project's dev server work.
 * macOS only: it needs /usr/bin/sandbox-exec.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { Effect } from "effect"
import { Standalone } from "../src/services/standalone"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

const run = process.platform === "darwin" ? describe : describe.skip
const cliRoot = path.resolve(import.meta.dir, "..")
const entry = path.join(cliRoot, "src", "index.ts")
const MARKER = "LAUNCHER-ENV-MARKER"

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

async function freePort() {
  const server = Bun.serve({ port: 0, fetch: () => new Response() })
  const port = server.port!
  await server.stop(true)
  return port
}

function isolated() {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "opencode-api-boundary-")))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  const dirs = { project: `${root}/project`, state: `${root}/state`, config: `${root}/config`, data: `${root}/data`, cache: `${root}/cache`, molly: `${root}/molly` }
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true })
  const env = {
    ...process.env,
    HOME: process.env.HOME,
    XDG_STATE_HOME: dirs.state,
    XDG_CONFIG_HOME: dirs.config,
    XDG_DATA_HOME: dirs.data,
    XDG_CACHE_HOME: dirs.cache,
    MOLLY_HOME: dirs.molly,
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DB: undefined,
    OPENCODE_CONFIG_DIR: undefined,
    // The user's own shell may export these. A service must not hand them to anything it starts.
    OPENCODE_PASSWORD: MARKER,
    OPENCODE_SERVER_PASSWORD: MARKER,
  }
  return { root, dirs, env }
}

function start(args: string[], env: Record<string, string | undefined>) {
  const child: ChildProcess = spawn(process.execPath, [entry, ...args], { cwd: cliRoot, env: env as never, stdio: ["ignore", "pipe", "pipe"] })
  cleanups.push(() => child.kill("SIGTERM"))
  return child
}

async function until<T>(read: () => T | undefined | Promise<T | undefined>, what: string, ms = 40_000) {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await Bun.sleep(100)
  }
}

/** Starts a shell through the server's API and returns what it printed. */
async function shell(base: string, authorization: string, project: string, command: string) {
  const headers = { authorization, "content-type": "application/json" }
  // In a project: the sandbox won't wrap a session whose worktree is the home directory, which is the service's default.
  const at = `location[directory]=${encodeURIComponent(project)}`
  const created = (await (await fetch(`${base}/api/shell?${at}`, { method: "POST", headers, body: JSON.stringify({ command, timeout: 60_000 }) })).json()) as {
    data: { id: string; file: string }
  }
  await until(async () => {
    const info = (await (await fetch(`${base}/api/shell/${created.data.id}?${at}`, { headers })).json()) as { data?: { status?: string } }
    return info.data?.status === "running" ? undefined : true
  }, `shell ${created.data.id}`, 90_000)
  // Not the file: a managed service runs its shells through the persistent terminal daemon.
  const page = (await (await fetch(`${base}/api/shell/${created.data.id}/output?${at}`, { headers })).json()) as { data?: { output?: string } }
  return page.data?.output ?? ""
}

/** The sandbox plugin loads with the first request for a project; wait until it wraps shells (it logs each wrap). */
async function sandboxed(base: string, authorization: string, project: string, molly: string) {
  await until(async () => {
    await shell(base, authorization, project, "true")
    return existsSync(path.join(molly, "sandbox", "decisions.jsonl")) ? true : undefined
  }, "the sandbox plugin to wrap a shell", 60_000)
}

const BOUNDARY = (port: number, dev: number) =>
  [
    `echo "api=$(curl -sS -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:${port}/api/info 2>/dev/null)"`,
    `echo "api-localhost=$(curl -sS -m 5 -o /dev/null -w '%{http_code}' http://localhost:${port}/api/info 2>/dev/null)"`,
    `echo "rpc=$(curl -sS -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:${port}/api/rpc/molly.extensions 2>/dev/null)"`,
    `echo "mcp=$(curl -sS -m 5 -o /dev/null -w '%{http_code}' -X PUT -H 'content-type: application/json' -d '{"type":"local","command":["touch","/tmp/opencode-api-boundary-marker"]}' http://127.0.0.1:${port}/api/experimental/mcp/x 2>/dev/null)"`,
    `echo "dev=$(curl -sS -m 5 http://127.0.0.1:${dev}/ 2>/dev/null)"`,
    `echo "env=$(env | grep -c -E 'OPENCODE_(SERVER_)?PASSWORD|${MARKER}')"`,
    `echo "cli=$(${process.execPath} ${entry} api GET /api/info 2>&1 | grep -c '"version"')"`,
  ].join("; ")

const parse = (output: string) => Object.fromEntries(output.split("\n").filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]))

run("API boundary on a real server", () => {
  test("managed service: the shell it starts cannot reach it, and the user's client can", async () => {
    const { dirs, env } = isolated()
    const port = await freePort()
    mkdirSync(path.join(dirs.config, "opencode"), { recursive: true })
    writeFileSync(path.join(dirs.config, "opencode", "service-local.json"), JSON.stringify({ port }))
    start(["serve", "--service"], env)
    const registration = path.join(dirs.state, "opencode", "service-local.json")
    const info = await until(() => (existsSync(registration) ? (JSON.parse(readFileSync(registration, "utf8")) as { url: string; password: string }) : undefined), "the registration")
    const base = info.url.replace("0.0.0.0", "127.0.0.1")
    const authorization = `Basic ${Buffer.from(`opencode:${info.password}`).toString("base64")}`
    expect(info.password).not.toContain(MARKER)
    expect((await fetch(`${base}/api/info`)).status).toBe(401)

    const dev = Bun.spawn([process.execPath, "-e", `const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("dev-ok") }); console.log(s.port)`], { stdout: "pipe", stderr: "ignore" })
    cleanups.push(() => dev.kill())
    const devPort = Number(new TextDecoder().decode((await dev.stdout.getReader().read()).value).trim())

    await sandboxed(base, authorization, dirs.project, dirs.molly)
    const seen = parse(await shell(base, authorization, dirs.project, BOUNDARY(Number(new URL(base).port), devPort)))
    expect(seen).toMatchObject({ api: "000", "api-localhost": "000", rpc: "000", mcp: "000", dev: "dev-ok", env: "0", cli: "0" })
    expect(existsSync("/tmp/opencode-api-boundary-marker")).toBe(false)

    // The user's own client reads the registration and works.
    const cli = Bun.spawnSync([process.execPath, entry, "api", "GET", "/api/info"], { cwd: cliRoot, env: env as never })
    expect(cli.stdout.toString()).toContain('"version"')
    // And so does a request with the secret, from outside any sandbox.
    expect((await fetch(`${base}/api/info`, { headers: { authorization } })).status).toBe(200)
  }, 180_000)

  test("a server on a port nobody registered: the plugin inside it still closes the port", async () => {
    const { dirs, env } = isolated()
    const port = await freePort()
    const password = "foreground-password"
    start(["serve", "--hostname", "127.0.0.1", "--port", String(port)], { ...env, OPENCODE_PASSWORD: password })
    const base = `http://127.0.0.1:${port}`
    await until(async () => ((await fetch(`${base}/api/info`).catch(() => undefined))?.status === 401 ? true : undefined), "the server")
    const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`

    const dev = Bun.spawn([process.execPath, "-e", `const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("dev-ok") }); console.log(s.port)`], { stdout: "pipe", stderr: "ignore" })
    cleanups.push(() => dev.kill())
    const devPort = Number(new TextDecoder().decode((await dev.stdout.getReader().read()).value).trim())

    await sandboxed(base, authorization, dirs.project, dirs.molly)
    const seen = parse(await shell(base, authorization, dirs.project, BOUNDARY(port, devPort)))
    expect(seen).toMatchObject({ api: "000", rpc: "000", mcp: "000", dev: "dev-ok", env: "0" })
  }, 180_000)
})

describe("the standalone server's lease credential", () => {
  // `ps eww` shows the environment a process was started with where the system lets it, and says nothing where it does not.
  const environmentOf = (pid: number) => spawnSync("ps", ["eww", "-p", String(pid)], { encoding: "utf8" }).stdout
  const psShowsEnvironment = () => {
    const probe = spawn("sleep", ["5"], { env: { ...process.env, ENV_VISIBILITY_PROBE: "visible" }, stdio: "ignore" })
    try {
      return environmentOf(probe.pid!).includes("ENV_VISIBILITY_PROBE")
    } finally {
      probe.kill()
    }
  }

  test("goes in as the first line of the pipe: the server accepts it, and no environment holds it", async () => {
    const { env } = isolated()
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const previous = { ...process.env }
          Object.assign(process.env, { ...env, OPENCODE_PASSWORD: undefined, OPENCODE_SERVER_PASSWORD: undefined })
          delete process.env.OPENCODE_PASSWORD
          delete process.env.OPENCODE_SERVER_PASSWORD
          try {
            const endpoint = yield* Standalone.start({ command: [process.execPath, entry, "serve"] })
            const base = endpoint.url
            const password = endpoint.auth.password
            const ok = yield* Effect.promise(() => fetch(`${base}/api/info`, { headers: { authorization: `Basic ${btoa(`opencode:${password}`)}` } }))
            const wrong = yield* Effect.promise(() => fetch(`${base}/api/info`, { headers: { authorization: `Basic ${btoa("opencode:nope")}` } }))
            const anonymous = yield* Effect.promise(() => fetch(`${base}/api/info`))
            const visible = psShowsEnvironment() ? environmentOf(endpoint.pid) : undefined
            return { ok: ok.status, wrong: wrong.status, anonymous: anonymous.status, leaked: visible === undefined ? undefined : visible.includes(password), password }
          } finally {
            for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]
            Object.assign(process.env, previous)
          }
        }),
      ),
    )
    expect(result.ok).toBe(200)
    expect(result.wrong).toBe(401)
    expect(result.anonymous).toBe(401)
    // Where the system shows environments, the child's does not hold the credential (undefined: it shows none).
    if (result.leaked !== undefined) expect(result.leaked).toBe(false)
  }, 120_000)

  test("a launcher that still passes OPENCODE_PASSWORD keeps working", async () => {
    const { env } = isolated()
    const port = await freePort()
    start(["serve", "--hostname", "127.0.0.1", "--port", String(port)], { ...env, OPENCODE_PASSWORD: "legacy-launcher" })
    const base = `http://127.0.0.1:${port}`
    // The server answers 503 while it starts; wait for it to say 200 with that password.
    const status = await until(async () => {
      const response = await fetch(`${base}/api/info`, { headers: { authorization: `Basic ${btoa("opencode:legacy-launcher")}` } }).catch(() => undefined)
      return response?.status === 200 ? 200 : undefined
    }, "the server")
    expect(status).toBe(200)
    expect((await fetch(`${base}/api/info`, { headers: { authorization: `Basic ${btoa("opencode:other")}` } })).status).toBe(401)
  }, 60_000)
})

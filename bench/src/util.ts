import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { createWriteStream, rmSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

export function expandHome(p: string): string {
  if (p === "~") return homedir()
  if (p.startsWith("~/")) return join(homedir(), p.slice(2))
  return p
}

export function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex")
}

/** Root of everything the bench writes: `$MOLLY_HOME/bench` (default `~/.molly/bench`); `MOLLY_BENCH_HOME` overrides it outright. */
export function benchHome(): string {
  if (process.env.MOLLY_BENCH_HOME) return resolve(expandHome(process.env.MOLLY_BENCH_HOME))
  return resolve(expandHome(join(process.env.MOLLY_HOME ?? "~/.molly", "bench")))
}

export type CmdResult = {
  /** Raw stdout bytes, only filled when `binary` is set. */
  stdoutBytes?: Buffer
  code: number | null
  signal: string | null
  timedOut: boolean
  aborted?: boolean
  stdout: string
  stderr: string
  durationMs: number
}

export type CmdOptions = {
  cwd: string
  env?: Record<string, string | undefined>
  timeoutMs?: number
  input?: string | Buffer
  /** Stream stdout to this file instead of keeping it in memory (stdout is then empty). */
  stdoutFile?: string
  /** Keep at most this many trailing characters of in-memory output. */
  maxBuffer?: number
  /** Collect stdout as raw bytes in `stdoutBytes` (for file contents that are not valid UTF-8). */
  binary?: boolean
  /** Called with every stdout chunk as it arrives. */
  onStdout?: (chunk: string) => void
  /** Aborting kills the process group like a timeout does; the result has `aborted: true`. */
  signal?: AbortSignal
  /** Mode of `stdoutFile` (default 0600: transcripts are unredacted copies of private code). */
  fileMode?: number
}

/** Process groups of everything currently running, so a signal can take them all down. */
const live = new Set<number>()
/** Temporary directories that may hold a private snapshot or a copy of the provider key. */
const temps = new Set<string>()
let handlersInstalled = false

export function killAllLive() {
  for (const pid of live) {
    try {
      process.kill(-pid, "SIGKILL")
    } catch {
      /* already gone */
    }
  }
  live.clear()
}

/** Registers a directory to be removed if the process is interrupted; returns the directory. */
export function trackTemp(dir: string): string {
  temps.add(dir)
  return dir
}

export function untrackTemp(dir: string) {
  temps.delete(dir)
}

/** Synchronous best-effort removal of every tracked directory (used from signal and exit handlers). */
export function removeTrackedTemps() {
  for (const dir of temps) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* nothing more can be done while exiting */
    }
  }
  temps.clear()
}

/**
 * Ctrl+C, SIGTERM and fatal errors must not leave agents running (and spending tokens) in their own process
 * groups, nor leave snapshots of private repositories in the temp directory. `process.exit` skips `finally`
 * blocks, so the cleanup happens here.
 */
export function installSignalHandlers() {
  if (handlersInstalled) return
  handlersInstalled = true
  const shutdown = (code: number) => {
    killAllLive()
    removeTrackedTemps()
    process.exit(code)
  }
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => shutdown(130))
  process.on("uncaughtException", (error) => {
    console.error(String(error))
    shutdown(1)
  })
  process.on("unhandledRejection", (error) => {
    console.error(String(error))
    shutdown(1)
  })
  process.on("exit", () => {
    killAllLive()
    removeTrackedTemps()
  })
}

/** A finite number within bounds, or an error naming the flag. */
export function parsePositive(name: string, value: string, opts: { integer?: boolean } = {}): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0 || (opts.integer && !Number.isInteger(n))) {
    throw new Error(`--${name} must be a positive ${opts.integer ? "integer" : "number"}, got "${value}"`)
  }
  return n
}

/**
 * Environment handed to the agent and to the checks: a whitelist, not the shell's whole environment, so tokens
 * that happen to be exported (git hosting, cloud, other providers) never reach the model or its transcript.
 * Extra names can be passed with MOLLY_BENCH_PASS_ENV=NAME1,NAME2 (for example a provider key).
 */
const ENV_ALLOW = [
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "TMPDIR", "TZ",
  "GOPATH", "GOCACHE", "GOMODCACHE", "GOFLAGS", "GOPROXY", "GONOSUMDB", "GOPRIVATE", "GOROOT", "GOTOOLCHAIN",
  "PUB_CACHE", "PUB_HOSTED_URL", "FLUTTER_ROOT", "ANDROID_HOME", "ANDROID_SDK_ROOT", "JAVA_HOME",
  "BUN_INSTALL", "NODE_PATH", "CARGO_HOME", "RUSTUP_HOME", "DEVELOPER_DIR",
]

export function cleanEnv(extra: Record<string, string> = {}, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const names = new Set([...ENV_ALLOW, ...(source.MOLLY_BENCH_PASS_ENV ?? "").split(",").map((n) => n.trim()).filter(Boolean)])
  const env: Record<string, string> = {}
  for (const n of names) if (source[n] !== undefined) env[n] = source[n]!
  return { ...env, ...extra }
}

/**
 * Runs `sh -c command` in its own process group. On timeout the whole group gets SIGTERM, then SIGKILL,
 * so a hung agent or test run never leaves children behind.
 */
export function runCmd(command: string, opts: CmdOptions): Promise<CmdResult> {
  const max = opts.maxBuffer ?? 400_000
  const started = Date.now()
  return new Promise((resolvePromise) => {
    const child = spawn("sh", ["-c", command], {
      cwd: opts.cwd,
      env: opts.env as NodeJS.ProcessEnv | undefined,
      detached: true,
      stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    })
    let stdout = ""
    let stderr = ""
    const chunks: Buffer[] = []
    let timedOut = false
    const file = opts.stdoutFile ? createWriteStream(opts.stdoutFile, { mode: opts.fileMode ?? 0o600 }) : undefined
    const tail = (acc: string, chunk: string) => (acc.length + chunk.length > max ? (acc + chunk).slice(-max) : acc + chunk)
    if (child.pid) live.add(child.pid)
    child.stdout!.on("data", (d: Buffer) => {
      if (opts.onStdout) opts.onStdout(d.toString())
      if (opts.binary) chunks.push(d)
      else if (file) file.write(d)
      else stdout = tail(stdout, d.toString())
    })
    child.stderr!.on("data", (d: Buffer) => (stderr = tail(stderr, d.toString())))
    if (opts.input !== undefined) child.stdin!.end(opts.input)
    const killGroup = (signal: NodeJS.Signals) => {
      try {
        if (child.pid) process.kill(-child.pid, signal)
      } catch {
        /* already gone */
      }
    }
    let hard: ReturnType<typeof setTimeout> | undefined
    const timer = opts.timeoutMs && opts.timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          killGroup("SIGTERM")
          hard = setTimeout(() => killGroup("SIGKILL"), 5000)
        }, opts.timeoutMs)
      : undefined
    let aborted = false
    const onAbort = () => {
      aborted = true
      killGroup("SIGTERM")
      hard = setTimeout(() => killGroup("SIGKILL"), 5000)
    }
    if (opts.signal?.aborted) onAbort()
    else opts.signal?.addEventListener("abort", onAbort, { once: true })
    const finish = (code: number | null, signal: string | null) => {
      opts.signal?.removeEventListener("abort", onAbort)
      if (timer) clearTimeout(timer)
      if (hard) clearTimeout(hard)
      // Whatever the shell left in the group (backgrounded servers, test watchers) must not outlive the task.
      killGroup("SIGKILL")
      if (child.pid) live.delete(child.pid)
      const done = () =>
        resolvePromise({
          code,
          signal,
          timedOut,
          aborted,
          stdout,
          stderr,
          durationMs: Date.now() - started,
          stdoutBytes: opts.binary ? Buffer.concat(chunks) : undefined,
        })
      if (file) file.end(done)
      else done()
    }
    child.on("error", (error) => {
      stderr += String(error)
      finish(127, null)
    })
    child.on("close", (code, signal) => finish(code, signal))
  })
}

/** Runs async work over `items` with at most `limit` in flight; results keep input order. */
export async function pool<T, R>(items: T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const lane = async () => {
    while (true) {
      const i = next++
      if (i >= items.length) return
      results[i] = await work(items[i]!, i)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane))
  return results
}

export function tailLines(text: string, lines: number): string {
  const all = text.trimEnd().split("\n")
  return all.slice(-lines).join("\n")
}

import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { createWriteStream } from "node:fs"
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

/** Root of everything the bench writes: `~/.molly/bench`, overridable for tests. */
export function benchHome(): string {
  return resolve(expandHome(process.env.MOLLY_BENCH_HOME ?? "~/.molly/bench"))
}

export type CmdResult = {
  code: number | null
  signal: string | null
  timedOut: boolean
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
    let timedOut = false
    const file = opts.stdoutFile ? createWriteStream(opts.stdoutFile) : undefined
    const tail = (acc: string, chunk: string) => (acc.length + chunk.length > max ? (acc + chunk).slice(-max) : acc + chunk)
    child.stdout!.on("data", (d: Buffer) => {
      if (file) file.write(d)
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
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true
          killGroup("SIGTERM")
          hard = setTimeout(() => killGroup("SIGKILL"), 5000)
        }, opts.timeoutMs)
      : undefined
    const finish = (code: number | null, signal: string | null) => {
      if (timer) clearTimeout(timer)
      if (hard) clearTimeout(hard)
      // Whatever the shell left in the group (backgrounded servers, test watchers) must not outlive the task.
      killGroup("SIGKILL")
      const done = () =>
        resolvePromise({ code, signal, timedOut, stdout, stderr, durationMs: Date.now() - started })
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

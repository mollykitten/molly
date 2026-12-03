import { spawn } from "node:child_process"
import { mkdir, rm, stat } from "node:fs/promises"
import path from "node:path"
import type { CloneFailure } from "../../shared/ipc-rpc/app"

const CLONE_TIMEOUT_MS = 10 * 60 * 1000

// scp-like `user@host:path`. User and host start with an alphanumeric so neither can read as a git option.
const SCP_URL = /^[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:(.+)$/

const HOST = /^(?:[A-Za-z0-9][A-Za-z0-9.-]*|\[[0-9A-Fa-f:.]+\])$/

const FOLDER = /^[A-Za-z0-9._-]+$/

/** A clone that failed for a reason the renderer maps to its own copy by `code`; the message is the English fallback. */
export class CloneRepositoryError extends Error {
  constructor(
    readonly code: CloneFailure["code"],
    message: string,
    readonly extra: { readonly folder?: string; readonly detail?: string } = {},
  ) {
    super(message)
  }
}

/**
 * The folder a clone of `input` lands in, or undefined when `input` is not an address safe to hand to `git clone`.
 * Only http(s), ssh, git and scp-like addresses pass: `file://`, local paths and transport helpers such as `ext::`
 * are not remotes, and anything starting with `-`, or holding whitespace or control characters, could read as a git
 * option.
 */
export function parseCloneUrl(input: string) {
  if (input.startsWith("-") || /[\s\p{Cc}\\]/u.test(input) || hasUnsafeUserinfo(input)) return undefined

  const name = folderName(urlPath(input) ?? SCP_URL.exec(input)?.[1])

  return name ? { url: input, name } : undefined
}

/** `https://user:secret@host/x` becomes `https://host/x`, for text that came from git and may echo the address. */
export function redactUserinfo(text: string) {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/]*@/gi, "$1")
}

// SAFETY: a rejection's reason is unknown by contract; this is the boundary that maps it, by `instanceof` only.
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- see SAFETY above
export function cloneFailure(error: unknown): CloneFailure {
  if (error instanceof CloneRepositoryError) return { code: error.code, message: error.message, ...error.extra }

  const failure = failed(error instanceof Error ? error.message : String(error))

  return { code: failure.code, message: failure.message, ...failure.extra }
}

export async function cloneRepository(input: { url: string; parent: string }) {
  const target = parseCloneUrl(input.url)

  if (!target) throw new CloneRepositoryError("invalid-url", "That address isn't a git repository URL.")

  if (!path.isAbsolute(input.parent) || !(await isDirectory(input.parent)))
    throw new CloneRepositoryError("invalid-parent", "The folder to clone into doesn't exist.")

  const destination = path.join(input.parent, target.name)

  // A non-recursive mkdir fails when the folder exists, so the folder removed after a failure is always this call's own.
  await mkdir(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "EEXIST")
      throw new CloneRepositoryError("exists", `A folder named "${target.name}" already exists in ${input.parent}.`, {
        folder: target.name,
      })

    throw failed(error.message)
  })

  const failure = await runGit(["clone", "--progress", "--", input.url, destination])

  if (failure) {
    // A grandchild of git may still be writing for a moment; a folder that cannot be removed must not hide why the
    // clone failed.
    await rm(destination, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => undefined)
    throw failure
  }

  return destination
}

// A password in the address would be written, in the clear, to the clone's `.git/config`, and a user name that starts
// with `-` could read as an option: git's own check for that depends on its version.
function hasUnsafeUserinfo(input: string) {
  const userinfo = /^[a-z][a-z0-9+.-]*:\/\/([^/?#@]*)@/i.exec(input)?.[1]

  return userinfo !== undefined && (userinfo.startsWith("-") || userinfo.includes(":"))
}

function urlPath(input: string) {
  if (!/^(?:https?|ssh|git):\/\//i.test(input) || !URL.canParse(input)) return undefined

  // The path is read from the text git will receive: `URL` would resolve `.` and `..` segments out of it.
  return HOST.test(new URL(input).hostname) ? (/^[a-z]+:\/\/[^/?#]*([^?#]*)/i.exec(input)?.[1] ?? "") : undefined
}

function folderName(pathname: string | undefined) {
  const segments = pathname?.split("/").filter(Boolean)
  const name = segments?.at(-1)?.replace(/\.git$/, "")

  if (!name || !FOLDER.test(name) || /^\.+$/.test(name) || segments?.some((part) => /^\.{1,2}$/.test(part)))
    return undefined

  return name
}

async function isDirectory(target: string) {
  return stat(target).then(
    (info) => info.isDirectory(),
    () => false,
  )
}

function stop(child: ReturnType<typeof spawn>) {
  if (child.pid === undefined) return

  if (process.platform === "win32") return void spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true })

  // The group may already be gone when the timer fires.
  try {
    process.kill(-child.pid, "SIGKILL")
  } catch {
    child.kill("SIGKILL")
  }
}

function failed(detail: string) {
  return new CloneRepositoryError("failed", `Git couldn't clone it: ${redactUserinfo(detail)}`, {
    detail: redactUserinfo(detail),
  })
}

// Resolves with the failure, or undefined once git exits cleanly. Never prompts for credentials: stdin is closed and
// git and ssh are told there is no terminal to ask on.
function runGit(args: string[]) {
  return new Promise<CloneRepositoryError | undefined>((resolve) => {
    const child = spawn("git", args, {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
      // Its own process group, so a timeout ends git's helpers (git-remote-https, ssh) with it.
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        GIT_ASKPASS: "",
        // Refuses `file` and helper transports, including ones a redirect or submodule would reach.
        GIT_ALLOW_PROTOCOL: "https:http:ssh:git",
      },
    })

    let tail = ""
    let timedOut = false

    const timer = setTimeout(() => {
      timedOut = true
      stop(child)
      // `close` waits for the helpers to let go of stderr; the timeout does not.
      child.stderr.destroy()
      resolve(new CloneRepositoryError("timeout", "The clone timed out."))
    }, CLONE_TIMEOUT_MS)

    // `--progress` fills stderr with progress lines, so keep only the end, where git prints its error.
    child.stderr.on("data", (chunk: Buffer) => {
      tail = (tail + chunk.toString()).slice(-4096)
    })
    child.once("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)

      resolve(
        error.code === "ENOENT"
          ? new CloneRepositoryError("git-missing", "Git isn't installed.")
          : failed(error.message),
      )
    })
    child.once("close", (code) => {
      clearTimeout(timer)

      if (timedOut) return

      if (code === 0) return resolve(undefined)

      const lastLine = tail
        .split(/[\r\n]+/)
        .map((line) => line.trim())
        .filter(Boolean)
        .at(-1)

      resolve(failed(redactUserinfo(lastLine ?? `git exited with code ${code}`).slice(0, 300)))
    })
  })
}

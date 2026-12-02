export * as VerifyProfile from "./verify-profile.js"

import { Option, Schema } from "effect"

/** Where a repository lists the commands its work must pass. Relative to the project directory. */
export const FILE = ".molly/verify.json"

export const DEFAULT_TIMEOUT_SECONDS = 300
export const MAX_TIMEOUT_SECONDS = 1_800
export const MAX_COMMANDS = 12

const RawCommand = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  run: Schema.String,
  cwd: Schema.optionalKey(Schema.String),
  timeoutSec: Schema.optionalKey(Schema.Number),
  required: Schema.optionalKey(Schema.Boolean),
})
const RawProfile = Schema.Struct({ commands: Schema.Array(RawCommand) })
const decodeRaw = Schema.decodeUnknownOption(Schema.fromJsonString(RawProfile))

export interface Command {
  readonly name: string
  readonly run: string
  /** Relative to the project directory; absent means the project directory itself. */
  readonly cwd?: string
  readonly timeoutMs: number
  readonly required: boolean
}

export interface Profile {
  readonly commands: ReadonlyArray<Command>
}

export type Parsed = { readonly ok: true; readonly profile: Profile } | { readonly ok: false; readonly error: string }

/**
 * Reads the text of `.molly/verify.json`. A profile that cannot be read is an error, not an empty profile: an empty one
 * would let a broken file switch the checks off.
 */
export function parse(text: string): Parsed {
  const raw = Option.getOrUndefined(decodeRaw(text))
  if (raw === undefined)
    return {
      ok: false,
      error: `${FILE} is not valid. Expected {"commands":[{"run":"<shell command>","required":true,"timeoutSec":300}]}.`,
    }
  if (raw.commands.length > MAX_COMMANDS) return { ok: false, error: `${FILE} lists more than ${MAX_COMMANDS} commands.` }
  const commands: Command[] = []
  for (const [index, item] of raw.commands.entries()) {
    const run = item.run.trim()
    if (run === "") return { ok: false, error: `${FILE}: command ${index + 1} has an empty "run".` }
    if (item.cwd !== undefined && (item.cwd.startsWith("/") || item.cwd.split(/[\\/]/).includes("..")))
      return { ok: false, error: `${FILE}: "cwd" of "${run}" must stay inside the project.` }
    const seconds = item.timeoutSec ?? DEFAULT_TIMEOUT_SECONDS
    if (!Number.isFinite(seconds) || seconds <= 0)
      return { ok: false, error: `${FILE}: "timeoutSec" of "${run}" must be a positive number.` }
    commands.push({
      name: item.name?.trim() || run,
      run,
      ...(item.cwd === undefined || item.cwd === "." ? {} : { cwd: item.cwd }),
      timeoutMs: Math.min(seconds, MAX_TIMEOUT_SECONDS) * 1000,
      // Unlisted means required: a check someone wrote down is one they want to pass.
      required: item.required ?? true,
    })
  }
  return { ok: true, profile: { commands } }
}

export type Status = "passed" | "failed" | "timeout" | "error"

export interface Run {
  readonly name: string
  readonly run: string
  readonly required: boolean
  readonly status: Status
  readonly exitCode?: number
  /** The end of the combined output, which is where failures usually are. */
  readonly output: string
  readonly durationMs: number
}

export interface Gate {
  readonly ok: boolean
  /** One line per required command that did not pass, or that has no result. */
  readonly blocking: ReadonlyArray<string>
}

/**
 * A required command blocks "done" unless it ran and passed. A command with no entry in `runs` was not run, which
 * counts as failing: the gate never takes absence as success.
 */
export function gate(profile: Profile, runs: ReadonlyArray<Run>): Gate {
  const blocking = profile.commands.flatMap((command) => {
    if (!command.required) return []
    const result = runs.find((item) => item.name === command.name && item.run === command.run)
    if (result === undefined) return [`${command.name}: was not run`]
    if (result.status === "passed") return []
    if (result.status === "timeout") return [`${command.name}: timed out after ${Math.round(command.timeoutMs / 1000)}s`]
    if (result.status === "error") return [`${command.name}: could not be started`]
    return [`${command.name}: failed${result.exitCode === undefined ? "" : ` with exit code ${result.exitCode}`}`]
  })
  return { ok: blocking.length === 0, blocking }
}

/** What auto-detection looks at: the names in the project root, and the text of the files it reads. */
export interface Listing {
  readonly names: ReadonlySet<string>
  readonly read: (name: string) => string | undefined
}

export interface Proposal {
  readonly profile: { readonly commands: ReadonlyArray<{ name: string; run: string; required: boolean; timeoutSec: number }> }
  /** Why each command was proposed, for the user to judge. */
  readonly reasons: ReadonlyArray<string>
}

/**
 * Proposes a profile from the files in a repository. This only suggests: nothing here writes `.molly/verify.json`, and
 * the commands are guesses the user must confirm.
 */
export function detect(listing: Listing): Proposal {
  const commands: Proposal["profile"]["commands"][number][] = []
  const reasons: string[] = []
  const add = (name: string, run: string, required: boolean, reason: string, timeoutSec = DEFAULT_TIMEOUT_SECONDS) => {
    commands.push({ name, run, required, timeoutSec })
    reasons.push(`${run}: ${reason}`)
  }

  if (listing.names.has("pubspec.yaml")) {
    const flutter = /^\s*flutter:\s*$/m.test(listing.read("pubspec.yaml") ?? "") || /sdk:\s*flutter/.test(listing.read("pubspec.yaml") ?? "")
    const tool = flutter ? "flutter" : "dart"
    add("analyze", `${tool} analyze`, true, "pubspec.yaml found")
    if (listing.names.has("test")) add("test", `${tool} test`, true, "pubspec.yaml and a test/ directory found", 900)
  }
  if (listing.names.has("go.mod")) {
    add("test", "go test ./...", true, "go.mod found", 900)
    add("vet", "go vet ./...", false, "go.mod found")
  }
  if (listing.names.has("Cargo.toml")) {
    add("check", "cargo check", true, "Cargo.toml found")
    add("test", "cargo test", true, "Cargo.toml found", 900)
  }
  if (listing.names.has("package.json")) {
    const scripts = packageScripts(listing.read("package.json"))
    const runner = listing.names.has("bun.lock") || listing.names.has("bun.lockb")
      ? "bun run"
      : listing.names.has("pnpm-lock.yaml")
        ? "pnpm run"
        : listing.names.has("yarn.lock")
          ? "yarn"
          : "npm run"
    if (scripts.has("typecheck")) add("typecheck", `${runner} typecheck`, true, 'package.json has a "typecheck" script')
    else if (scripts.has("tsc") || scripts.has("check-types"))
      add("typecheck", `${runner} ${scripts.has("tsc") ? "tsc" : "check-types"}`, true, "package.json has a type-check script")
    if (scripts.has("test")) add("test", `${runner} test`, true, 'package.json has a "test" script', 900)
    if (scripts.has("lint")) add("lint", `${runner} lint`, false, 'package.json has a "lint" script')
    if (scripts.has("build")) add("build", `${runner} build`, false, 'package.json has a "build" script', 900)
  }
  return { profile: { commands }, reasons }
}

function packageScripts(text: string | undefined): ReadonlySet<string> {
  if (text === undefined) return new Set()
  try {
    const scripts = (JSON.parse(text) as { scripts?: Record<string, unknown> }).scripts
    return new Set(scripts && typeof scripts === "object" ? Object.keys(scripts) : [])
  } catch {
    return new Set()
  }
}

/** The proposal as the text the user would save to `.molly/verify.json`. */
export function render(proposal: Proposal): string {
  return JSON.stringify(proposal.profile, null, 2)
}

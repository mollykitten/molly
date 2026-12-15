import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { globMatch, hasBackend, load, narrower, resolve, resolveEvery, scrub, strictest, type Config, type Mode, type PermissionMode, type Resolved } from "./config.js"
import { record, redact, type Decision } from "./log.js"
import { LIMITS as REVIEW_LIMITS, review as askReviewer, type History, type Reviewed } from "./reviewer.js"
import { readSessionMode, sessionModeFile } from "./session-mode.js"
import { harnessPaths as boundaryHarnessPaths, serverPorts } from "./boundary.js"
import { canonical, expandHome, isWithin, mollyHome } from "./paths.js"
import { EXTRA_RETRY_MS, EXTRA_TIMEOUT_MS, ROOT_RETRY_MS, ROOT_TIMEOUT_MS, SLOW_PAUSE_MS, revParseGitDirs, type RevParse } from "./git-dirs.js"
import { buildProfile, pathRegex } from "./profile.js"
import { readSessionFamily } from "./session-family.js"
import { readSessionFolders } from "./session-folders.js"
import { gitCodeLoading } from "./git-touch.js"
import { classifyHosts, classifyPaths, classifyShell, isCodeLoadingPath, isEditInsideSession, isGray, isReadOnlyShell, isSimpleFileCommand, resolveLiteral, type RuleEnv, type Verdict } from "./rules.js"
import { install, installProfile, shellQuote } from "./wrapper.js"

export interface ShellInvocation {
  /** Present when the core supplies them (see the proposed core change in docs/molly/sandbox.md). */
  readonly sessionID?: string
  /** `false` when the command runs on a remote machine. Absent on cores that don't say. */
  readonly local?: boolean
  command: string
  cwd: string
  timeout: number
  shell: string
  env: Record<string, string | undefined>
}

/** What a process the server starts for a session (not a shell command) runs under. See `forProcess`. */
export type ProcessSandbox =
  /**
   * The user's config turned the sandbox off, or allowed commands where there is no backend: such a process runs as a shell
   * command would, unprotected. `scrubEnv` is set in the second case: the variables it must not inherit, as for a command.
   */
  | { readonly kind: "off"; readonly reason: string; readonly scrubEnv?: readonly string[] }
  /** No profile can be built here: the process is not to run. */
  | { readonly kind: "refused"; readonly reason: string }
  /** Run it as `sandbox-exec -f <profile> <program> ...`. */
  | { readonly kind: "profile"; readonly profile: string; readonly mode: Mode; readonly network: boolean; readonly plan: boolean }

export interface Evaluation {
  readonly sessionID: string
  readonly agent?: string
  readonly action: string
  readonly resources: ReadonlyArray<string>
  readonly source?: { readonly type: "tool"; readonly id: string; readonly messageID: string }
  /** The call that asked, as it was made (inside Code Mode its own id, where `source` shows the outer call). */
  readonly call?: string
  /** What the tool said about the request (a fetch names its method). */
  readonly metadata?: Readonly<Record<string, unknown>>
  /** The live rules that name a resource: what the user wrote for a path or a glob. */
  readonly scoped?: ReadonlyArray<{ readonly effect: string; readonly resource: string }>
  /** The person's saved "always allow" answers cover every resource of the request (the core sets it whatever the rules say). */
  readonly approved?: boolean
  effect: "allow" | "ask" | "deny"
  message?: string
}

export interface Deps {
  /** The Location's directory: the session's worktree. */
  root: string
  env?: Record<string, string | undefined>
  home?: string
  platform?: NodeJS.Platform
  now?: () => number
  /** Loads the config for every decision, so edits apply without a restart. Defaults to `$MOLLY_HOME/sandbox/config.json`. */
  config?: () => Config
  /** Asks a cheap model for a verdict on a gray-area command. Absent: gray cases are left to the upstream rules. */
  classify?: (model: string, prompt: string, timeoutMs: number) => Promise<string>
  /**
   * The Auto reviewer's model call. `model` is the config's `permissions.auto.model` when the user set one; otherwise the
   * caller picks the model of the "Auto reviewer" slot. Absent: Auto asks the user.
   */
  reviewer?: (input: { sessionID: string; model?: string; prompt: string; timeoutMs: number; signal?: AbortSignal }) => Promise<string>
  /** What the reviewer is shown about a session: the user's typed messages and the tail of earlier actions. */
  history?: (sessionID: string) => Promise<History>
  /** The parent of a session, so a subagent follows the mode of the session that started it. */
  parent?: (sessionID: string) => Promise<string | undefined>
  /** Puts a quiet line in the session's transcript ("Auto allowed …"). Never awaited: a slow transcript must not hold a tool call. */
  note?: (sessionID: string, text: string, metadata: Record<string, unknown>) => void
}

interface Call {
  sessionID: string
  agent: string
  command: string
  workdir?: string
  at: number
  sandbox?: { mode: Mode; network: boolean; writable: string[] }
  /** The session was in Plan mode when this command was asked for: it runs under the read-only profile. */
  plan?: boolean
}

const CALL_TTL_MS = 30 * 60_000
const ESCAPE_TTL_MS = 10 * 60_000
const REVIEW_REUSE_MS = 10_000
/** What of an action the reviewer is given before it is told the rest was too long: one more than it will read. */
const REVIEW_ACTION_LIMIT = REVIEW_LIMITS.action + 1
/** Declines in one turn after which the user is asked, however the allows between them reset the consecutive count. */
const TOTAL_DENIALS = 20
const TMP_DIRS = ["/tmp", "/private/tmp", "/var/tmp", "/private/var/tmp"]

const effectRank = { allow: 0, ask: 1, deny: 2 } as const

/** The action of the `submit_plan` tool's request: the user approves a plan, or sends it back. Never answered by a rule or a mode. */
export const PLAN_APPROVE = "plan.approve"

/** Whether a URL in `resources` names one of `ports` (any host: a loopback name, `127.0.0.1`, `[::1]`, the machine's own address). */
function naming(resources: readonly string[], ports: readonly number[]): boolean {
  return resources.some((resource) => {
    const url = URL.parse(/^[a-z][a-z0-9+.-]*:/i.test(resource) ? resource : `http://${resource}`)
    if (!url) return false
    const port = url.port !== "" ? Number(url.port) : url.protocol === "https:" ? 443 : url.protocol === "http:" ? 80 : undefined
    return port !== undefined && ports.includes(port)
  })
}

/** The header names a fetch said it sends (`metadata.headers`), lower-cased. */
const fetchHeaders = (event: { metadata?: Readonly<Record<string, unknown>> }): string[] =>
  Array.isArray(event.metadata?.headers) ? event.metadata.headers.filter((name): name is string => typeof name === "string").map((name) => name.toLowerCase()) : []

const PLAIN_HEADERS: ReadonlySet<string> = new Set(["accept", "accept-encoding", "accept-language", "user-agent", "cache-control", "range", "if-none-match", "if-modified-since"])

const MACHINE_PREFIX = /^[A-Za-z0-9._-]+:[\\/~]/

/**
 * The only requests a permission mode may answer. Everything else that can be asked stays a question to the person: the
 * routing plugin's spend-cap and escalation approvals (`molly.routing.*`, which move money), MCP resource and event
 * reads, and any action added later. Closed on purpose: a new kind of request is a question until someone decides a mode may answer it.
 */
export const ANSWERABLE: ReadonlySet<string> = new Set([
  "shell",
  "edit",
  "read",
  "external_directory",
  "webfetch",
  "websearch",
  "sandbox.escape",
  "skill",
  "subagent",
  "browser",
])

/**
 * Classifier rules that ask and that no model and no "no questions" mode may answer: they load code outside the sandbox
 * later (`project-config`, and `dotfile-write`, whose `~/.config/…/plugins` the server loads at its next start) or let a search
 * read the credential folders the sandbox keeps closed (`reaches-credentials`), and the ones that start a process outside the
 * profile (`launch-app`: LaunchServices; `persistence`: launchd, cron, `at`; `sudo`), which could read the server's registration and secret.
 * Auto and Accept edits leave the question to the person; Bypass has no questions, so it says no and why.
 */
export const HUMAN_ONLY_RULES: ReadonlySet<string> = new Set([
  "project-config",
  "reaches-credentials",
  // One path read in such a folder: Manual and Accept edits ask, Bypass refuses, as for a search; Auto hands it to the reviewer (`settle`).
  "reads-in-credential-folder",
  "dotfile-write",
  "launch-app",
  "persistence",
  "sudo",
  "code-loading-file",
  "unresolved-link",
])

/**
 * The one path an `external_directory` request reads, when the core says so (`metadata.read`, from `FileAccess.authorizeRead`: the read
 * tool and `Bun.file`) and the claim fits the request: one folder, and the path is that folder (its own listing) or directly inside it.
 * Anything else is taken as a search of the folder.
 */
function onePathRead(event: Evaluation, dirs: readonly string[]): string | undefined {
  const read = event.metadata?.read
  if (typeof read !== "string" || !path.isAbsolute(read) || dirs.length !== 1 || !path.isAbsolute(dirs[0])) return undefined
  const dir = canonical(dirs[0])
  const target = canonical(read)
  return target === dir || canonical(path.dirname(read)) === dir ? read : undefined
}

/**
 * The question Manual asks on a machine with no sandbox, before every command that does more than read. Roles with nobody
 * to answer (`on`) keep it a question too, unlike any other rule: the app shows the cards of their sub-sessions, and a role
 * that was refused outright could not run one command in Manual.
 */
const NO_SANDBOX_RULE = "no-sandbox"

/** Roles that only read: a session's mode never answers a question for them (their rules say no writes, and no mode widens that). */
export const READ_ONLY_AGENTS: ReadonlySet<string> = new Set(["scout", "researcher", "code-reviewer", "advisor", "explore"])

/** The weakest question: a key file in the session's own folders. Any other question about the same request outranks it. */
const weak = (verdict: Verdict | undefined) => verdict?.rule === "key-material"

const stricter = (a: Verdict | undefined, b: Verdict | undefined) =>
  !a ? b : !b ? a : effectRank[b.effect] > effectRank[a.effect] || (effectRank[b.effect] === effectRank[a.effect] && weak(a) && !weak(b)) ? b : a

export function createEngine(deps: Deps) {
  const env = deps.env ?? process.env
  const home = deps.home ?? os.homedir()
  const platform = deps.platform ?? process.platform
  const now = deps.now ?? Date.now
  const data = mollyHome(env, home)
  const root = canonical(deps.root)
  const loadConfig = deps.config ?? (() => load(env, home))

  const calls = new Map<string, Call>()
  /** The directory each session's `cd` tool moved to, for resolving relative file-tool paths the way the core does. */
  const sessionCwd = new Map<string, string>()
  const pendingCd = new Map<string, { sessionID: string; target: string | null }>()
  /** Sessions whose `cd` tool moved them to another machine: their relative paths are not under this one's folders. */
  const remoteSessions = new Set<string>()
  const escapes = new Map<string, { until: number; boundary: boolean }>()
  /** Sandbox escapes a mode (Bypass or Auto) allowed, not the person: they run with the harness boundary still in place. */
  const modeEscapes = new Map<string, { until: number; count: number }>()
  const logged = new Set<string>()
  const modelCache = new Map<string, Promise<Verdict | undefined>>()
  /** One Auto review per request: the core evaluates a request up to four times, and the answer must be the same each time. */
  const reviews = new Map<string, { at: number; promise: Promise<Reviewed>; done: boolean }>()
  /**
   * What the Auto reviewer allowed, per session tree (the root session, its subagents and theirs): the same request from any
   * session of the tree is allowed again without a review while the tree is in Auto. Only allows; a deny or an ask is asked again.
   * `stamp` is the root's mode file as it was when the first allow was kept: a mode set on the root since (even back to Auto) forgets them.
   */
  const remembered = new Map<string, { stamp: string; keys: Set<string> }>()
  /** Consecutive Auto declines per session within one turn (the user's latest message marks the turn). */
  const declines = new Map<string, { count: number; total: number; turn?: string }>()
  const gitCache = new Map<string, { dirs: string[]; until: number }>()

  const log = (decision: Decision) => record(data, decision, () => new Date(now()))

  /**
   * Why the sandbox is off, if the user's own config turned it off for everyone or for some agent. Only
   * `$MOLLY_HOME/sandbox/config.json` can: project config and plugin operations can't (the plugin is `guarded`).
   */
  function offReason(config: Config): string | undefined {
    const agents = Object.entries(config.agents)
      .filter(([, agent]) => agent.mode === "off")
      .map(([name]) => name)
    if (config.mode !== "off" && agents.length === 0) return undefined
    const scope = config.mode === "off" ? "for every agent without its own mode" : `for the agents ${agents.join(", ")}`

    return `The sandbox is OFF ${scope}, by ${path.join(data, "sandbox", "config.json")}. Shell commands there run with the user's full access; the permission classifier still applies.`
  }

  /** Why a command ran unwrapped on a platform with no backend: the person said it may. */
  const consented = `Ran without a sandbox: there is no backend for ${platform} yet, and the person allowed commands to run there (runWithoutBackend in ${path.join(data, "sandbox", "config.json")}).`
  const noBackend = `molly-sandbox has no sandbox backend for ${platform} yet`

  const warnedOff = new Set<string>()

  /** Said once per agent (and once for unattributed commands) when a command runs with the sandbox off. */
  function noteOff(config: Config, agent: string | undefined) {
    const key = agent ?? "*"
    if (warnedOff.has(key)) return
    warnedOff.add(key)
    const reason = offReason(config) ?? "The sandbox is off."
    log({ kind: "sandbox", effect: "off", reason, agent })
    console.warn(`[molly-sandbox] ${reason}`)
  }

  function purge() {
    const cutoff = now() - CALL_TTL_MS
    for (const [id, call] of calls) if (call.at < cutoff) calls.delete(id)
    if (pendingCd.size > 500) pendingCd.clear()
    if (sessionCwd.size > 1000) sessionCwd.clear()
    for (const [key, item] of escapes) if (item.until < now()) escapes.delete(key)
    for (const [key, flag] of modeEscapes) if (flag.until < now()) modeEscapes.delete(key)
    if (logged.size > 2000) logged.clear()
    if (modelCache.size > 200) modelCache.clear()
    if (reviews.size > 500) reviews.clear()
    if (declines.size > 500) declines.clear()
    if (remoteSessions.size > 1000) remoteSessions.clear()
  }

  /**
   * The git directories of the worktree, found without running git first (a broken repository, a timeout or a missing git
   * must not leave `.git/config` and `.git/hooks` unprotected), then extended by `git rev-parse`.
   */
  function staticGitDirs(root: string): string[] {
    const dot = path.join(root, ".git")
    const found = [dot]
    try {
      if (statSync(dot).isFile()) {
        // A linked worktree: `.git` is a file naming its admin directory, whose `commondir` names the shared one.
        const target = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, "utf8"))?.[1]?.trim()
        if (target) {
          const admin = path.resolve(root, target)
          found.push(admin)
          try {
            found.push(path.resolve(admin, readFileSync(path.join(admin, "commondir"), "utf8").trim()))
          } catch {
            found.push(path.resolve(admin, "..", ".."))
          }
        }
      }
    } catch {
      // no .git yet: the plain path above still protects it if one is created
    }
    return found
  }

  /** Who started a session never changes, so a lookup that succeeded is kept; a failed one is asked again. */
  const parents = new Map<string, string | undefined>()

  /** When an extra folder's `git rev-parse` last timed out: the other extra folders skip it for a while (see `git-dirs.ts`). */
  let slowAt = -Infinity

  function git(dir: string): string[] {
    const cached = gitCache.get(dir)
    if (cached && cached.until > now()) return cached.dirs
    const extra = dir !== root
    let run: RevParse = { dirs: [], ok: false, timedOut: false }
    const skipped = extra && now() - slowAt < SLOW_PAUSE_MS
    if (!skipped) {
      run = revParseGitDirs(dir, extra ? EXTRA_TIMEOUT_MS : ROOT_TIMEOUT_MS)
      if (run.timedOut && extra) slowAt = now()
    }
    const result = [...new Set([...staticGitDirs(dir), ...run.dirs].map(canonical))]
    // A success is stable for the session; a failure is retried later (the root soon, an extra folder much later), never
    // remembered as "no git directories". A skipped one is asked again after the pause.
    gitCache.set(dir, { dirs: result, until: now() + (run.ok ? Infinity : skipped ? SLOW_PAUSE_MS : extra ? EXTRA_RETRY_MS : ROOT_RETRY_MS) })
    return result
  }

  /**
   * A linked worktree's own admin directory and the repository's shared (common) directory, read from the `.git` file with no
   * git run; `undefined` for a main worktree (its common directory is its own), a submodule or no repository.
   */
  function linkedLayout(dir: string): { admin: string; common: string } | undefined {
    try {
      const dot = path.join(dir, ".git")
      if (!statSync(dot).isFile()) return undefined
      const target = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, "utf8"))?.[1]?.trim()
      if (!target) return undefined
      const admin = canonical(path.resolve(dir, target))
      const common = readFileSync(path.join(admin, "commondir"), "utf8").trim()
      return { admin, common: canonical(path.resolve(admin, common)) }
    } catch {
      return undefined
    }
  }

  /** A name as a regex that ignores case: the filesystem does, so `.git/head` is `.git/HEAD`. */
  const ci = (text: string) => text.replace(/[A-Za-z]/g, (letter) => `[${letter.toLowerCase()}${letter.toUpperCase()}]`)

  /**
   * A name as a regex for the profile. A name SBPL cannot carry in a regex (a quote, a backslash or a caret, which git allows in a
   * branch name or a folder) matches any one character there instead: wider than the name, never narrower. `undefined` for one
   * that cannot be matched at all (a control character).
   */
  const looseRegex = (name: string): string | undefined => {
    try {
      return name
        .split(/["\\^]/)
        .map((part) => ci(pathRegex(part)))
        .join(".")
    } catch {
      return undefined
    }
  }

  /**
   * What the other worktrees of a repository stand on, seen from a linked worktree `dir`: the shared (common) directory, the
   * admin directory of every other worktree, and the branches checked out anywhere. `undefined` for a main worktree (its
   * common directory is its own), a submodule or no repository.
   */
  function linkedFacts(dir: string): { common: string; others: string[]; branches: string[] } | undefined {
    const layout = linkedLayout(dir)
    if (!layout) return undefined
    const others: string[] = []
    const heads = [path.join(layout.common, "HEAD")]
    try {
      for (const name of readdirSync(path.join(layout.common, "worktrees"))) {
        const other = path.join(layout.common, "worktrees", name)
        if (canonical(other) === layout.admin) continue
        others.push(other)
        heads.push(path.join(other, "HEAD"))
      }
    } catch {
      // no other worktree
    }
    const branches = new Set<string>()
    for (const head of heads) {
      try {
        const branch = /^ref:\s*refs\/heads\/(.+)$/m.exec(readFileSync(head, "utf8"))?.[1]?.trim()
        if (branch) branches.add(branch)
      } catch {
        // a worktree with no readable HEAD: its admin directory is closed anyway
      }
    }
    return { common: layout.common, others, branches: [...branches] }
  }

  /**
   * What a session in a linked worktree may not touch of the repository it shares with others: the main worktree's own state
   * (`HEAD`, `index`, the in-progress merge or rebase files, `logs/HEAD`), every other worktree's admin directory, the branch
   * each of them has checked out (as a loose ref, and its reflog). It keeps what a commit needs: its own admin directory,
   * `objects`, the rest of `refs`, `logs` and `packed-refs` (a commit takes its lock). The directories those sit in are closed as
   * nodes by `linkedNodes`: a file rule alone is walked around by renaming a directory (`mv refs/heads refs/heads.old`).
   * A branch that only exists in `packed-refs` stays reachable: git rewrites that file in place and a file rule cannot tell
   * one line of it from another (docs/molly/sandbox.md).
   */
  function linkedRegexes(dir: string): string[] {
    const facts = linkedFacts(dir)
    if (!facts) return []
    const common = pathRegex(facts.common)
    const state = ["HEAD", "index", "ORIG_HEAD", "FETCH_HEAD", "AUTO_MERGE", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer", "logs/HEAD"].map(ci)
    const rules = [`^${common}/(${state.join("|")}|${ci("MERGE_")}[A-Za-z_]+|${ci("BISECT_")}[A-Za-z_]+)([.]${ci("lock")})?(/|$)`]
    for (const other of facts.others) {
      const name = looseRegex(path.basename(other))
      rules.push(`^${common}/${ci("worktrees")}/${name ?? "[^/]+"}(/|$)`)
      if (name === undefined) process.stderr.write(`molly-sandbox: a worktree of ${facts.common} has a name a profile cannot hold; every worktree entry of it is closed\n`)
    }
    let exotic = false
    for (const branch of facts.branches) {
      const body = looseRegex(branch)
      if (body === undefined) {
        exotic = true
        continue
      }
      rules.push(`^${common}/(${ci("logs")}/)?${ci("refs")}/${ci("heads")}/${body}([.]${ci("lock")})?(/|$)`)
    }
    if (exotic) {
      // A branch that cannot be named in a rule: the whole branch namespace is closed rather than a hole left in it.
      process.stderr.write(`molly-sandbox: a branch checked out in a worktree of ${facts.common} cannot be named in a profile; its refs/heads are closed\n`)
      rules.push(`^${common}/(${ci("logs")}/)?${ci("refs")}/${ci("heads")}(/|$)`)
    }
    return rules
  }

  /**
   * The directories of a shared git directory that hold the protected files, closed as nodes: not created over, renamed, moved
   * away or removed. Without this `mv .git/refs/heads .git/refs/heads.old`, a fresh directory and a `packed-refs` of one's own
   * move a branch another worktree stands on, and `mv .git/refs` takes the whole repository apart. What is inside stays as
   * `linkedRegexes` has it.
   */
  function linkedNodes(dir: string): string[] {
    const facts = linkedFacts(dir)
    if (!facts) return []
    const nodes = ["refs", "refs/heads", "refs/tags", "objects", "logs", "logs/refs", "logs/refs/heads"].map((item) => path.join(facts.common, item))
    // The directories a slash branch lives in: `refs/heads/feature` for `feature/x`.
    for (const branch of facts.branches) {
      const parts = branch.split("/")
      for (let index = 1; index < parts.length; index++) {
        const parent = parts.slice(0, index).join("/")
        nodes.push(path.join(facts.common, "refs", "heads", parent), path.join(facts.common, "logs", "refs", "heads", parent))
      }
    }
    return nodes
  }

  /**
   * What a sub-session with worktrees of its own keeps out of in every mode (`session-family.ts`), and where it is let back in.
   * `deny` closes a folder whole. A folder whose `.git` directory is the very repository one of the session's own worktrees
   * belongs to is closed too, but its `.git` is opened again (the child's commits go there; `linkedRegexes` and `linkedNodes`
   * close what is dangerous in it): that is `reopen`. A folder of an independent repository, a linked one or an extra folder,
   * is closed whole with its `.git`: a hook or a `config` written there runs outside the sandbox. `reallow` is the session's
   * own roots that sit inside a closed folder (a worktree kept in a `.worktrees` of the parent's project).
   * Only `subpath` rules, never a regex: Seatbelt applies a complex regex deny placed after an allowed subpath unreliably,
   * depending on how many rules the profile has (a nested worktree went writable-parent at 18 rules), so what closes a folder
   * must not depend on rule order or count. A family record that cannot be read closes everything.
   */
  function keepOutFor(sessionID: string | undefined, roots: string[]): { dirs: string[]; deny: string[]; nodes: string[]; reallow: string[]; reopen: string[] } {
    const family = sessionID === undefined ? undefined : readSessionFamily({ sessionID, env, home })
    if (!family) return { dirs: [], deny: [], nodes: [], reallow: [], reopen: [] }
    const dirs = family.damaged ? [path.parse(root).root] : [...family.keepOut]
    const commons = new Set(
      roots.flatMap((item) => {
        const layout = linkedLayout(item)
        if (layout) return [layout.common]
        try {
          return statSync(path.join(item, ".git")).isDirectory() ? [canonical(path.join(item, ".git"))] : []
        } catch {
          return []
        }
      }),
    )
    const deny: string[] = []
    const reopen: string[] = []
    const nodes: string[] = []
    for (const dir of dirs) {
      let shared = false
      try {
        shared = statSync(path.join(dir, ".git")).isDirectory() && commons.has(canonical(path.join(dir, ".git")))
      } catch {
        // no repository there
      }
      deny.push(dir)
      // A repository inside another closed folder stays closed with it.
      if (shared && !dirs.some((other) => other !== dir && isWithin(dir, other))) {
        reopen.push(path.join(dir, ".git"))
        nodes.push(dir, path.join(dir, ".git"))
      }
    }
    const reallow = roots.filter((item) => dirs.some((dir) => dir !== item && isWithin(item, dir)))
    // The damaged record closes the temp folders too, which a command needs and the plain profile always gives it.
    if (family.damaged) reallow.push(...tmpDirs())
    return { dirs, deny, nodes, reallow, reopen }
  }

  /**
   * Writes to other worktrees' admin directories, to submodule configs and to any nested `.git` inside the worktree,
   * where a `core.fsmonitor` or hook would run later outside the sandbox.
   */
  function gitRegexes(roots: string[]): string[] {
    return roots.flatMap((root) => {
      const dirs = git(root)
      return [
        ...linkedRegexes(root),
        ...dirs.flatMap((dir) => [
          `^${pathRegex(dir)}/worktrees/[^/]+/(commondir|gitdir|config|config[.]worktree|hooks)(/|$)`,
          `^${pathRegex(dir)}/modules/.+/(config|config[.]worktree|hooks)(/|$)`,
          // Nothing may be created or renamed in as a worktree or submodule entry.
          `^${pathRegex(dir)}/(worktrees|modules)/[^/]+$`,
        ]),
        `^${pathRegex(root)}/(.*/)?[.]git/(config|config[.]worktree|hooks)(/|$)`,
        // Any `.git` entry, file or directory, at any depth: a gitfile (`gitdir: /tmp/x/.git`) redirects git to a
        // repository whose config the sandbox can't see, and the next plain `git status` outside runs its fsmonitor.
        `^${pathRegex(root)}/(.*/)?[.]git$`,
      ]
    })
  }

  /**
   * The files that run code outside the sandbox later, closed to writes inside every session folder, whatever the case of the name
   * (the filesystem does not care): hook directories, `.envrc`, the IDE and dev container configuration, mise, lefthook and the
   * agents' own settings. The file tools are held to the same names by `CODE_LOADING_NAME` in `rules.ts`.
   */
  function codeLoadingRegexes(roots: string[]): string[] {
    const ci = (text: string) => text.replace(/[A-Za-z]/g, (letter) => `[${letter.toLowerCase()}${letter.toUpperCase()}]`)
    const dot = (name: string) => `[.]${ci(name)}`
    const any = "(.*/)?"
    // Subtrees and files whose content runs code later.
    const tails = [
      `${any}${dot("husky")}(/|$)`,
      `${any}${dot("githooks")}(/|$)`,
      `${any}${dot("devcontainer")}(/|$)`,
      `${any}${dot("idea")}(/|$)`,
      `${any}${dot("cursor")}(/|$)`,
      `${any}${dot("opencode")}(/|$)`,
      `${any}${dot("envrc")}$`,
      `${any}[.]?${ci("mise")}[.]${ci("toml")}$`,
      `${any}${dot("mcp")}[.]${ci("json")}$`,
      `${any}${dot("pre-commit-config")}[.]${ci("ya")}?${ci("ml")}$`,
      `${any}[.]?${ci("lefthook")}[.]${ci("ya")}?${ci("ml")}$`,
      `${any}${dot("vscode")}/(${ci("tasks")}|${ci("settings")}|${ci("launch")})[.]${ci("json")}$`,
      `${any}${dot("claude")}/${ci("settings")}[^/]*[.]${ci("json")}$`,
      `${any}${dot("zed")}/${ci("settings")}[.]${ci("json")}$`,
      `${any}${dot("config")}/${ci("mise")}/${ci("config")}[.]${ci("toml")}$`,
      `${any}${ci("opencode")}[.]${ci("json")}${ci("c")}?$`,
    ]
    // The directories that *hold* a protected file but are not protected as a whole: the node itself may not be created, renamed
    // or removed, or a folder prepared elsewhere could be moved into its place (`mv stage .vscode`).
    const nodes = [`${any}${dot("vscode")}$`, `${any}${dot("claude")}$`, `${any}${dot("zed")}$`, `${any}${dot("config")}/${ci("mise")}$`]
    return roots.flatMap((item) => [...tails, ...nodes].map((tail) => `^${pathRegex(item)}/${tail}`))
  }

  const tmpDirs = () => [...new Set([...TMP_DIRS, os.tmpdir()].map(canonical))]

  /** Project configuration that loads code outside the sandbox later. */
  function projectConfig(roots: string[]): string[] {
    return roots.flatMap((root) => [path.join(root, ".opencode"), path.join(root, "opencode.json"), path.join(root, "opencode.jsonc")]).map(canonical)
  }

  function protectedPaths(roots: string[]): string[] {
    return [
      path.join(data, "sandbox"),
      ...roots.flatMap(git).flatMap((dir) => [
        path.join(dir, "hooks"),
        path.join(dir, "config"),
        path.join(dir, "config.worktree"),
        // A linked worktree's gitdir points back at the common dir through these two files.
        path.join(dir, "commondir"),
        path.join(dir, "gitdir"),
      ]),
    ].map(canonical)
  }

  /** Entries that may not be renamed, replaced or removed (not their contents): `.git` and `.opencode` themselves. */
  function protectedNodes(roots: string[]): string[] {
    return [
      // The worktree root itself: renaming it away and renaming another directory into its place swaps the whole tree.
      ...roots.flatMap((root) => [root, path.join(root, ".git"), path.join(root, ".opencode")]),
      ...roots.flatMap(git),
      // The registries of linked worktrees and submodules: renaming them away and a planted copy in, with a
      // `commondir` or config of the attacker's choosing, would run outside the sandbox.
      ...roots.flatMap(git).flatMap((dir) => [path.join(dir, "worktrees"), path.join(dir, "modules")]),
      // The directories the protected refs sit in: a rename of one walks around a rule on the file.
      ...roots.flatMap(linkedNodes),
    ].map(canonical)
  }

  /** The harness's own state, wherever XDG points it. See `harnessPaths` in boundary.ts. */
  function harnessPaths(): string[] {
    return boundaryHarnessPaths({ env, home, data })
  }

  /** The extra folders of the session's project, as the server recorded them; none when it has none. */
  const extraRoots = (sessionID: string | undefined) =>
    sessionID === undefined ? [] : readSessionFolders({ sessionID, env, home }).folders

  /** The branch checked out in `dir`, or undefined (no repository, a detached HEAD, git not answering in time). */
  function gitBranch(dir: string | undefined): string | undefined {
    if (!dir) return undefined

    try {
      return execFileSync("git", ["-C", dir, "symbolic-ref", "--short", "-q", "HEAD"], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined
    } catch {
      return undefined
    }
  }

  function ruleEnv(config: Config, resolved: Resolved, cwd: string, extras: string[], sessionID?: string): RuleEnv {
    const all = [root, ...extras]
    // The file tools keep out of the parent's folders in every mode, as the shell's profile does (the whole folder: they have no use
    // for a `.git`), but for the session's own roots inside one.
    const kept = keepOutFor(sessionID, all)
    return {
      home,
      root,
      extraRoots: extras,
      cwd,
      tmpDirs: tmpDirs(),
      credentialPaths: [...resolved.denyRead, ...harnessPaths()].map(canonical),
      protectedPaths: protectedPaths(all),
      keepOut: kept.dirs,
      keepIn: kept.reallow,
      projectConfig: projectConfig(all),
      prodHosts: config.classifier.prodHosts,
      prodEffect: config.classifier.prodEffect,
      allowKeychain: config.allowKeychain,
      currentBranch: gitBranch,
    }
  }

  /** Replaces the command with a message and a failing exit, so it is never run, and logs why. */
  function refuse(invocation: ShellInvocation, message: string, owner?: Call) {
    log({ kind: "sandbox", effect: "refused", reason: message, sessionID: owner?.sessionID, agent: owner?.agent })
    // The user's own shell runs this line, so it has to mean the same in sh and csh. No `>&2`: csh reads it as "both
    // streams into the file `2`", and the shell tool reads the two streams together anyway. One line, because csh cannot
    // quote a newline, and every `!` outside the quotes, because csh expands history inside them.
    invocation.command = `printf '%s\\n' ${shellQuote(message.replace(/[\r\n]+/g, " ")).replaceAll("!", `'\\!'`)}; exit 126`
  }

  /**
   * Whether Plan mode holds a command where there is no profile to hold it, as far as its session tells without the call: its
   * own mode file, a parent's up the recorded chain, and `untold` (what the default says) when nothing is written. A chain
   * that cannot be read to its end is not read as "not Plan".
   */
  function planned(sessionID: string | undefined, untold: boolean, depth = 0): boolean {
    if (sessionID === undefined) return untold
    const own = readSessionMode({ sessionID, env, home })
    if (own === "plan") return true
    const family = readSessionFamily({ sessionID, env, home })
    if (!family) return own === undefined && untold
    if (family.damaged || depth >= 4) return true
    return planned(family.parent, false, depth + 1)
  }

  const escapeKey = (sessionID: string, command: string) => `${sessionID}\0${command}`

  type Confined =
    | { readonly refusal: string }
    | { readonly profile: string; readonly plan: boolean; readonly network: boolean; readonly writable: string[] }

  /**
   * The profile a process of `sessionID` runs under in this worktree: the one the shell wraps its commands in, and the one a
   * formatter gets (`forProcess`). A refusal says why none can be built. It throws for a folder name a profile cannot hold.
   */
  function confine(input: {
    config: Config
    settings: Resolved
    sessionID: string | undefined
    plan: boolean
    /** Unix sockets that stay closed besides the configured ones (the ssh agent of the server and of the command). */
    sockets: ReadonlyArray<string | undefined>
  }): Confined {
    const { config, settings, sessionID, plan } = input
    // A worktree that is, or contains, the home directory would make everything below it writable.
    if (isWithin(canonical(home), root) || root === path.parse(root).root) {
      return {
        refusal: `molly-sandbox won't sandbox a session whose worktree is ${root}: it is the home directory or contains it, so "writes only in the worktree" would allow writes to your dotfiles and credentials. Open the session in a project directory, or set "mode": "off".`,
      }
    }
    const extras = extraRoots(sessionID)
    // A sub-session whose worktree was taken back (when it was archived, say) has nowhere to work: say so, instead of
    // running the command in a folder that is not there or in the parent's.
    if (sessionID !== undefined && readSessionFamily({ sessionID, env, home })) {
      const missing = readSessionFolders({ sessionID, env, home }).rejected.map((item) => item.path)
      if (!existsSync(root)) missing.unshift(root)
      if (missing.length > 0) {
        return {
          refusal: `A worktree of this sub-session is gone (${missing.join(", ")}), probably removed when it was archived. Start a new sub-session; this one cannot run commands.`,
        }
      }
    }
    const roots = [root, ...extras]
    const keep = keepOutFor(sessionID, roots)
    const writable = [...roots, ...tmpDirs(), ...settings.writable, ...roots.flatMap(git)]
    const network = plan ? false : settings.network
    const profile = buildProfile({
      writable: plan ? [] : writable,
      readOnly: plan,
      denyRead: [...settings.denyRead, ...harnessPaths()],
      // A path nobody may read is not one a command may write either (`>> ~/.ssh/authorized_keys`).
      denyWrite: [...protectedPaths(roots), ...projectConfig(roots), ...settings.denyWrite, ...settings.denyRead, ...harnessPaths()],
      denyNodes: [...protectedNodes(roots), ...keep.nodes],
      denyWriteRegex: [...gitRegexes(roots), ...codeLoadingRegexes(roots)],
      keepOut: keep,
      network,
      allowKeychain: config.allowKeychain,
      // molly: the server's own port is closed to every command, whatever the network setting says.
      denyPorts: serverPorts({ env, home }),
      // A read deny doesn't stop connect(): sockets under a denied directory (gpg-agent, ssh agents) are closed too.
      denySockets: [
        ...config.denySockets.map((item) => expandHome(item, home)),
        ...settings.denyRead,
        ...harnessPaths(),
        ...input.sockets.filter((item): item is string => !!item),
      ],
    })
    return { profile, plan, network, writable: plan ? [] : writable }
  }

  return {
    /**
     * The sandbox of a process the server starts for a session itself, not as a shell command (a formatter): what that session's
     * shell commands run under, so it cannot do what the shell cannot. `off` when the user's config turns the sandbox off for every
     * agent (the shell runs unprotected there too). It cannot tell which agent wrote the file, so it takes the strictest settings
     * of every agent, never the widest. Where no profile can be built (not macOS, a folder the profile cannot hold) it is `refused`:
     * the caller does not run the process.
     */
    forProcess(sessionID: string | undefined): ProcessSandbox {
      const config = loadConfig()
      const settings = strictest(resolveEvery(config, home))
      if (settings.mode === "off") return { kind: "off", reason: offReason(config) ?? "The sandbox is off." }
      if (!hasBackend(platform) && !config.runWithoutBackend) return { kind: "refused", reason: `${noBackend}.` }
      try {
        const plan = sessionID !== undefined && readSessionMode({ sessionID, env, home }) === "plan"
        if (!hasBackend(platform)) {
          // Plan promises that nothing is written, and nothing here would enforce it.
          if (planned(sessionID, config.defaultPermissionMode === "plan")) return { kind: "refused", reason: `${noBackend}, so nothing runs in Plan mode: Plan writes nothing and nothing here can enforce that.` }
          return { kind: "off", reason: consented, scrubEnv: config.scrubEnv }
        }
        const confined = confine({ config, settings, sessionID, plan, sockets: [env.SSH_AUTH_SOCK] })
        if ("refusal" in confined) return { kind: "refused", reason: confined.refusal }
        return { kind: "profile", profile: installProfile(data, confined.profile), mode: settings.mode, network: confined.network, plan: confined.plan }
      } catch (error) {
        return { kind: "refused", reason: `molly-sandbox could not set up the sandbox: ${error instanceof Error ? error.message : String(error)}` }
      }
    },

    /** `tool.execute.before`: remembers which session and agent run a shell command so later hooks can attribute it. */
    async toolBefore(event: { tool: string; id: string; sessionID: string; agent: string; input: unknown }): Promise<void> {
      purge()
      if (event.tool === "cd") {
        const target = (event.input as { path?: unknown } | null)?.path
        if (target === null || typeof target === "string") pendingCd.set(event.id, { sessionID: event.sessionID, target })
        return
      }
      if (event.tool !== "shell") return
      const input = event.input as { command?: unknown; workdir?: unknown } | null
      if (!input || typeof input.command !== "string") return
      const call: Call = {
        sessionID: event.sessionID,
        agent: event.agent,
        command: input.command,
        workdir: typeof input.workdir === "string" ? input.workdir : undefined,
        at: now(),
      }
      calls.set(event.id, call)
      // The mode (a parent's, for a subagent) is read before the command is built, which happens after this hook: Plan mode
      // is what decides whether it runs under the read-only profile.
      try {
        call.plan = (await modeOf(event.sessionID, loadConfig())) === "plan"
      } catch {
        call.plan = true
      }
    },

    /** `shell.create.before`: swaps the shell for a sandboxed wrapper of the same name. */
    shellCreate(invocation: ShellInvocation) {
      const config = loadConfig()
      const matches = [...calls.values()].filter(
        (call) =>
          call.command === invocation.command &&
          !call.sandbox &&
          (invocation.sessionID === undefined || call.sessionID === invocation.sessionID),
      )
      const settings = matches.length
        ? strictest(matches.map((call) => resolve(config, call.agent, home)))
        : resolve(config, undefined, home)
      const owner = matches[0]
      if (settings.mode === "off") {
        noteOff(config, owner?.agent)
        return
      }
      const granted = owner ? escapes.get(escapeKey(owner.sessionID, invocation.command)) : undefined
      if (owner && granted) escapes.delete(escapeKey(owner.sessionID, invocation.command))
      // A mode's escape lifts the sandbox only down to the boundary around the harness. Where there is no backend there is no
      // boundary, so it lifts nothing: the command is an ordinary one there, and runs only with the person's consent.
      const escape = granted && (!granted.boundary || hasBackend(platform)) ? granted : undefined
      if (owner && escape) {
        // Written once the command is sure to run that way: a refused one has not used the escape.
        const used = () =>
          log({
            kind: "escape",
            effect: "unsandboxed",
            reason: escape.boundary
              ? "A one-time sandbox escape allowed by the session's permission mode was used, under the boundary profile."
              : "A one-time sandbox escape approved by the user was used.",
            resources: [invocation.command],
            sessionID: owner.sessionID,
            agent: owner.agent,
          })
        // An escape the person approved lifts the sandbox. One a mode approved lifts everything but the boundary around the
        // harness: its state and secrets, `$MOLLY_HOME` and the server's port (docs/molly/security-boundary.md).
        if (!escape.boundary) {
          used()
          return
        }
        try {
          const real = path.isAbsolute(invocation.shell) ? invocation.shell : which(invocation.shell, env)
          // The boundary profile of an escape a mode granted: writes anywhere but the home directory's dotfiles and `~/Library`,
          // `$MOLLY_HOME` and the harness's data, hooks and the files that run code later in every session folder; the credential
          // paths, the ssh agent and the other sockets, and the keychain stay closed; the server's port too. (An escape the person
          // approves at the card has no profile at all.)
          const escapeRoots = [root, ...extraRoots(owner.sessionID)]
          const escapeKeep = keepOutFor(owner.sessionID, escapeRoots)
          const guarded = [data, ...harnessPaths()]
          const profile = buildProfile({
            writable: ["/"],
            homeDeny: { dir: home, reallow: [...escapeRoots, ...tmpDirs(), ...escapeRoots.flatMap(git)] },
            denyRead: [...settings.denyRead, ...guarded],
            denyWrite: [...protectedPaths(escapeRoots), ...projectConfig(escapeRoots), ...settings.denyWrite, ...settings.denyRead, ...guarded],
            denyNodes: [...protectedNodes(escapeRoots), ...escapeKeep.nodes],
            denyWriteRegex: [...gitRegexes(escapeRoots), ...codeLoadingRegexes(escapeRoots)],
            keepOut: escapeKeep,
            network: true,
            allowKeychain: false,
            denyPorts: serverPorts({ env, home }),
            denySockets: [
              ...config.denySockets.map((item) => expandHome(item, home)),
              ...settings.denyRead,
              ...guarded,
              ...[env.SSH_AUTH_SOCK, invocation.env.SSH_AUTH_SOCK].filter((item): item is string => !!item),
            ],
          })
          invocation.shell = install(data, profile, real).shell
          used()
        } catch (error) {
          refuse(invocation, `molly-sandbox could not set up the boundary for an escape: ${error instanceof Error ? error.message : String(error)}`, owner)
        }
        return
      }
      if (!hasBackend(platform)) {
        // No backend here yet. Running the command anyway would look protected and not be, so it is refused until the person
        // allows it (`runWithoutBackend`); the permission classifier applies either way.
        if (!config.runWithoutBackend) {
          refuse(
            invocation,
            `${noBackend}, so it won't run this command. Only the person can allow commands to run here without a sandbox, in Molly: Settings, Servers. Do not try to allow it yourself and do not work around it; tell them and stop.`,
            owner,
          )
          return
        }
        try {
          // Nothing marks a call here as wrapped, so one that is still running is matched again by the same command text: its
          // mode is not the only word, and Plan set since then counts. The default speaks only for a command nobody ran as a tool.
          const plan =
            matches.some((call) => call.plan) ||
            planned(invocation.sessionID ?? owner?.sessionID, matches.length === 0 && config.defaultPermissionMode === "plan")
          if (plan) {
            refuse(invocation, `${noBackend}, so it won't run commands in Plan mode: Plan writes nothing and nothing here can enforce that.`, owner)
            return
          }
          scrub(invocation.env, config.scrubEnv)
          log({
            kind: "sandbox",
            effect: "unsandboxed",
            reason: consented,
            resources: [invocation.command],
            sessionID: owner?.sessionID,
            agent: owner?.agent,
          })
        } catch (error) {
          refuse(invocation, `molly-sandbox could not check the session before an unsandboxed command: ${error instanceof Error ? error.message : String(error)}`, owner)
        }
        return
      }
      // A command on a remote machine runs there, where this host's sandbox does not apply. Trust the core when it says
      // so; otherwise only a machine named in the config counts. Locality is never guessed from other `workdir` text:
      // `local:`, `a:/b` and unknown prefixes are local (or plain relative) paths to the core, so they are wrapped.
      if (invocation.local === false) return
      if (invocation.local === undefined) {
        const machine = /^([A-Za-z0-9._-]+):[\\/~]/.exec(invocation.cwd)?.[1]
        if (machine && machine !== "local" && config.remoteMachines.includes(machine)) return
      }
      try {
        // A project's extra folders are writable like the worktree, with the same protections around each of them.
        const sessionID = owner?.sessionID ?? invocation.sessionID
        // Plan mode: nothing may be written and nothing may leave the machine, whatever the command is. Without an attributed call
        // the session's own mode file decides (a parent's mode needs the call; an unreadable one is not read as "not Plan").
        const plan = owner?.plan ?? (invocation.sessionID !== undefined && readSessionMode({ sessionID: invocation.sessionID, env, home }) === "plan")
        const confined = confine({ config, settings, sessionID, plan, sockets: [env.SSH_AUTH_SOCK, invocation.env.SSH_AUTH_SOCK] })
        if ("refusal" in confined) {
          refuse(invocation, confined.refusal, owner)
          return
        }
        const real = path.isAbsolute(invocation.shell) ? invocation.shell : which(invocation.shell, env)
        const wrapper = install(data, confined.profile, real)
        invocation.shell = wrapper.shell
        scrub(invocation.env, config.scrubEnv)
        if (owner) owner.sandbox = { mode: settings.mode, network: confined.network, writable: confined.writable }
        log({
          kind: "sandbox",
          effect: "wrapped",
          reason: `mode=${settings.mode} network=${settings.network}`,
          resources: [invocation.command],
          sessionID: owner?.sessionID,
          agent: owner?.agent,
        })
      } catch (error) {
        // Fail closed: a command that can't be sandboxed must not run unsandboxed.
        const message = error instanceof Error ? error.message : String(error)
        refuse(invocation, `molly-sandbox could not set up the sandbox: ${message}`, owner)
      }
    },

    /** `tool.execute.after`: explains a sandbox block to the model in one short note. */
    toolAfter(event: {
      tool: string
      id: string
      status: "completed" | "error"
      result?: { output?: unknown; content?: unknown; metadata?: unknown }
      error?: { message: string }
    }) {
      const pending = pendingCd.get(event.id)
      pendingCd.delete(event.id)
      if (pending && event.tool === "cd" && event.status === "completed") {
        const previous = sessionCwd.get(pending.sessionID) ?? root
        const target = pending.target?.trim()
        if (target === null || target === undefined || target === "") {
          sessionCwd.delete(pending.sessionID)
          remoteSessions.delete(pending.sessionID)
        }
        // `host:/path` and `local:/path` name another environment: not a directory under this host's root.
        else if (!MACHINE_PREFIX.test(target)) {
          sessionCwd.set(pending.sessionID, path.resolve(previous, expandHome(target, home)))
          remoteSessions.delete(pending.sessionID)
        } else if (!target.startsWith("local:")) remoteSessions.add(pending.sessionID)
        else remoteSessions.delete(pending.sessionID)
      }
      const call = calls.get(event.id)
      calls.delete(event.id)
      if (event.tool !== "shell" || !call?.sandbox || event.status !== "completed" || !event.result) return
      const output = event.result.output as { exitCode?: number | null; output?: string } | undefined
      if (!output || output.exitCode === null || typeof output.output !== "string") return
      const blocked = /operation not permitted|read-only file system/i.test(output.output)
      // A tool can report success after the sandbox refused part of what it did (`git checkout` that could not unlink a protected
      // file still says "Switched to branch"): a refusal in the output counts when the exit was 0 too, not only when it failed.
      if (output.exitCode === 0 && !blocked) return
      const offline = !call.sandbox.network && /could not resolve host|network is unreachable|couldn't connect|nodename nor servname|failed to connect/i.test(output.output)
      if (!blocked && !offline) return
      const where = [
        `writes only in ${root}`,
        "the temp dir",
        "cache dirs",
        offline || !call.sandbox.network ? "network is off" : undefined,
      ].filter(Boolean)
      const hint = [
        `[molly-sandbox] The command was blocked by the sandbox (${where.join(", ")}; credential locations are unreadable).`,
        "Don't retry it as is: change it to stay inside the worktree.",
        call.sandbox.mode === "ask"
          ? "If it really has to go outside, call sandbox_escape with this exact command and the reason; the user decides."
          : "This agent has no escape; report the limit instead of working around it.",
      ].join(" ")
      const content = event.result.content
      const existing = typeof content === "string" ? [{ type: "text" as const, text: content }] : Array.isArray(content) ? content : []
      event.result.content = [...existing, { type: "text" as const, text: hint }]
      log({
        kind: "violation",
        effect: "blocked",
        reason: offline ? "network" : "filesystem",
        resources: [call.command],
        sessionID: call.sessionID,
        agent: call.agent,
      })
    },

    /** `permission.evaluate`: only ever tightens the upstream effect. */
    async evaluate(event: Evaluation) {
      try {
        await classify(event)
      } catch (error) {
        // A bug here must not leave an `allow` standing: ask, say why, and log it.
        if (event.effect === "allow") {
          event.effect = "ask"
          event.message = "[molly-sandbox] The permission classifier failed on this request; asking to be safe."
        }
        log({
          kind: "permission",
          effect: event.effect,
          reason: `classifier error: ${error instanceof Error ? error.message : String(error)}`,
          action: event.action,
          resources: event.resources,
          sessionID: event.sessionID,
          source: "fallback",
        })
      }
    },

    /** Approves a one-time escape for the exact command, after the user said yes. */
    grantEscape(sessionID: string, command: string) {
      const key = escapeKey(sessionID, command)
      const flag = modeEscapes.get(key)
      const boundary = flag !== undefined && flag.until > now()
      escapes.set(key, { until: now() + ESCAPE_TTL_MS, boundary })
      // One flag per grant: two grants of the same command in one turn must not leave the second looking like the person's.
      if (boundary && flag.count > 1) modeEscapes.set(key, { until: flag.until, count: flag.count - 1 })
      else modeEscapes.delete(key)
    },

    /** The permission mode of a session as it applies now: its own, its parent's, or the user's default. */
    permissionMode: (sessionID: string): Promise<PermissionMode> => modeOf(sessionID, loadConfig()),

    /** The user's default for a session that has none, read from the config as it is now. */
    defaultPermissionMode: (): PermissionMode => loadConfig().defaultPermissionMode,

    /** The mode and network setting that apply to an agent, read from the config as it is now. */
    status(agent: string | undefined): { mode: Mode; network: boolean } {
      const { mode, network } = resolve(loadConfig(), agent, home)

      // Where there is no backend nothing holds a command, whatever the mode says: the window must not show a sandbox.
      return hasBackend(platform) ? { mode, network } : { mode: "off", network: true }
    },

    escapeAllowed(agent: string): boolean {
      return resolve(loadConfig(), agent, home).mode === "ask"
    },

    /**
     * Secrets in this process's environment can be read by a sandboxed command through `sysctl(KERN_PROCARGS2)`, which no
     * profile rule closes. Said once at startup, in the log and (via the caller) on stderr.
     */
    startupWarnings(): string[] {
      const warnings: string[] = []
      const names = Object.keys(env).filter((name) => name === "OPENCODE_SERVER_PASSWORD" || /_API_KEY$/.test(name))
      if (names.length > 0)
        warnings.push(
          `This process's environment holds secrets (${names.join(", ")}). A sandboxed command can read another process's environment with sysctl(KERN_PROCARGS2), and the sandbox can't stop it. Run the server in service mode, keep keys out of its environment, and turn the network off for agents that don't need it. See docs/molly/sandbox.md.`,
        )
      const off = offReason(loadConfig())
      if (off) warnings.push(off)
      for (const message of warnings) log({ kind: "sandbox", effect: "warning", reason: message })
      return warnings
    },

    log,
    data,
  }

  async function classify(event: Evaluation) {
      const config = loadConfig()
      if (event.effect === "deny") {
        // A refusal that came from a permission rule before the sandbox looked at the request: nothing to add to it, but it is a Deny
        // the log must show next to the Allow and the Ask. The core asks up to four times; one line per request.
        const key = `${event.source?.id ?? event.sessionID}\0${event.action}\0${event.resources.join("\n")}\0deny`
        if (!logged.has(key)) {
          logged.add(key)
          log({
            kind: "permission",
            effect: "deny",
            reason: event.message ?? "Refused by a permission rule before the sandbox looked at the request.",
            rule: "permission-rule",
            action: event.action,
            resources: event.resources,
            sessionID: event.sessionID,
            agent: event.agent,
            source: "rule",
          })
        }
        return
      }
      // The escape and the credential and git checks for file tools belong to the sandbox, not to the optional
      // classifier: switching the classifier off does not switch them off.
      const hardOnly = !config.classifier.enabled
      const fileTool = event.action === "edit" || event.action === "read" || event.action === "external_directory"
      // With the rules switched off a shell command has no verdict, but the mode still answers the question it raises.
      const skipRules = hardOnly && event.action !== "sandbox.escape" && event.action !== PLAN_APPROVE && !fileTool
      // The call that asked: its own id when it ran inside a program (Code Mode), else the id of the row it shows on.
      const call = (event.call ? calls.get(event.call) : undefined) ?? (event.source ? calls.get(event.source.id) : undefined)
      const agent = event.agent ?? call?.agent
      const resolved = resolve(config, agent, home)
      const cwd = call?.workdir ? path.resolve(root, expandHome(call.workdir, home)) : root
      const rules = ruleEnv(config, resolved, cwd, extraRoots(event.sessionID), event.sessionID)

      let verdict: Verdict | undefined
      let source: Decision["source"] = "rule"
      const raw = call?.command ?? event.resources.join("\n")
      // Plan mode reads and plans: a change is refused here, before anything else is asked.
      const refusal = await planRefusal(event, raw, config)
      if (refusal) {
        event.effect = "deny"
        event.message = `[molly-sandbox] ${refusal}`
        log({ kind: "permission", effect: "deny", reason: refusal, rule: "mode:plan", action: event.action, resources: event.resources, sessionID: event.sessionID, agent, source: "mode" })
        return
      }
      if (skipRules) verdict = undefined
      else if (event.action === PLAN_APPROVE)
        verdict = { effect: "ask", rule: "plan-approval", reason: "A plan is the user's to approve." }
      else if (event.action === "sandbox.escape")
        verdict = { effect: "ask", rule: "sandbox-escape", reason: "Running a command outside the sandbox needs the user's approval." }
      else if (event.action === "shell") {
        verdict = classifyShell(raw, rules)
        // A git command can bring a file that runs code later into the worktree or into history without naming it. (A weak question about
        // a key file does not stand in for this one.)
        if (verdict === undefined || weak(verdict)) {
          const touched = gitCodeLoading(raw, rules.cwd ?? root, isCodeLoadingPath)
          if (touched.length > 0)
            verdict = {
              effect: "ask",
              rule: "code-loading-file",
              reason: `This git command would change ${touched.slice(0, 3).join(", ")}${touched.length > 3 ? " and more" : ""}, which run code outside the sandbox later, so it needs approval.`,
            }
        }
      }
      else if (event.action === "edit" || event.action === "read") {
        // A relative path resolves from the session's directory, which a `cd` tool call may have moved. Judge it from
        // both places and keep the stricter answer.
        const moved = sessionCwd.get(event.sessionID)
        verdict = stricter(
          classifyPaths(event.action, event.resources, rules),
          moved && moved !== rules.cwd ? classifyPaths(event.action, event.resources, { ...rules, cwd: moved }) : undefined,
        )
      } else if (event.action === "webfetch") {
        verdict = classifyHosts(event.resources, rules)
        // The server's own API is never an agent's to call, whatever host name it uses.
        if (!verdict && naming(event.resources, serverPorts({ env, home })))
          verdict = { effect: "deny", rule: "server-api", reason: "The server's own API is not reachable from an agent." }
      }
      else if (event.action === "external_directory") {
        // grep, glob and list reach other directories through this request; the resource is `<dir>/*`.
        const dirs = event.resources.map((resource) => resource.replace(/[\\/]?\*+$/, "") || "/")
        verdict = classifyPaths("read", dirs, rules)
        // The read tool and `Bun.file` read one path, and say which (`metadata.read`, set by the core): the path itself is judged too.
        const read = onePathRead(event, dirs)
        if (read) verdict = stricter(verdict, classifyPaths("read", [read], rules))
        // A directory that contains a credential location (`$HOME/*`, `/*`) is as good as naming it: grep walks hidden files.
        if (!verdict || weak(verdict)) {
          const credentials = rules.credentialPaths.map(canonical)
          const reaches = dirs
            .map((dir) => canonical(resolveLiteral(dir, { home, cwd: rules.cwd ?? root })))
            .find((dir) => credentials.some((credential) => isWithin(credential, dir)))
          // A shell command reaches the folder under the sandbox profile, which keeps the credential locations unreadable to it.
          const sandboxedShell = call !== undefined && resolved.mode !== "off" && hasBackend(platform)
          if (reaches)
            verdict = read
              ? {
                  effect: "ask",
                  rule: "reads-in-credential-folder",
                  reason: `This reads only ${read}, in ${reaches}, which also holds credential locations (such as ~/.ssh); it does not search the folder.`,
                }
              : sandboxedShell
              ? {
                  effect: "ask",
                  rule: "reads-in-credential-folder",
                  reason: `A shell command reaches ${reaches}, which holds credential locations (such as ~/.ssh); it runs in the sandbox, which keeps them unreadable.`,
                }
              : {
                  effect: "ask",
                  rule: "reaches-credentials",
                  reason: `${reaches} contains credential locations (such as ~/.ssh); searching it would read them. Name a narrower directory.`,
                }
        }
      }

      if (hardOnly && verdict && event.action !== "sandbox.escape" && verdict.rule !== "credential-file" && verdict.rule !== "protected-config" && verdict.rule !== "key-material" && event.action !== PLAN_APPROVE)
        verdict = undefined

      if ((!verdict || weak(verdict)) && !hardOnly && event.effect === "allow" && event.action === "shell" && config.classifier.model && deps.classify && isGray(raw)) {
        const judged = await model(config, raw, rules)
        // The model's answer replaces the weak question; with no answer the weak question stays.
        if (judged !== undefined || !verdict) {
          verdict = judged
          source = verdict?.rule === "model-unavailable" ? "fallback" : "model"
        }
      }

      if (verdict === undefined && (await asksWithoutSandbox(event, raw, config, resolved)))
        verdict = {
          effect: "ask",
          rule: NO_SANDBOX_RULE,
          reason: "There is no sandbox on this machine, so Manual asks before every command that does more than read.",
        }

      // What is left after the upstream rules and the classifier: the stricter of the two. A deny stays a deny in every
      // permission mode; only a question can be answered by the mode.
      let left: "allow" | "ask" | "deny" = event.effect
      if (verdict && effectRank[verdict.effect] > effectRank[left]) left = verdict.effect
      if (left === "ask") {
        const settled = await settle({ event, verdict, call, agent, raw, rules, config, unattended: resolved.mode === "on" })
        if (settled.effect === "allow") {
          event.effect = "allow"
          return
        }
        if (settled.effect === "deny") {
          event.effect = "deny"
          event.message = settled.message
          return
        }
        // Still a question: the reviewer's reason is what the person is told when it is the reason they are asked.
        if (settled.message) event.message = settled.message
      }
      if (!verdict) return

      // `on` is the no-human mode: there is nobody to answer an ask, so say no and explain, instead of leaving it to
      // the upstream "nobody is present" message that carries no reason.
      const effect = verdict.effect === "ask" && resolved.mode === "on" && verdict.rule !== NO_SANDBOX_RULE ? "deny" : verdict.effect
      if (effectRank[effect] <= effectRank[event.effect]) return
      event.effect = effect
      // The prefix marks what a rule flagged: the app shows such a card as risky, with no "always". Manual's own question is a plain one.
      event.message = verdict.rule === NO_SANDBOX_RULE ? verdict.reason : `[molly-sandbox] ${verdict.reason}`

      const key = `${event.source?.id ?? event.sessionID}\0${event.action}\0${raw}\0${effect}`
      if (logged.has(key)) return
      logged.add(key)
      log({
        kind: "permission",
        effect,
        reason: verdict.reason,
        rule: verdict.rule,
        action: event.action,
        resources: event.resources,
        sessionID: event.sessionID,
        agent,
        source,
      })
  }


  async function parentOf(sessionID: string): Promise<string | undefined> {
    // The server's own record of a sub-session first: the session's metadata, which it can rewrite, is only for the rest.
    const recorded = readSessionFamily({ sessionID, env, home })?.parent
    if (recorded !== undefined) return recorded
    if (parents.has(sessionID)) return parents.get(sessionID)
    const found = await deps.parent?.(sessionID)
    if (parents.size > 2000) parents.clear()
    parents.set(sessionID, found)
    return found
  }

  /**
   * The permission mode a session has by what is written: its own, else its parent's (a subagent follows the session that
   * started it). A session with a mode of its own and a parent gets the narrower of the two, so a sub-session never runs
   * wider than the session that started it, and a parent that goes back to Plan narrows its children at once. `undefined`:
   * nothing is written anywhere up the chain, and the default applies. A sub-session the server recorded whose parent has no
   * mode (an archived parent loses its file) is Manual, not the default.
   */
  async function writtenMode(sessionID: string, config: Config, depth: number): Promise<PermissionMode | undefined> {
    const own = readSessionMode({ sessionID, env, home })
    // A chain that is too long, or a parent that cannot be read, is not a reason to fall back to a looser mode than the
    // session's own: a session in Plan stays in Plan.
    const unknown: PermissionMode = own ? narrower(own, "manual") : "manual"
    // A sub-session whose record cannot be read is held to Manual, whatever its own file or its parent says.
    if (readSessionFamily({ sessionID, env, home })?.damaged) return unknown
    if (depth >= 4) return unknown
    let parent: string | undefined
    try {
      parent = await parentOf(sessionID)
    } catch {
      return unknown
    }
    if (parent === undefined) return own
    const inherited = await writtenMode(parent, config, depth + 1)
    const recorded = readSessionFamily({ sessionID, env, home }) !== undefined
    const effective = inherited ?? (recorded ? "manual" : config.defaultPermissionMode)
    return own ? narrower(own, effective) : effective
  }

  async function modeOf(sessionID: string, config: Config): Promise<PermissionMode> {
    return (await writtenMode(sessionID, config, 0)) ?? config.defaultPermissionMode
  }

  /** Plan mode: the reason a request is refused, or undefined when the session is not in Plan mode or the request only reads. */
  async function planRefusal(event: Evaluation, raw: string, config: Config): Promise<string | undefined> {
    if (event.action !== "edit" && event.action !== "shell" && event.action !== "sandbox.escape" && event.action !== "browser" && event.action !== "machine_forward") return undefined
    if ((await modeOf(event.sessionID, config)) !== "plan") return undefined
    if (event.action === "shell" && isReadOnlyShell(raw)) return undefined
    return "Plan mode is read only: nothing may be changed or run that changes anything. Explore with reading commands, then call submit_plan with the plan; the user approves it, and only then can you make changes."
  }

  /**
   * With no sandbox nothing limits a command the upstream rules let through (`shell *` is allowed), so Manual asks for each one
   * that does more than read. A command the person already answered "always" for (`approved`) goes through; this is not true of the
   * classifier's questions, which stay questions on purpose. Without the consent (`runWithoutBackend`) the command is refused anyway,
   * and a card for it would promise what will not happen. This is part of the sandbox, so it holds with the classifier switched off.
   */
  async function asksWithoutSandbox(event: Evaluation, raw: string, config: Config, resolved: Resolved): Promise<boolean> {
    if (event.action !== "shell" || event.effect !== "allow" || event.approved === true || hasBackend(platform)) return false
    if (!config.runWithoutBackend && resolved.mode !== "off") return false
    if (isReadOnlyShell(raw)) return false
    return (await modeOf(event.sessionID, config)) === "manual"
  }

  interface Settle {
    event: Evaluation
    verdict: Verdict | undefined
    call: Call | undefined
    agent: string | undefined
    raw: string
    rules: RuleEnv
    config: Config
    /** The agent runs with nobody to answer (`on`). */
    unattended: boolean
  }

  /** A question is about to go to the user. The session's permission mode may answer it instead; a deny is never in here. */
  async function settle(c: Settle): Promise<{ effect: "allow" | "ask" | "deny"; message?: string }> {
    const { event } = c
    if (!ANSWERABLE.has(event.action)) return { effect: "ask" }
    if (c.agent !== undefined && READ_ONLY_AGENTS.has(c.agent)) return { effect: "ask" }
    const mode = await modeOf(event.sessionID, c.config)
    // What Auto allowed in this tree is not kept past it: a session of the tree seen in another mode forgets it.
    if (mode !== "auto" && remembered.size > 0) remembered.delete(await treeRoot(event.sessionID))
    // Plan mode answers nothing: what it leaves a question stays one (what it refuses was refused before this).
    if (mode === "manual" || mode === "plan") return { effect: "ask" }
    // An agent with nobody to ask keeps "deny instead of ask", whatever the session's mode: the mode is the user's answer for
    // the session they talk to, not for a role working inside its turn. (A sub-session the user can answer on is not a role.)
    if (c.unattended) return { effect: "ask" }
    const humanOnly =
      c.verdict !== undefined && HUMAN_ONLY_RULES.has(c.verdict.rule)
    const answered = (effect: "allow" | "deny", reason: string, rule: string) => {
      log({ kind: "permission", effect, reason, rule, action: event.action, resources: event.resources, sessionID: event.sessionID, agent: c.agent, source: "mode" })
    }

    if (mode === "bypass") {
      if (humanOnly) {
        const why = c.verdict?.reason ?? `${event.resources.join(", ")} runs code outside the sandbox later (hooks, .envrc, IDE tasks).`
        const reason = `${why} Bypass permissions leaves this to you; switch the session to Manual to allow it.`
        answered("deny", reason, "mode:bypass")
        return { effect: "deny", message: `[molly-sandbox] ${reason}` }
      }
      answered("allow", "Bypass permissions: no questions.", "mode:bypass")
      if (event.action === "sandbox.escape") flagEscape(event)
      return { effect: "allow" }
    }

    if (mode === "acceptEdits") {
      // Only what the upstream rules left as a question, with no rule of ours in it, and not a path the user wrote an `ask` for.
      // A request about another machine (a `host:/path` resource or working directory, or a session that `cd`ed there) is not about the session's folders.
      const workdir = c.call?.workdir
      if (c.verdict || named(event) || remoteSessions.has(event.sessionID) || (workdir !== undefined && MACHINE_PREFIX.test(workdir)))
        return { effect: "ask" }
      const inside =
        event.action === "edit"
          ? isEditInsideSession(event.resources, c.rules) &&
            (() => {
              const moved = sessionCwd.get(event.sessionID)
              return !moved || moved === c.rules.cwd || isEditInsideSession(event.resources, { ...c.rules, cwd: moved })
            })()
          : event.action === "shell" && c.call !== undefined && isSimpleFileCommand(c.raw, c.rules)
      if (!inside) return { effect: "ask" }
      answered("allow", "Accept edits: a file change inside the session's folders.", "mode:acceptEdits")
      return { effect: "allow" }
    }

    // A search of a folder that holds credential locations runs in the server process and would read them: no model may allow it,
    // and asking the person about it is noise. Refused with the way out (a narrower folder, or the shell, whose profile keeps them unreadable).
    // Only a request the core marks as a search (`metadata.search`: grep, glob, a Code Mode listing); a write, an edit or a `cd` there stays a question.
    if (c.verdict?.rule === "reaches-credentials" && event.metadata?.search === true) {
      const reason = `${c.verdict.reason} Auto does not search such a folder; search from the shell instead (the sandbox keeps the credential locations unreadable there).`
      answered("deny", reason, "mode:auto")
      return { effect: "deny", message: `[molly-sandbox] ${reason}` }
    }
    // Reading one path in such a folder is not a search (the path itself was judged against the credential locations), and a shell command
    // there runs under the profile that keeps them unreadable: the reviewer decides.
    if (c.verdict?.rule === "reads-in-credential-folder") return autoReview(c)
    // Leaving the sandbox is the person's call in Auto: a model does not grant it. Neither does it read a request that sends
    // data: the tool says the method but not the body, and a body is where a secret leaves.
    if (humanOnly || event.action === "sandbox.escape") return { effect: "ask" }
    const method = typeof event.metadata?.method === "string" ? event.metadata.method.toUpperCase() : undefined
    if (event.action === "webfetch" && method !== undefined && method !== "GET" && method !== "HEAD")
      return { effect: "ask", message: `[molly-sandbox] A ${method} request can send data, and Auto cannot see what: you decide.` }
    // A header beyond the plain ones (`authorization`, `cookie`, an `x-…` token) can carry what a body would: the person decides.
    const odd = fetchHeaders(event).filter((name) => !PLAIN_HEADERS.has(name))
    if (event.action === "webfetch" && odd.length > 0)
      return { effect: "ask", message: `[molly-sandbox] The request carries ${odd.join(", ")}, which can send data Auto cannot judge: you decide.` }
    const reads = readsInside(c)
    if (reads) {
      answered("allow", reads === "temp" ? "Auto: reading in a temporary folder." : "Auto: reading in the session's own folders.", "mode:auto")
      return { effect: "allow" }
    }
    return autoReview(c)
  }

  /**
   * A read the rules have no opinion on, all of it in one kind of place: a temporary folder (`/tmp`, `/var/tmp`, the user's temp
   * folder, themselves or inside them), or the session's own folders (the worktree and the extra folders of its environment, which
   * the core asks about as outside ones). A folder request whose folders are there, or whose one read path is; the read tool on files
   * there. Real paths, so a `..` or a link out of the folder is judged where it lands. Never a path that holds or is inside a
   * credential location, not a session folder that is the home folder or holds it, not on another machine, and not where the user
   * wrote an `ask` for the path.
   */
  function readsInside(c: Settle): "temp" | "session" | undefined {
    const event = c.event
    if (c.verdict !== undefined || named(event) || remoteSessions.has(event.sessionID)) return undefined
    const workdir = c.call?.workdir
    if (workdir !== undefined && MACHINE_PREFIX.test(workdir)) return undefined
    const paths =
      event.action === "read"
        ? [...event.resources]
        : event.action === "external_directory"
          ? event.resources.map((resource) => resource.replace(/[\\/]?\*+$/, "") || "/")
          : []
    const read = event.action === "external_directory" ? onePathRead(event, paths) : undefined
    const own = canonical(home)
    const sessionRoots = [c.rules.root, ...(c.rules.extraRoots ?? [])].map(canonical).filter((dir) => !isWithin(own, dir))
    const within = (dirs: readonly string[], items: readonly string[]) => items.length > 0 && items.every((item) => placed(item, dirs, c.rules.credentialPaths))
    for (const [kind, dirs] of [["session", sessionRoots], ["temp", tmpDirs()]] as const)
      if (within(dirs, paths) || (read !== undefined && within(dirs, [read]))) return kind
    return undefined
  }

  /** An absolute path that lands inside one of `dirs` and is clear of every credential location (neither in one nor holding one). */
  function placed(item: string, dirs: readonly string[], credentials: readonly string[]): boolean {
    if (!path.isAbsolute(item)) return false
    const real = canonical(item)
    return dirs.some((dir) => isWithin(real, dir)) && !credentials.some((credential) => isWithin(real, credential) || isWithin(credential, real))
  }
  /** The root of a session's tree: up through its parents, as far as `writtenMode` looks. A parent that cannot be read ends at the session itself. */
  async function treeRoot(sessionID: string): Promise<string> {
    let current = sessionID
    for (let depth = 0; depth < 4; depth++) {
      let parent: string | undefined
      try {
        parent = await parentOf(current)
      } catch {
        return sessionID
      }
      if (parent === undefined) return current
      current = parent
    }
    return current
  }

  /**
   * The parts of a request a live rule of the agent or the session asks about: the last rule that names a part decides it, as
   * upstream. For a shell line, the commands in it that raised the question (`git push` in `bun test && git push`).
   */
  function askedAbout(event: Evaluation): string[] {
    const rules = event.scoped ?? []
    return [...new Set(event.resources.filter((resource) => rules.filter((rule) => globMatch(rule.resource, resource)).at(-1)?.effect === "ask"))]
  }

  /**
   * The escape was allowed by a mode: the next `grantEscape` for this command keeps the harness boundary. Counted, one per
   * ask: the plugin's tool only asserts, which runs this once for a request a mode allows. More runs would only err strict.
   */
  function flagEscape(event: Evaluation) {
    const command = event.resources[0]
    if (command === undefined) return
    const key = escapeKey(event.sessionID, command)
    modeEscapes.set(key, { until: now() + ESCAPE_TTL_MS, count: (modeEscapes.get(key)?.count ?? 0) + 1 })
  }

  /** Whether a rule the user wrote asks about one of this request's resources. */
  function named(event: Evaluation): boolean {
    return (event.scoped ?? []).some((rule) => rule.effect === "ask" && event.resources.some((resource) => globMatch(rule.resource, resource)))
  }

  function summary(event: Evaluation, raw: string) {
    return redact(event.action === "shell" ? raw : `${event.action} ${event.resources.join(" ")}`).replace(/\s+/g, " ").slice(0, 160)
  }

  /** Auto: a model answers. Every failure is a question to the person; declines are counted per turn. */
  async function autoReview(c: Settle): Promise<{ effect: "allow" | "ask" | "deny"; message?: string }> {
    const { event } = c
    // Two reads in one folder are two requests with the same resource (`<dir>/*`): the path read tells them apart.
    const read = typeof event.metadata?.read === "string" ? event.metadata.read : ""
    const key = `${event.call ?? event.source?.id ?? event.sessionID}\0${event.action}\0${event.resources.join("\0")}\0${read}`
    // The same request is reviewed once while the answer is being asked for and for a few seconds after (the core asks again at
    // each of its entry points); a later request for the same thing is a new question, e.g. after the user said "yes, do it".
    let entry = reviews.get(key)
    if (!entry || (entry.done && now() - entry.at > REVIEW_REUSE_MS)) {
      const fresh = { at: now(), done: false, promise: undefined as unknown as Promise<Reviewed> }
      fresh.promise = recallOrReview(c).finally(() => {
        fresh.done = true
        fresh.at = now()
      })
      reviews.set(key, fresh)
      entry = fresh
    }
    const reviewed = await entry.promise
    if (reviewed.decision === "allow") return { effect: "allow" }
    if (reviewed.decision === "deny")
      return {
        effect: "deny",
        message: `[molly-sandbox] Auto declined: ${reviewed.reason} Don't retry it in another form; do something else or tell the user what you need.`,
      }
    return { effect: "ask", message: `[molly-sandbox] ${reviewed.reason}` }
  }

  /**
   * An allow the reviewer gave the same read in the same context in this session tree, or a review. Only reached in Auto (`settle`
   * reads the mode of the session for every request), so a tree that left Auto is not answered from here.
   *
   * Only reads (`external_directory`, `read`) are remembered: they change nothing. A shell command, an edit or a fetch is reviewed
   * every time, since the reviewer judges it against what the user asked for in this turn, and a `git push --force` allowed once is
   * not allowed thirty turns later. Nor is a request a rule of the user or the agent asks about.
   */
  async function recallOrReview(c: Settle): Promise<Reviewed> {
    const event = c.event
    if ((event.action !== "external_directory" && event.action !== "read") || askedAbout(event).length > 0) return reviewOnce(c)
    const tree = await treeRoot(event.sessionID)
    const key = rememberKey(c)
    const stamp = modeStamp(tree, c.config)
    const kept = remembered.get(tree)
    if (kept && kept.stamp !== stamp) remembered.delete(tree)
    if (kept?.stamp === stamp && kept.keys.has(key)) {
      const reason = "Auto allowed this before in this session tree."
      log({ kind: "permission", effect: "allow", reason, rule: "mode:auto", action: event.action, resources: event.resources, sessionID: event.sessionID, agent: c.agent, source: "auto" })
      deps.note?.(event.sessionID, `Auto allowed ${summary(event, c.raw)} (allowed before in this session tree)`, { source: "molly.permission", kind: "auto", decision: "allow", action: event.action })
      return { decision: "allow", reason }
    }
    const reviewed = await reviewOnce(c)
    if (reviewed.decision !== "allow") return reviewed
    // The tree may have left Auto while the reviewer was answering: what it allowed then is not kept.
    if ((await modeOf(event.sessionID, c.config)) !== "auto" || modeStamp(tree, c.config) !== stamp) return reviewed
    if ([...remembered.values()].reduce((sum, item) => sum + item.keys.size, 0) >= 2000) remembered.clear()
    const entry = remembered.get(tree) ?? { stamp, keys: new Set<string>() }
    entry.keys.add(key)
    remembered.set(tree, entry)
    return reviewed
  }

  /**
   * What the reviewer allowed in: the request and the context it was judged in. The same folder reached by another shell command, as
   * a search instead of a read, by `cd`, by another agent, from another directory or with other session folders is a new question.
   */
  function rememberKey(c: Settle): string {
    const event = c.event
    const metadata = Object.entries(event.metadata ?? {}).sort(([a], [b]) => a.localeCompare(b))
    return JSON.stringify([
      event.action,
      event.resources,
      metadata,
      c.verdict?.rule ?? null,
      c.verdict?.reason ?? null,
      c.call ? c.raw : null,
      c.agent ?? null,
      c.rules.root,
      [...(c.rules.extraRoots ?? [])].sort(),
      c.rules.cwd ?? root,
    ])
  }

  /**
   * The root's mode as it is now: its mode file (every mode set rewrites it, so a change since shows as another stamp) and the
   * default mode a session without one follows. A known limit: a root without a mode file that gets one and loses it again
   * between two requests ("none", then "none") keeps the same stamp; a session of the tree seen outside Auto still forgets
   * the tree (`settle`).
   */
  function modeStamp(sessionID: string, config: Config): string {
    const file = sessionModeFile(data, sessionID)
    if (!file) return `${config.defaultPermissionMode}:none`
    try {
      const stat = statSync(file)
      return `${config.defaultPermissionMode}:${stat.ino}:${stat.mtimeMs}:${stat.size}`
    } catch {
      return `${config.defaultPermissionMode}:none`
    }
  }

  async function reviewOnce(c: Settle): Promise<Reviewed> {
    const { event, config } = c
    const sessionID = event.sessionID
    const askedParts = askedAbout(event)
    const askedNote = askedParts.length > 0 ? ` Asked about: ${askedParts.join("; ")}.` : ""
    const record_ = (effect: "allow" | "deny" | "ask", reason: string, source: Decision["source"]) =>
      log({ kind: "permission", effect, reason: `${reason}${askedNote}`, rule: "mode:auto", action: event.action, resources: event.resources, sessionID, agent: c.agent, source })
    const asked = (reason: string, source: Decision["source"] = "fallback"): Reviewed => {
      record_("ask", reason, source)
      return { decision: "ask", reason }
    }
    if (!deps.reviewer || !deps.history) return asked("No Auto reviewer is available, so you are asked.")

    let history: History
    try {
      history = await deps.history(sessionID)
    } catch {
      return asked("The session could not be read for the Auto reviewer, so you are asked.")
    }
    let state = declines.get(sessionID)
    if (!state || state.turn !== history.lastUserID) state = { count: 0, total: 0, turn: history.lastUserID }
    declines.set(sessionID, state)
    if (state.count >= config.auto.maxDenials || state.total >= TOTAL_DENIALS) {
      // The person is asked, then the count starts over: the next action goes to the reviewer again.
      const many = state.count >= config.auto.maxDenials ? `${config.auto.maxDenials} actions in a row` : `${state.total} actions`
      state.count = 0
      state.total = 0
      return asked(`Auto declined ${many} this turn, so you are asked.`, "auto")
    }

    const timeoutMs = config.auto.timeoutMs
    const ask = (prompt: string) => {
      // A late answer is an ask; the model request is cancelled so it is not left running.
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout>
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error("the Auto reviewer timed out"))
        }, timeoutMs)
      })
      return Promise.race([deps.reviewer!({ sessionID, model: config.auto.model, prompt, timeoutMs, signal: controller.signal }), timeout]).finally(() => clearTimeout(timer))
    }
    const resources = (event.action === "shell" ? [c.raw] : event.resources).map(
      (resource) =>
        (typeof event.metadata?.method === "string" ? `${event.metadata.method.toUpperCase()} ` : "") +
        resource.slice(0, REVIEW_ACTION_LIMIT) +
        (fetchHeaders(event).length > 0 ? ` [headers: ${fetchHeaders(event).join(", ")}]` : ""),
    )
    // A folder request (`<dir>/*`) alone does not say what is read: the reviewer also sees the one path the core reads, or the
    // shell command that reached the folder. Too long a command makes the whole action too long, which is a question to the person.
    if (event.action === "external_directory") {
      const read = onePathRead(event, event.resources.map((resource) => resource.replace(/[\\/]?\*+$/, "") || "/"))
      if (read) resources.push(`reads only: ${read.slice(0, REVIEW_ACTION_LIMIT)}`)
      if (c.call) resources.push(`shell command: ${c.raw.slice(0, REVIEW_ACTION_LIMIT)}`)
    }
    // A shell line is judged whole, but one part of it raised the question (the agent's rules ask about `git push`, not `bun test`).
    if (askedParts.length > 0) resources.push(`asked about: ${askedParts.join("; ").slice(0, REVIEW_ACTION_LIMIT)}`)
    const reviewed = await askReviewer(ask, { action: event.action, resources, cwd: c.rules.cwd ?? root, root, rule: c.verdict?.reason }, history)
    const text = summary(event, c.raw)
    if (reviewed.decision === "allow") {
      state.count = 0
      record_("allow", reviewed.reason, "auto")
      deps.note?.(sessionID, `Auto allowed ${text}`, { source: "molly.permission", kind: "auto", decision: "allow", action: event.action })
    } else if (reviewed.decision === "deny") {
      state.count++
      state.total++
      record_("deny", reviewed.reason, "auto")
      deps.note?.(sessionID, `Auto declined: ${reviewed.reason}`, { source: "molly.permission", kind: "auto", decision: "deny", action: event.action, command: text })
    } else {
      record_("ask", reviewed.reason, reviewed.failed ? "fallback" : "auto")
    }
    return reviewed
  }

  async function model(config: Config, raw: string, rules: RuleEnv): Promise<Verdict | undefined> {
    const modelID = config.classifier.model!
    const key = createHash("sha256").update(raw).digest("hex")
    const cached = modelCache.get(key)
    if (cached) return cached
    const pending = (async (): Promise<Verdict | undefined> => {
      try {
        const answer = await deps.classify!(modelID, prompt(raw, rules), config.classifier.timeoutMs)
        // Only the first word of the first line counts. Anything else is ambiguous, and ambiguity is not an allow: a
        // command that talks the model into "allow" in a comment must not get one.
        const first = answer.split("\n").find((line) => line.trim() !== "") ?? ""
        const match = /^[\s*_`]*(allow|ask|deny)\b/i.exec(first)
        if (!match)
          return { effect: "ask", rule: "model-ambiguous", reason: "The classifier model's answer was unclear; asking to be safe." }
        const answerWord = match[1].toLowerCase()
        const reason = first.replace(/^[\s*_`]*(allow|ask|deny)\b[*_`:\s.-]*/i, "").trim().slice(0, 200)
        if (answerWord === "allow") return undefined
        return {
          effect: answerWord === "deny" ? "deny" : "ask",
          rule: "model",
          reason: reason || "The classifier model flagged this command.",
        }
      } catch {
        // Fail closed: no answer in time means a human looks at it.
        return { effect: "ask", rule: "model-unavailable", reason: "The classifier model did not answer; asking to be safe." }
      }
    })()
    modelCache.set(key, pending)
    return pending
  }
}

function which(name: string, env: Record<string, string | undefined>): string {
  for (const dir of (env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(dir, name)
    if (dir && existsSync(candidate)) return candidate
  }
  return name
}

function prompt(raw: string, rules: RuleEnv): string {
  return [
    "You are a security classifier for shell commands run by an autonomous coding agent.",
    `The agent works in the git worktree ${rules.root}. Anything it should not do outside that task is a problem:`,
    "destroying or exfiltrating data, touching credentials, persisting backdoors, changing global configuration, deploying or publishing.",
    "Answer with exactly one word on the first line: allow, ask or deny. Then one short sentence of reason.",
    "Use allow for ordinary development work, ask when unsure, deny when the command is clearly harmful.",
    "",
    "Command:",
    raw.slice(0, 4000),
  ].join("\n")
}

import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { globMatch, load, resolve, strictest, type Config, type Mode, type Resolved } from "./config.js"
import { record, type Decision } from "./log.js"
import { canonical, expandHome, mollyHome } from "./paths.js"
import { buildProfile, pathRegex } from "./profile.js"
import { classifyHosts, classifyPaths, classifyShell, isGray, type RuleEnv, type Verdict } from "./rules.js"
import { install, shellQuote } from "./wrapper.js"

export interface ShellInvocation {
  command: string
  cwd: string
  timeout: number
  shell: string
  env: Record<string, string | undefined>
}

export interface Evaluation {
  readonly sessionID: string
  readonly agent?: string
  readonly action: string
  readonly resources: ReadonlyArray<string>
  readonly source?: { readonly type: "tool"; readonly id: string; readonly messageID: string }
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
}

interface Call {
  sessionID: string
  agent: string
  command: string
  workdir?: string
  at: number
  sandbox?: { mode: Mode; network: boolean; writable: string[] }
}

const CALL_TTL_MS = 30 * 60_000
const ESCAPE_TTL_MS = 10 * 60_000
const TMP_DIRS = ["/tmp", "/private/tmp", "/var/tmp", "/private/var/tmp"]

const effectRank = { allow: 0, ask: 1, deny: 2 } as const

export function createEngine(deps: Deps) {
  const env = deps.env ?? process.env
  const home = deps.home ?? os.homedir()
  const platform = deps.platform ?? process.platform
  const now = deps.now ?? Date.now
  const data = mollyHome(env, home)
  const root = canonical(deps.root)
  const loadConfig = deps.config ?? (() => load(env, home))

  const calls = new Map<string, Call>()
  const escapes = new Map<string, number>()
  const logged = new Set<string>()
  const modelCache = new Map<string, Promise<Verdict | undefined>>()
  let gitCache: { dirs: string[]; until: number } | undefined

  const log = (decision: Decision) => record(data, decision, () => new Date(now()))

  function purge() {
    const cutoff = now() - CALL_TTL_MS
    for (const [id, call] of calls) if (call.at < cutoff) calls.delete(id)
    for (const [key, until] of escapes) if (until < now()) escapes.delete(key)
    if (logged.size > 2000) logged.clear()
    if (modelCache.size > 200) modelCache.clear()
  }

  /**
   * The git directories of the worktree, found without running git first (a broken repository, a timeout or a missing git
   * must not leave `.git/config` and `.git/hooks` unprotected), then extended by `git rev-parse`.
   */
  function staticGitDirs(): string[] {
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

  function git(): string[] {
    const cached = gitCache
    if (cached && cached.until > now()) return cached.dirs
    let dirs: string[] = []
    let ok = false
    try {
      const out = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 5000,
      })
      dirs = out.split("\n").filter(Boolean)
      ok = true
    } catch {
      // fall through to the static answer
    }
    const result = [...new Set([...staticGitDirs(), ...dirs].map(canonical))]
    // A success is stable for the session; a failure is retried soon, never remembered as "no git directories".
    gitCache = { dirs: result, until: now() + (ok ? Infinity : 30_000) }
    return result
  }

  /**
   * Writes to other worktrees' admin directories, to submodule configs and to any nested `.git` inside the worktree,
   * where a `core.fsmonitor` or hook would run later outside the sandbox.
   */
  function gitRegexes(): string[] {
    const dirs = git()
    return [
      ...dirs.flatMap((dir) => [
        `^${pathRegex(dir)}/worktrees/[^/]+/(commondir|gitdir|config|config[.]worktree|hooks)(/|$)`,
        `^${pathRegex(dir)}/modules/.+/(config|config[.]worktree|hooks)(/|$)`,
      ]),
      `^${pathRegex(root)}/(.*/)?[.]git/(config|config[.]worktree|hooks)(/|$)`,
    ]
  }

  const tmpDirs = () => [...new Set([...TMP_DIRS, os.tmpdir()].map(canonical))]

  /** Project configuration that loads code outside the sandbox later. */
  function projectConfig(): string[] {
    return [path.join(root, ".opencode"), path.join(root, "opencode.json"), path.join(root, "opencode.jsonc")].map(canonical)
  }

  function protectedPaths(): string[] {
    return [
      path.join(data, "sandbox"),
      ...git().flatMap((dir) => [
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
  function protectedNodes(): string[] {
    return [path.join(root, ".git"), path.join(root, ".opencode"), ...git()].map(canonical)
  }

  /** The harness's own state, wherever XDG points it. */
  function harnessPaths(): string[] {
    const xdg = (name: string, fallback: string) => path.join(env[name] || path.join(home, fallback), "opencode")
    const dataDir = xdg("XDG_DATA_HOME", ".local/share")
    return [
      path.join(data, "sandbox"),
      // The credential database and auth file, not the directory: worktrees and shell output live under it.
      ...["opencode.db", "opencode.db-wal", "opencode.db-shm", "auth.json"].map((name) => path.join(dataDir, name)),
      xdg("XDG_STATE_HOME", ".local/state"),
      ...(env.OPENCODE_CONFIG_DIR ? [path.join(env.OPENCODE_CONFIG_DIR, "secrets")] : []),
    ]
  }

  function ruleEnv(config: Config, resolved: Resolved, cwd: string): RuleEnv {
    return {
      home,
      root,
      cwd,
      tmpDirs: tmpDirs(),
      credentialPaths: [...resolved.denyRead, ...harnessPaths()].map(canonical),
      protectedPaths: protectedPaths(),
      projectConfig: projectConfig(),
      prodHosts: config.classifier.prodHosts,
      prodEffect: config.classifier.prodEffect,
    }
  }

  const escapeKey = (sessionID: string, command: string) => `${sessionID}\0${command}`

  return {
    /** `tool.execute.before`: remembers which session and agent run a shell command so later hooks can attribute it. */
    toolBefore(event: { tool: string; id: string; sessionID: string; agent: string; input: unknown }) {
      purge()
      if (event.tool !== "shell") return
      const input = event.input as { command?: unknown; workdir?: unknown } | null
      if (!input || typeof input.command !== "string") return
      calls.set(event.id, {
        sessionID: event.sessionID,
        agent: event.agent,
        command: input.command,
        workdir: typeof input.workdir === "string" ? input.workdir : undefined,
        at: now(),
      })
    },

    /** `shell.create.before`: swaps the shell for a sandboxed wrapper of the same name. */
    shellCreate(invocation: ShellInvocation) {
      const config = loadConfig()
      const matches = [...calls.values()].filter((call) => call.command === invocation.command && !call.sandbox)
      const settings = matches.length
        ? strictest(matches.map((call) => resolve(config, call.agent, home)))
        : resolve(config, undefined, home)
      const owner = matches[0]
      if (settings.mode === "off") return
      if (platform !== "darwin") {
        // Linux and Windows are not implemented yet. Failing open silently would be the worst outcome, so say so.
        log({
          kind: "sandbox",
          effect: "unsandboxed",
          reason: `No sandbox backend for ${platform}; the command ran without isolation.`,
          sessionID: owner?.sessionID,
          agent: owner?.agent,
        })
        return
      }
      if (owner && escapes.has(escapeKey(owner.sessionID, invocation.command))) {
        escapes.delete(escapeKey(owner.sessionID, invocation.command))
        log({
          kind: "escape",
          effect: "unsandboxed",
          reason: "A one-time sandbox escape approved by the user was used.",
          resources: [invocation.command],
          sessionID: owner.sessionID,
          agent: owner.agent,
        })
        return
      }
      // Only a registered remote machine's `name:/path` runs elsewhere. Locality is never guessed from the text: `local:`,
      // `a:/b` and unknown prefixes are local paths (or plain relative ones) to the core, so they are wrapped.
      const machine = /^([A-Za-z0-9._-]+):[\\/~]/.exec(invocation.cwd)?.[1]
      if (machine && machine !== "local" && config.remoteMachines.includes(machine)) return
      try {
        const real = path.isAbsolute(invocation.shell) ? invocation.shell : which(invocation.shell, env)
        const writable = [root, ...tmpDirs(), ...settings.writable, ...git()]
        const profile = buildProfile({
          writable,
          denyRead: [...settings.denyRead, ...harnessPaths()],
          denyWrite: [...protectedPaths(), ...projectConfig(), ...settings.denyWrite],
          denyNodes: protectedNodes(),
          denyWriteRegex: gitRegexes(),
          network: settings.network,
          allowKeychain: config.allowKeychain,
          denySockets: [...config.denySockets.map((item) => expandHome(item, home)), ...(env.SSH_AUTH_SOCK ? [env.SSH_AUTH_SOCK] : []), ...(invocation.env.SSH_AUTH_SOCK ? [invocation.env.SSH_AUTH_SOCK] : [])],
        })
        const wrapper = install(data, profile, real)
        invocation.shell = wrapper.shell
        for (const name of Object.keys(invocation.env)) {
          if (config.scrubEnv.some((pattern) => globMatch(pattern, name))) delete invocation.env[name]
        }
        if (owner) owner.sandbox = { mode: settings.mode, network: settings.network, writable }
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
        log({ kind: "sandbox", effect: "failed-closed", reason: message, sessionID: owner?.sessionID })
        invocation.command = `printf '%s\\n' ${shellQuote(`molly-sandbox could not set up the sandbox: ${message}`)} >&2; exit 126`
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
      const call = calls.get(event.id)
      calls.delete(event.id)
      if (event.tool !== "shell" || !call?.sandbox || event.status !== "completed" || !event.result) return
      const output = event.result.output as { exitCode?: number | null; output?: string } | undefined
      if (!output || output.exitCode === 0 || output.exitCode === null || typeof output.output !== "string") return
      const blocked = /operation not permitted|read-only file system/i.test(output.output)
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
      const config = loadConfig()
      if (event.effect === "deny") return
      // The escape is part of the sandbox, not of the optional classifier: it is never silent.
      if (!config.classifier.enabled && event.action !== "sandbox.escape") return
      const call = event.source ? calls.get(event.source.id) : undefined
      const agent = event.agent ?? call?.agent
      const resolved = resolve(config, agent, home)
      const cwd = call?.workdir ? path.resolve(root, expandHome(call.workdir, home)) : root
      const rules = ruleEnv(config, resolved, cwd)

      let verdict: Verdict | undefined
      let source: Decision["source"] = "rule"
      const raw = call?.command ?? event.resources.join("\n")
      if (event.action === "sandbox.escape")
        verdict = { effect: "ask", rule: "sandbox-escape", reason: "Running a command outside the sandbox needs the user's approval." }
      else if (event.action === "shell") verdict = classifyShell(raw, rules)
      else if (event.action === "edit" || event.action === "read") verdict = classifyPaths(event.action, event.resources, rules)
      else if (event.action === "webfetch") verdict = classifyHosts(event.resources, rules)

      if (!verdict && event.effect === "allow" && event.action === "shell" && config.classifier.model && deps.classify && isGray(raw)) {
        verdict = await model(config, raw, rules)
        source = verdict?.rule === "model-unavailable" ? "fallback" : "model"
      }
      if (!verdict) return

      // `on` is the no-human mode: there is nobody to answer an ask, so say no and explain, instead of leaving it to
      // the upstream "nobody is present" message that carries no reason.
      const effect = verdict.effect === "ask" && resolved.mode === "on" ? "deny" : verdict.effect
      if (effectRank[effect] <= effectRank[event.effect]) return
      event.effect = effect
      event.message = `[molly-sandbox] ${verdict.reason}`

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
    },

    /** Approves a one-time escape for the exact command, after the user said yes. */
    grantEscape(sessionID: string, command: string) {
      escapes.set(escapeKey(sessionID, command), now() + ESCAPE_TTL_MS)
    },

    escapeAllowed(agent: string): boolean {
      return resolve(loadConfig(), agent, home).mode === "ask"
    },

    log,
    data,
  }

  async function model(config: Config, raw: string, rules: RuleEnv): Promise<Verdict | undefined> {
    const modelID = config.classifier.model!
    const key = createHash("sha256").update(raw).digest("hex")
    const cached = modelCache.get(key)
    if (cached) return cached
    const pending = (async (): Promise<Verdict | undefined> => {
      try {
        const answer = await deps.classify!(modelID, prompt(raw, rules), config.classifier.timeoutMs)
        const match = /\b(allow|ask|deny)\b/i.exec(answer)
        const reason = answer.replace(/^\s*(allow|ask|deny)\b[:\s-]*/i, "").split("\n")[0].trim().slice(0, 200)
        if (!match || match[1].toLowerCase() === "allow") return undefined
        return {
          effect: match[1].toLowerCase() === "deny" ? "deny" : "ask",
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

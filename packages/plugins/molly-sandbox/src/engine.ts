import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { globMatch, load, resolve, strictest, type Config, type Mode, type Resolved } from "./config.js"
import { record, type Decision } from "./log.js"
import { canonical, directoryName, expandHome, isWithin, mollyHome } from "./paths.js"
import { buildProfile, pathRegex } from "./profile.js"
import { classifyHosts, classifyPaths, classifyShell, isGray, resolveLiteral, type RuleEnv, type Verdict } from "./rules.js"
import { install, shellQuote } from "./wrapper.js"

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

const stricter = (a: Verdict | undefined, b: Verdict | undefined) =>
  !a ? b : !b ? a : effectRank[b.effect] > effectRank[a.effect] ? b : a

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
  const escapes = new Map<string, number>()
  const logged = new Set<string>()
  const modelCache = new Map<string, Promise<Verdict | undefined>>()
  let gitCache: { dirs: string[]; until: number } | undefined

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
        // Nothing may be created or renamed in as a worktree or submodule entry.
        `^${pathRegex(dir)}/(worktrees|modules)/[^/]+$`,
      ]),
      `^${pathRegex(root)}/(.*/)?[.]git/(config|config[.]worktree|hooks)(/|$)`,
      // Any `.git` entry, file or directory, at any depth: a gitfile (`gitdir: /tmp/x/.git`) redirects git to a
      // repository whose config the sandbox can't see, and the next plain `git status` outside runs its fsmonitor.
      `^${pathRegex(root)}/(.*/)?[.]git$`,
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
    return [
      // The worktree root itself: renaming it away and renaming another directory into its place swaps the whole tree.
      root,
      path.join(root, ".git"),
      path.join(root, ".opencode"),
      ...git(),
      // The registries of linked worktrees and submodules: renaming them away and a planted copy in, with a
      // `commondir` or config of the attacker's choosing, would run outside the sandbox.
      ...git().flatMap((dir) => [path.join(dir, "worktrees"), path.join(dir, "modules")]),
    ].map(canonical)
  }

  /**
   * The harness's own state, wherever XDG points it. Both `opencode` and the name the server was told to use
   * (`OPENCODE_DIR_NAME`): a molly server keeps its secrets under `molly`, and leaving the other name on the list costs
   * nothing.
   */
  function harnessPaths(): string[] {
    const names = [...new Set(["opencode", directoryName(env)])]
    const under = (variable: string, fallback: string, name: string) =>
      path.join(env[variable] || path.join(home, fallback), name)

    // File names depend on the channel the CLI was built for: `service.json` and `opencode.db` for releases,
    // `service-<channel>.json` and `opencode-<channel>.db` (with `-wal` and `-shm`) for a branch build, and `OPENCODE_DB`
    // can name the database anywhere. List what is there instead of guessing the names.
    const listed = (dir: string, pattern: RegExp) => {
      try {
        return readdirSync(dir)
          .filter((name) => pattern.test(name))
          .map((name) => path.join(dir, name))
      } catch {
        return []
      }
    }
    const database = env.OPENCODE_DB && path.isAbsolute(env.OPENCODE_DB) ? [env.OPENCODE_DB] : []

    return [
      // All of MOLLY_HOME (memory, decisions, config): commands have no business reading it, and the plugin's own
      // files stay in reach of the harness, which is not sandboxed.
      data,
      ...names.flatMap((name) => {
        const dataDir = under("XDG_DATA_HOME", ".local/share", name)
        const configDir = under("XDG_CONFIG_HOME", ".config", name)

        return [
          // The credential database and auth file, not the directory: worktrees and shell output live under it.
          ...["opencode.db", "opencode.db-wal", "opencode.db-shm", "auth.json"].map((file) => path.join(dataDir, file)),
          ...listed(dataDir, /^opencode(-.+)?\.db(-wal|-shm)?$/),
          under("XDG_STATE_HOME", ".local/state", name),
          // `service.json` here holds the server password when a port or password was configured.
          ...["service.json", "secrets", "opencode.json", "opencode.jsonc"].map((file) => path.join(configDir, file)),
          ...listed(configDir, /^service(-.+)?\.json$/),
        ]
      }),
      ...database.flatMap((file) => [file, `${file}-wal`, `${file}-shm`]),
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

  /** Replaces the command with a message and a failing exit, so it is never run, and logs why. */
  function refuse(invocation: ShellInvocation, message: string, owner?: Call) {
    log({ kind: "sandbox", effect: "refused", reason: message, sessionID: owner?.sessionID, agent: owner?.agent })
    invocation.command = `printf '%s\\n' ${shellQuote(message)} >&2; exit 126`
  }

  const escapeKey = (sessionID: string, command: string) => `${sessionID}\0${command}`

  return {
    /** `tool.execute.before`: remembers which session and agent run a shell command so later hooks can attribute it. */
    toolBefore(event: { tool: string; id: string; sessionID: string; agent: string; input: unknown }) {
      purge()
      if (event.tool === "cd") {
        const target = (event.input as { path?: unknown } | null)?.path
        if (target === null || typeof target === "string") pendingCd.set(event.id, { sessionID: event.sessionID, target })
        return
      }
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
      if (platform !== "darwin") {
        // No backend here yet. Running the command anyway would look protected and not be, so refuse; `mode: "off"` is the
        // explicit way to run unsandboxed (the classifier still applies).
        refuse(
          invocation,
          `molly-sandbox has no sandbox backend for ${platform} yet, so it won't run this command. Set "mode": "off" in ${path.join(data, "sandbox", "config.json")} to run commands unsandboxed (the permission classifier still applies).`,
          owner,
        )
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
      // A worktree that is, or contains, the home directory would make everything below it writable.
      if (isWithin(canonical(home), root) || root === path.parse(root).root) {
        refuse(
          invocation,
          `molly-sandbox won't sandbox a session whose worktree is ${root}: it is the home directory or contains it, so "writes only in the worktree" would allow writes to your dotfiles and credentials. Open the session in a project directory, or set "mode": "off".`,
          owner,
        )
        return
      }
      try {
        const real = path.isAbsolute(invocation.shell) ? invocation.shell : which(invocation.shell, env)
        const writable = [root, ...tmpDirs(), ...settings.writable, ...git()]
        const profile = buildProfile({
          writable,
          denyRead: [...settings.denyRead, ...harnessPaths()],
          // A path nobody may read is not one a command may write either (`>> ~/.ssh/authorized_keys`).
          denyWrite: [...protectedPaths(), ...projectConfig(), ...settings.denyWrite, ...settings.denyRead, ...harnessPaths()],
          denyNodes: protectedNodes(),
          denyWriteRegex: gitRegexes(),
          network: settings.network,
          allowKeychain: config.allowKeychain,
          // A read deny doesn't stop connect(): sockets under a denied directory (gpg-agent, ssh agents) are closed too.
          denySockets: [
            ...config.denySockets.map((item) => expandHome(item, home)),
            ...settings.denyRead,
            ...harnessPaths(),
            ...[env.SSH_AUTH_SOCK, invocation.env.SSH_AUTH_SOCK].filter((item): item is string => !!item),
          ],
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
        if (target === null || target === undefined || target === "") sessionCwd.delete(pending.sessionID)
        // `host:/path` and `local:/path` name another environment: not a directory under this host's root.
        else if (!/^[A-Za-z0-9._-]+:[\\/~]/.test(target)) sessionCwd.set(pending.sessionID, path.resolve(previous, expandHome(target, home)))
      }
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
      escapes.set(escapeKey(sessionID, command), now() + ESCAPE_TTL_MS)
    },

    /** The mode and network setting that apply to an agent, read from the config as it is now. */
    status(agent: string | undefined): { mode: Mode; network: boolean } {
      const { mode, network } = resolve(loadConfig(), agent, home)

      return { mode, network }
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
      if (event.effect === "deny") return
      // The escape and the credential and git checks for file tools belong to the sandbox, not to the optional
      // classifier: switching the classifier off does not switch them off.
      const hardOnly = !config.classifier.enabled
      const fileTool = event.action === "edit" || event.action === "read" || event.action === "external_directory"
      if (hardOnly && event.action !== "sandbox.escape" && !fileTool) return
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
      else if (event.action === "edit" || event.action === "read") {
        // A relative path resolves from the session's directory, which a `cd` tool call may have moved. Judge it from
        // both places and keep the stricter answer.
        const moved = sessionCwd.get(event.sessionID)
        verdict = stricter(
          classifyPaths(event.action, event.resources, rules),
          moved && moved !== rules.cwd ? classifyPaths(event.action, event.resources, { ...rules, cwd: moved }) : undefined,
        )
      } else if (event.action === "webfetch") verdict = classifyHosts(event.resources, rules)
      else if (event.action === "external_directory") {
        // grep, glob and list reach other directories through this request; the resource is `<dir>/*`.
        const dirs = event.resources.map((resource) => resource.replace(/[\\/]?\*+$/, "") || "/")
        verdict = classifyPaths("read", dirs, rules)
        // A directory that contains a credential location (`$HOME/*`, `/*`) is as good as naming it: grep walks hidden files.
        if (!verdict) {
          const credentials = rules.credentialPaths.map(canonical)
          const reaches = dirs
            .map((dir) => canonical(resolveLiteral(dir, { home, cwd: rules.cwd ?? root })))
            .find((dir) => credentials.some((credential) => isWithin(credential, dir)))
          if (reaches)
            verdict = {
              effect: "ask",
              rule: "reaches-credentials",
              reason: `${reaches} contains credential locations (such as ~/.ssh); searching it would read them. Name a narrower directory.`,
            }
        }
      }

      if (hardOnly && verdict && event.action !== "sandbox.escape" && verdict.rule !== "credential-file" && verdict.rule !== "protected-config")
        verdict = undefined

      if (!verdict && !hardOnly && event.effect === "allow" && event.action === "shell" && config.classifier.model && deps.classify && isGray(raw)) {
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

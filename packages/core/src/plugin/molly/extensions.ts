export * as MollyExtensionsPlugin from "./extensions.js"

import { realpathSync } from "node:fs"
import path from "node:path"
import { define } from "@opencode/plugin/effect/plugin"
import type { Document, Entry } from "@opencode/schema/config"
import type { Mcp as McpSchema } from "@opencode/schema/mcp"
import { MollyExtensions } from "@opencode/schema/molly-extensions"
import { tilde } from "@opencode/plugin-molly-sandbox/user-config"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Effect, Semaphore, Stream } from "effect"
import { Config } from "../../config.js"
import { Location } from "../../location.js"
import { Mcp } from "../../mcp/index.js"
import { Skill } from "../../skill.js"
import { SkillFile } from "../../config/plugin/skill-file.js"
import { SkillScan } from "../../config/plugin/skill-scan.js"
import { ExtensionsStore } from "./extensions-store.js"
import { JudgeTrust } from "./judge-trust.js"
import { MollyHome } from "./home.js"

export const PLUGIN_ID = "molly.extensions"

/** The most tools one server lists on the page; a server with more says how many. */
const MAX_TOOLS = 200

/**
 * The server side of Settings > Extensions (`MollyExtensions`, in `@opencode/schema`), and the gate that keeps a project's
 * own MCP servers from starting until the user approves them.
 *
 * The gate is the part of this plugin that matters: a repository's `opencode.json` can name any command as an MCP
 * server, and without it the server would run as soon as the project is opened. Here every server defined by a project
 * config document is taken out of the set the MCP service connects, unless the user approved exactly those definitions
 * (the hash of all of them together, in `$MOLLY_HOME/mcp/trust.json`). The only writer of that approval is
 * `approveProject`, which must send the hash of what the page showed. There is no slash command and no agent tool for
 * it, and `$MOLLY_HOME` is not writable by agents.
 *
 * It also adds the servers the user typed in on the page (`$MOLLY_HOME/mcp/servers.json`) to the set, applies the
 * "off" switch to any server by name, and takes the skills the user switched off out of the registry.
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const mcp = yield* Mcp.Service
    const skills = yield* Skill.Service
    const location = yield* Location.Service
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    const directory: string = ctx.location.directory
    // `internal.ts` imports this file, so it is read when the plugin starts, not when the module loads.
    const guarded: ReadonlySet<string> = yield* Effect.promise(() => import("../internal.js")).pipe(
      Effect.map((module) => module.PluginInternal.guarded),
    )
    const writing = Semaphore.makeUnsafe(1)

    const projectRoot = location.project.directory as string
    const { gate, isProject, approvalKey } = yield* registerMcp(ctx.event.subscribe({ types: ["config.updated"] }))

    // Skills switched off are not in the registry. The ones taken out are kept, so the page can list them to switch back on.
    const taken = new Map<string, Skill.Info>()
    yield* skills.transform((editor) => {
      taken.clear()
      for (const id of ExtensionsStore.readDisabled().skills) {
        const skill = editor.get(id)
        if (!skill) continue
        taken.set(id, JSON.parse(JSON.stringify(skill)) as Skill.Info)
        editor.remove(id)
      }
    })

    // --- the page ------------------------------------------------------------------------------------------------

    const mcpRows = Effect.fn("MollyExtensions.mcpRows")(function* (entries: readonly Entry[]) {
      const store = ExtensionsStore.readMcp()
      const current = gate(entries)
      const config = ExtensionsStore.definedBy(entries, () => true)
      const live = new Map((yield* mcp.servers()).map((server) => [server.name as string, server] as const))
      const tools = yield* mcp.tools()
      const names = new Set<string>([...config.keys(), ...Object.keys(store.servers), ...live.keys()])
      const off = new Set(store.off)
      const own = ExtensionsStore.definedBy(entries, (document) => !isProject(document))
      const rows: MollyExtensions.McpRow[] = []

      for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
        const inStore = store.servers[name]
        const fromProject = current.project.get(name)
        const waiting = current.state !== "trusted" && fromProject !== undefined && inStore === undefined
        // What would run: the user's own, else the project's (waiting or approved), else the user's config file.
        const defined = inStore ?? fromProject?.config ?? config.get(name)?.config
        const source = inStore
          ? { scope: "molly" as const, file: ExtensionsStore.serversFile() }
          : fromProject
            ? { scope: "project" as const, file: fromProject.file }
            : own.get(name)
              ? { scope: "global" as const, file: own.get(name)?.file }
              : { scope: "runtime" as const, file: undefined }
        const server = live.get(name)
        const status = server?.status
        const state: MollyExtensions.McpState = waiting
          ? "waiting"
          : status
            ? status.status
            : off.has(name)
              ? "disabled"
              : "pending"
        const listed = tools.filter((tool) => (tool.server as string) === name)
        rows.push({
          name,
          state,
          ...(status && "error" in status ? { error: status.error } : {}),
          transport: defined?.type === "remote" ? "http" : "stdio",
          target: defined ? ExtensionsStore.target(defined) : "",
          headerNames: defined?.type === "remote" ? Object.keys(defined.headers ?? {}) : [],
          envNames: defined?.type === "local" ? Object.keys(defined.environment ?? {}) : [],
          scope: source.scope,
          ...(source.file ? { source: tilde(source.file) } : {}),
          tools: listed.slice(0, MAX_TOOLS).map((tool) => ({
            name: tool.name,
            ...(tool.description ? { description: tool.description.split("\n")[0]?.slice(0, 200) } : {}),
          })),
          ...(server?.title ? { title: server.title } : {}),
          switchedOff: off.has(name),
          editable: inStore !== undefined,
        })
      }
      return rows
    })

    const globalRoots = [global.config, path.join(global.home, ".claude"), path.join(global.home, ".agents")]
    const within = (file: string, root: string) => {
      const relative = path.relative(root, file)
      return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    }

    const skillScope = (skill: Skill.Info): MollyExtensions.SkillScope => {
      if (Skill.isUri(skill.path)) return skill.id.includes(":") ? "remote" : "builtin"
      if (globalRoots.some((root) => within(skill.path, root))) return "global"
      return within(skill.path, projectRoot) || within(skill.path, directory) ? "project" : "global"
    }

    /** Skill files as the discovery plugins find them, in the order they register, so a later one wins. */
    const candidates = Effect.fn("MollyExtensions.candidates")(function* (entries: readonly Entry[]) {
      const roots = config.compatibility ? yield* config.compatibility() : { claude: [], agents: [] }
      const directories = [...roots.claude, ...roots.agents].map((root) => path.join(root, "skills")) as string[]
      for (const entry of entries) {
        if (entry.type === "directory") directories.push(path.join(entry.path, "skill"), path.join(entry.path, "skills"))
        if (entry.type === "document")
          for (const item of entry.info.skills ?? []) {
            if (URL.canParse(item) && /^https?:$/.test(new URL(item).protocol)) continue
            const expanded = item.startsWith("~/") ? path.join(global.home, item.slice(2)) : item
            directories.push(path.isAbsolute(expanded) ? expanded : path.join(directory, expanded))
          }
      }
      const found: Skill.Info[] = []
      for (const root of [...new Set(directories)]) {
        const resolved = yield* fs.realPath(root).pipe(Effect.orElseSucceed(() => undefined))
        if (!resolved) continue
        for (const file of yield* SkillScan.scan(resolved).pipe(Effect.provideService(FSUtil.Service, fs), Effect.orElseSucceed(() => [] as string[]))) {
          const content = yield* fs.readFileStringSafe(file).pipe(Effect.orElseSucceed(() => undefined))
          if (!content) continue
          const parsed = SkillFile.parse(resolved, file, content)
          if (parsed._tag === "Parsed") found.push(parsed.skill)
        }
      }
      return found
    })

    const skillRows = Effect.fn("MollyExtensions.skillRows")(function* (entries: readonly Entry[]) {
      const off = new Set(ExtensionsStore.readDisabled().skills)
      const registered = yield* skills.list()
      const byId = new Map<string, Skill.Info>(registered.map((skill) => [skill.id as string, skill] as const))
      for (const [id, skill] of taken) if (!byId.has(id)) byId.set(id, skill)

      const found = yield* candidates(entries).pipe(Effect.orElseSucceed(() => [] as Skill.Info[]))
      const losers = new Map<string, { readonly skill: Skill.Info; readonly winner: Skill.Info }[]>()
      const last = new Map<string, Skill.Info>()
      for (const skill of found) last.set(skill.id as string, skill)
      for (const skill of found) {
        const winner = last.get(skill.id as string)!
        if (winner.path === skill.path) continue
        losers.set(skill.id as string, [...(losers.get(skill.id as string) ?? []), { skill, winner }])
      }

      const row = (skill: Skill.Info, wins: boolean, winner?: Skill.Info): MollyExtensions.SkillRow => {
        const file = Skill.isUri(skill.path) ? undefined : skill.path
        return {
          id: skill.id,
          name: skill.name,
          ...(skill.description ? { description: skill.description } : {}),
          scope: skillScope(skill),
          path: tilde(skill.path),
          ...(file ? { file } : {}),
          enabled: !off.has(skill.id),
          wins,
          ...(winner ? { shadowedBy: tilde(winner.path) } : {}),
        }
      }

      const rows = [...byId.values()].map((skill) => row(skill, true))
      for (const list of losers.values()) for (const { skill, winner } of list) rows.push(row(skill, false, winner))
      return rows.sort((a, b) => a.name.localeCompare(b.name) || Number(b.wins) - Number(a.wins))
    })

    const overview = Effect.fn("MollyExtensions.overview")(function* (): Effect.fn.Return<MollyExtensions.Overview> {
      const entries = yield* config.entries()
      const current = gate(entries)
      const disabled = ExtensionsStore.readDisabled()
      const files = [
        ...new Set([...current.project.values()].flatMap((defined) => (defined.file ? [tilde(defined.file)] : []))),
      ]
      return {
        directory,
        mcp: yield* mcpRows(entries),
        approval: { state: current.state, ...(current.hash ? { hash: current.hash } : {}), files },
        pluginsOff: [...disabled.plugins],
        pluginsLocked: [...guarded, PLUGIN_ID],
        skills: yield* skillRows(entries),
        home: MollyHome.dir(),
      }
    })

    const known = Effect.fn("MollyExtensions.knownServer")(function* (name: string) {
      const rows = yield* mcpRows(yield* config.entries())
      return rows.find((row) => row.name === name)
    })

    yield* ctx.rpc
      .register(MollyExtensions.Definition, {
        overview: () => overview(),

        mcpSave: ({ name, server }, call) =>
          Effect.gen(function* () {
            const trimmed = name.trim()
            if (!ExtensionsStore.NAME.test(trimmed))
              return yield* Effect.fail(call.error("invalid", "A name has letters, digits, - and _ (up to 64).", { reason: "name" }))
            const made = ExtensionsStore.fromInput(server)
            if ("problem" in made) return yield* Effect.fail(call.error("invalid", made.problem, { reason: made.problem }))
            const store = ExtensionsStore.readMcp()
            const entries = yield* config.entries()
            // A name the user's config files already define is theirs to edit by hand; the page does not shadow it.
            if (!(trimmed in store.servers) && ExtensionsStore.definedBy(entries, () => true).has(trimmed))
              return yield* Effect.fail(
                call.error("invalid", `"${trimmed}" is defined in a config file. Pick another name, or edit that file.`, { reason: "exists" }),
              )
            yield* Effect.try({
              try: () =>
                ExtensionsStore.writeMcp({
                  servers: { ...store.servers, [trimmed]: made.config },
                  off: store.off.filter((item) => item !== trimmed),
                }),
              catch: (error) => error,
            }).pipe(Effect.orDie)
            yield* mcp.reload()
          }).pipe(Semaphore.withPermit(writing), Effect.andThen(overview)),

        mcpRemove: ({ name }, call) =>
          Effect.gen(function* () {
            const store = ExtensionsStore.readMcp()
            if (!(name in store.servers))
              return yield* Effect.fail(call.error("invalid", `"${name}" is not one of your servers.`, { reason: "unknown" }))
            const { [name]: _removed, ...rest } = store.servers
            yield* Effect.try({
              try: () => ExtensionsStore.writeMcp({ servers: rest, off: store.off.filter((item) => item !== name) }),
              catch: (error) => error,
            }).pipe(Effect.orDie)
            yield* mcp.reload()
          }).pipe(Semaphore.withPermit(writing), Effect.andThen(overview)),

        mcpSetEnabled: ({ name, enabled }, call) =>
          Effect.gen(function* () {
            const row = yield* known(name)
            if (!row) return yield* Effect.fail(call.error("invalid", `There is no server called "${name}".`, { reason: "unknown" }))
            const store = ExtensionsStore.readMcp()
            const off = new Set(store.off)
            if (enabled) off.delete(name)
            else off.add(name)
            yield* Effect.try({
              try: () => ExtensionsStore.writeMcp({ servers: store.servers, off: [...off] }),
              catch: (error) => error,
            }).pipe(Effect.orDie)
            yield* mcp.reload()
            // A server switched off at runtime stays off until connected; switching it on connects it now.
            if (enabled && row.state !== "waiting") yield* mcp.connect(name).pipe(Effect.ignore)
            if (!enabled) yield* mcp.disconnect(name).pipe(Effect.ignore)
          }).pipe(Semaphore.withPermit(writing), Effect.andThen(overview)),

        mcpRestart: ({ name }, call) =>
          Effect.gen(function* () {
            const row = yield* known(name)
            if (!row) return yield* Effect.fail(call.error("invalid", `There is no server called "${name}".`, { reason: "unknown" }))
            if (row.state === "waiting")
              return yield* Effect.fail(call.error("invalid", "The project's servers wait for approval.", { reason: "waiting" }))
            if (row.switchedOff) return yield* Effect.fail(call.error("invalid", `"${name}" is switched off.`, { reason: "off" }))
            yield* mcp.disconnect(name).pipe(Effect.ignore)
            yield* mcp.connect(name).pipe(Effect.ignore)
          }).pipe(Effect.andThen(overview)),

        approveProject: ({ hash }, call) =>
          Effect.gen(function* () {
            const current = gate(yield* config.entries())
            if (current.state === "none" || current.hash === undefined)
              return yield* Effect.fail(call.error("missing", "This project defines no MCP servers.", {}))
            if (current.hash !== hash)
              return yield* Effect.fail(call.error("stale", "The project's MCP servers changed since they were shown.", {}))
            yield* Effect.try({
              try: () => ExtensionsStore.writeTrust(JudgeTrust.approve(ExtensionsStore.readTrust(), approvalKey(), hash)),
              catch: (error) => error,
            }).pipe(Effect.orDie)
            yield* mcp.reload()
          }).pipe(Semaphore.withPermit(writing), Effect.andThen(overview)),

        pluginSetEnabled: ({ id, enabled }, call) =>
          Effect.gen(function* () {
            if (guarded.has(id) || id === PLUGIN_ID)
              return yield* Effect.fail(call.error("invalid", "This plugin keeps safety rules in force, or is the one behind this page, and cannot be switched off.", { reason: "locked" }))
            if (!/^[A-Za-z0-9@._/:*-]{1,200}$/.test(id))
              return yield* Effect.fail(call.error("invalid", "That is not a plugin id.", { reason: "id" }))
            const disabled = ExtensionsStore.readDisabled()
            const plugins = new Set(disabled.plugins)
            if (enabled) plugins.delete(id)
            else plugins.add(id)
            yield* Effect.try({
              try: () => ExtensionsStore.writeDisabled({ plugins: [...plugins], skills: disabled.skills }),
              catch: (error) => error,
            }).pipe(Effect.orDie)
          }).pipe(Semaphore.withPermit(writing), Effect.andThen(overview)),

        skillSetEnabled: ({ id, enabled }, call) =>
          Effect.gen(function* () {
            const rows = yield* skillRows(yield* config.entries())
            if (!rows.some((row) => row.id === id))
              return yield* Effect.fail(call.error("invalid", `There is no skill called "${id}".`, { reason: "unknown" }))
            const disabled = ExtensionsStore.readDisabled()
            const list = new Set(disabled.skills)
            if (enabled) list.delete(id)
            else list.add(id)
            yield* Effect.try({
              try: () => ExtensionsStore.writeDisabled({ plugins: disabled.plugins, skills: [...list] }),
              catch: (error) => error,
            }).pipe(Effect.orDie)
            yield* skills.reload()
          }).pipe(Semaphore.withPermit(writing), Effect.andThen(overview)),
      })
      .pipe(Effect.catchCause((cause) => Effect.logWarning("the molly extensions RPC is unavailable", { cause })))
  }),
})

/**
 * The MCP gate and the user's own servers, as a transform on the MCP set. `events` is the config update feed. Split from
 * the plugin so a test can register it beside the config plugin without the rest of the plugin context.
 */
export const registerMcp = Effect.fn("MollyExtensions.registerMcp")(function* (
  events: Stream.Stream<{ readonly type: string }, unknown>,
) {
  const config = yield* Config.Service
  const mcp = yield* Mcp.Service
  const location = yield* Location.Service
  const global = yield* Global.Service
  const directory: string = location.directory
  const approvalKey = () => {
    const base = location.project.canonical as string
    try {
      return realpathSync(base)
    } catch {
      return base
    }
  }
  const isProject = (document: Document) => ExtensionsStore.isProjectDocument(document.path, directory, global.config)

  // The MCP config plugin keeps the entries it read in the same way: refreshed on every config update, then the set is
  // rebuilt. A transform runs synchronously, so it cannot read them itself.
  const loaded = { entries: [] as Entry[] }
  yield* events.pipe(
    Stream.filter((event) => event.type === "config.updated"),
    Stream.runForEach(() =>
      config.entries().pipe(
        Effect.tap((entries) => Effect.sync(() => (loaded.entries = entries))),
        Effect.andThen(mcp.reload()),
        Effect.catchCause((cause) => Effect.logError("failed to reload the MCP gate", { cause })),
      ),
    ),
    Effect.ignore,
    Effect.forkScoped({ startImmediately: true }),
  )
  loaded.entries = yield* config.entries()

  const gate = (entries: readonly Entry[]) => {
    const project = ExtensionsStore.definedBy(entries, isProject)
    if (project.size === 0) return { state: "none" as const, project, hash: undefined }
    const hash = ExtensionsStore.approvalHash(project)
    return { state: JudgeTrust.state(ExtensionsStore.readTrust(), approvalKey(), hash), project, hash }
  }

  yield* mcp.transform((editor) => {
    const entries = loaded.entries
    const timeout = ExtensionsStore.timeoutDefaults(entries)
    const merged = (config: McpSchema.ServerConfig) => ({ ...config, timeout: { ...timeout, ...config.timeout } })

    // 1. A project's servers do not run until approved. A name the user's own config also defines falls back to it.
    const current = gate(entries)
    if (current.state !== "trusted" && current.project.size > 0) {
      const own = ExtensionsStore.definedBy(entries, (document) => !isProject(document))
      for (const name of current.project.keys()) {
        editor.remove(name)
        const fallback = own.get(name)
        if (fallback) editor.set(name, merged(fallback.config))
      }
    }

    // 2. The servers the user added on the page are theirs: they replace a config server of the same name.
    const store = ExtensionsStore.readMcp()
    for (const [name, config] of Object.entries(store.servers)) editor.set(name, merged(config))

    // 3. The switch on the page, for any server.
    for (const name of store.off) editor.update(name, (server) => void (server.disabled = true))
  })

  return { gate, isProject, approvalKey }
})

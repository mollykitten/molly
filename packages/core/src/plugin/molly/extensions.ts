export * as MollyExtensionsPlugin from "./extensions.js"

import path from "node:path"
import { define } from "@opencode/plugin/effect/plugin"
import type { Document, Entry } from "@opencode/schema/config"
import type { Mcp as McpSchema } from "@opencode/schema/mcp"
import { MollyExtensions } from "@opencode/schema/molly-extensions"
import { tilde } from "@molly/plugin-sandbox/user-config"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Effect, Semaphore, Stream } from "effect"
import { Config } from "../../config.js"
import { Location } from "../../location.js"
import { Mcp } from "../../mcp/index.js"
import { Skill } from "../../skill.js"
import { SkillFile } from "../../config/plugin/skill-file.js"
import { SkillScan } from "../../config/plugin/skill-scan.js"
import { ExtensionDigest } from "./extension-digest.js"
import { ExtensionsStore } from "./extensions-store.js"
import { JudgeTrust } from "./judge-trust.js"
import { MollyHome } from "./home.js"
import { OwnSkills } from "./own-skills.js"

export const PLUGIN_ID = "molly.extensions"

/** The most tools one server lists on the page; a server with more says how many. */
const MAX_TOOLS = 200

/**
 * The server side of Settings > Extensions (`MollyExtensions`, in `@opencode/schema`), and the gate that keeps a project's
 * own MCP servers from starting until the user approves them.
 *
 * The gate matters most: a repository's `opencode.json` can name any command as an MCP server, and it would run as soon
 * as the project is opened. The MCP config plugin therefore builds the set only from the documents the gate lets through
 * (`ExtensionsStore.gatedDocuments`): a project's own documents count once the user approved exactly what they define
 * (the hash of all the definitions together, in `$MOLLY_HOME/mcp/trust.json`). The only writer of that approval is
 * `approveProject`, which must send the hash of what the page showed. There is no slash command and no agent tool for
 * it, `$MOLLY_HOME` is not writable by agents, and the API is closed to agent processes by the launch secret, the sandbox's
 * port rule and Code Mode's route list (docs/molly/security-boundary.md); a shell request that names this RPC is also refused
 * (`ExtensionsStore.reachesRpc`, applied by the links plugin's permission hook) as a second line.
 *
 * It also adds the servers the user typed in on the page (`$MOLLY_HOME/mcp/servers.json`) to the set, applies the
 * "off" switch to any server by name, and takes the skills the user switched off out of the registry.
 *
 * The skills, agents and servers of `$MOLLY_HOME` are checked against what the user approved (`ExtensionDigest`): one whose
 * content differs is not loaded, the page lists it as changed, and `integrityApprove` (the only writer besides an import
 * the user confirmed and a server saved on the page) loads it after a review.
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
    const gateContext: ExtensionsStore.GateContext = {
      directory: location.directory,
      globalConfig: global.config,
      canonical: location.project.canonical,
    }
    const gate = (entries: readonly Entry[]) => ExtensionsStore.projectGate(entries, gateContext)
    const isProject = (document: Document) => ExtensionsStore.isProjectDocument(document.path, gateContext.directory, gateContext.globalConfig)
    const approvalKey = () => ExtensionsStore.approvalKey(gateContext.canonical)

    // The scan below reads every skill folder. The page asks for the overview often (while a server connects, when the window
    // gets focus), so its result is kept until the skill registry or the config changes, and for at most half a minute.
    const SCAN_TTL = 30_000
    let scanned: { readonly at: number; readonly skills: readonly Skill.Info[] } | undefined
    const forgetScan = () => {
      scanned = undefined
    }
    yield* ctx.event.subscribe({ types: ["config.updated"] }).pipe(
      Stream.runForEach(() => Effect.sync(forgetScan)),
      Effect.ignore,
      Effect.forkScoped({ startImmediately: true }),
    )

    // Skills switched off are not in the registry. The ones taken out are kept, so the page can list them to switch back on.
    const taken = new Map<string, Skill.Info>()
    yield* skills.transform((editor) => {
      forgetScan()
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
      // A server of yours whose definition is not the one you approved is not connected, like a project's that waits.
      const held = new Set(ExtensionDigest.check(["mcp"]).filter((entry) => entry.state !== "approved").map((entry) => entry.item.id))
      const rows: MollyExtensions.McpRow[] = []

      for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
        const inStore = store.servers[name]
        const fromProject = current.project.get(name)
        const waiting = (current.state !== "trusted" && fromProject !== undefined && inStore === undefined) || (inStore !== undefined && held.has(name))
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
          ...(status && "error" in status ? { error: ExtensionsStore.redactText(status.error) } : {}),
          transport: defined === undefined ? "unknown" : defined.type === "remote" ? "http" : "stdio",
          target: defined ? ExtensionsStore.target(defined) : "",
          ...(defined && ExtensionsStore.hiddenValues(defined) > 0 ? { hiddenValues: ExtensionsStore.hiddenValues(defined) } : {}),
          headerNames: defined?.type === "remote" ? Object.keys(defined.headers ?? {}) : [],
          envNames: defined?.type === "local" ? Object.keys(defined.environment ?? {}) : [],
          scope: source.scope,
          ...(source.file ? { source: tilde(source.file) } : {}),
          tools: listed.slice(0, MAX_TOOLS).map((tool) => ({
            name: tool.name,
            ...(tool.description ? { description: tool.description.split("\n")[0]?.slice(0, 200) } : {}),
          })),
          toolTotal: listed.length,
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
      if (scanned && Date.now() - scanned.at < SCAN_TTL) return scanned.skills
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
      scanned = { at: Date.now(), skills: found }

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

    const integrityRows = (checked: readonly ExtensionDigest.Checked[]): MollyExtensions.IntegrityRow[] =>
      checked.map((entry) => ({
        kind: entry.item.kind,
        id: entry.item.id,
        state: entry.state,
        digest: ExtensionDigest.short(entry.item.tree.digest),
        ...(entry.state === "changed" && entry.approved ? { approvedDigest: ExtensionDigest.short(entry.approved.digest) } : {}),
        ...(entry.approved ? { approvedAt: entry.approved.approvedAt, how: entry.approved.how } : {}),
        ...(entry.reason ? { reason: entry.reason } : {}),
      }))

    /** Loads the registry of a kind again, so what is loaded is what the disk and the approvals say now. */
    const reloadKind = (kind: ExtensionDigest.Kind) =>
      kind === "skill"
        ? OwnSkills.refresh().pipe(Effect.provideService(FSUtil.Service, fs), Effect.andThen(skills.reload()), Effect.ignore)
        : kind === "agent"
          ? ctx.agent.reload().pipe(Effect.ignore)
          : mcp.reload().pipe(Effect.ignore)

    const overview = Effect.fn("MollyExtensions.overview")(function* (): Effect.fn.Return<MollyExtensions.Overview> {
      // An extension edited (or approved) since it was loaded is loaded again first, so the page shows what runs.
      const checked = ExtensionDigest.check()
      const drifted = ExtensionDigest.drifted(checked)
      for (const kind of drifted) yield* reloadKind(kind)
      const entries = yield* config.entries()
      const current = gate(entries)
      const disabled = ExtensionsStore.readDisabled()
      const files = [
        ...new Set([...current.project.values()].flatMap((defined) => (defined.file ? [tilde(defined.file)] : []))),
      ]
      const store = ExtensionsStore.readMcp()
      const own = ExtensionsStore.definedBy(entries, (document) => !isProject(document))
      const servers = [...current.project].map(([name, defined]): MollyExtensions.ApprovalServer => {
        const replaced = store.servers[name] ? ExtensionsStore.serversFile() : own.get(name)?.file

        return {
          name,
          transport: defined.config.type === "remote" ? "http" : "stdio",
          target: ExtensionsStore.approvalTarget(defined.config),
          headerNames: defined.config.type === "remote" ? Object.keys(defined.config.headers ?? {}) : [],
          envNames: defined.config.type === "local" ? Object.keys(defined.config.environment ?? {}) : [],
          ...(defined.file ? { file: tilde(defined.file) } : {}),
          ...(replaced ? { replaces: tilde(replaced) } : {}),
        }
      })
      const problems = [
        ...store.problems.map((problem) => ({ file: "servers" as const, ...problem })),
        ...disabled.problems.map((problem) => ({ file: "disabled" as const, ...problem })),
      ]

      return {
        directory,
        mcp: yield* mcpRows(entries),
        approval: { state: current.state, ...(current.hash ? { hash: current.hash } : {}), files, servers },
        pluginsOff: [...disabled.plugins],
        pluginsLocked: [...guarded],
        skills: yield* skillRows(entries),
        integrity: integrityRows(drifted.length > 0 ? ExtensionDigest.check() : checked),
        problems,
        home: MollyHome.dir(),
      }
    })

    /** A write to one of the user's files. A damaged one is refused with its own words, never written over. */
    const persist = <E>(call: { readonly error: (type: "invalid", message: string, data: { readonly reason: string }) => E }, run: () => void) =>
      Effect.try({ try: run, catch: (error) => error }).pipe(
        Effect.catch((error) =>
          error instanceof ExtensionsStore.DamagedStore
            ? Effect.fail(call.error("invalid", error.message, { reason: "damaged" }))
            : Effect.die(error),
        ),
      )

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
            // `persist` fails with `invalid` only; this method has a second error, so hand it just that one.
            const failing = { error: (_type: "invalid", message: string, data: { readonly reason: string }) => call.error("invalid", message, data) }
            if (!ExtensionsStore.NAME.test(trimmed))
              return yield* Effect.fail(call.error("invalid", "A name has letters, digits, - and _ (up to 64).", { reason: "name" }))
            const made = ExtensionsStore.fromInput(server)
            if ("problem" in made) return yield* Effect.fail(call.error("invalid", made.problem, { reason: made.problem }))
            const store = ExtensionsStore.readMcp()
            const entries = yield* config.entries()
            // A name the user's config files already define is theirs to edit by hand; the page does not shadow it.
            if (!(trimmed in store.servers) && gate(entries).project.has(trimmed) && gate(entries).state !== "trusted")
              return yield* Effect.fail(
                call.error("invalid", `The project defines a server called "${trimmed}" that waits for your approval. Pick another name.`, { reason: "exists" }),
              )
            if (!(trimmed in store.servers) && ExtensionsStore.definedBy(entries, () => true).has(trimmed))
              return yield* Effect.fail(
                call.error("invalid", `"${trimmed}" is defined in a config file. Pick another name, or edit that file.`, { reason: "exists" }),
              )
            yield* persist(failing, () => ExtensionsStore.writeMcp({ kept: store.kept,
                  servers: { ...store.servers, [trimmed]: made.config },
                  off: store.off.filter((item) => item !== trimmed),
                }))
            // The user typed this definition and pressed save: that is the approval. Content that cannot be pinned is not
            // approved, so the server stays held; say so instead of letting the page show a plain "saved".
            const approved = yield* Effect.try({ try: () => ExtensionDigest.approve("mcp", trimmed, "page"), catch: (error) => error }).pipe(Effect.orDie)
            yield* mcp.reload()
            if (!approved.ok)
              return yield* Effect.fail(
                call.error("blocked", "The server was saved, but its content cannot be pinned, so it waits for review and does not connect yet.", {
                  reason: ExtensionDigest.heldReason("mcp", trimmed) ?? "keyUnavailable",
                }),
              )
          }).pipe(Semaphore.withPermit(writing), Effect.andThen(overview)),

        mcpRemove: ({ name }, call) =>
          Effect.gen(function* () {
            const store = ExtensionsStore.readMcp()
            if (!(name in store.servers))
              return yield* Effect.fail(call.error("invalid", `"${name}" is not one of your servers.`, { reason: "unknown" }))
            const { [name]: _removed, ...rest } = store.servers
            yield* persist(call, () => ExtensionsStore.writeMcp({ kept: store.kept, servers: rest, off: store.off.filter((item) => item !== name) }))
            yield* persist(call, () => ExtensionDigest.forget("mcp", name))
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
            yield* persist(call, () => ExtensionsStore.writeMcp({ kept: store.kept, servers: store.servers, off: [...off] }))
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
              return yield* Effect.fail(
                call.error("invalid", row.editable ? "Its definition changed since you approved it. Review and approve it first." : "The project's servers wait for approval.", { reason: "waiting" }),
              )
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

        integrityReview: ({ kind, id }, call) =>
          Effect.sync(() => ExtensionDigest.check([kind], id)[0]).pipe(
            Effect.flatMap((entry) =>
              entry
                ? Effect.succeed<MollyExtensions.IntegrityReview>({
                    kind,
                    id,
                    state: entry.state,
                    digest: entry.item.tree.digest,
                    ...(entry.state === "changed" && entry.approved ? { approvedDigest: ExtensionDigest.short(entry.approved.digest) } : {}),
                    ...(entry.approved ? { approvedAt: entry.approved.approvedAt, how: entry.approved.how } : {}),
                    // What cannot be pinned has no parts to list: the reason says what to fix. After a key change every value part differs
                    // for that reason alone, so the list would say nothing: the card shows the server's target instead.
                    changes: entry.state === "approved" || entry.item.blocked || entry.reason === "keyChanged" ? [] : ExtensionDigest.diff(entry.approved?.parts, entry.item.tree.parts),
                    ...(entry.item.config ? { target: ExtensionsStore.target(entry.item.config) } : {}),
                    ...(entry.reason ? { reason: entry.reason } : {}),
                  })
                : Effect.fail(call.error("unknown", `There is no ${kind} called "${id}".`, {})),
            ),
          ),

        integrityApprove: ({ kind, id, digest }, call) =>
          Effect.gen(function* () {
            const done = yield* Effect.try({ try: () => ExtensionDigest.approve(kind, id, "review", undefined, digest), catch: (error) => error }).pipe(Effect.orDie)
            if (!done.ok)
              return yield* Effect.fail(
                done.reason === "stale"
                  ? call.error("stale", "The content changed since it was shown.", {})
                  : done.reason === "blocked"
                    ? call.error("blocked", "Its content cannot be pinned, so there is nothing to approve.", {})
                    : call.error("unknown", `There is no ${kind} called "${id}".`, {}),
              )
            yield* reloadKind(kind)
          }).pipe(Semaphore.withPermit(writing), Effect.andThen(overview)),

        pluginSetEnabled: ({ id, enabled }, call) =>
          Effect.gen(function* () {
            if (guarded.has(id))
              return yield* Effect.fail(call.error("invalid", "This plugin keeps safety rules in force, or is the one behind this page, and cannot be switched off.", { reason: "locked" }))
            if (!/^[A-Za-z0-9@._/:-]{1,200}$/.test(id))
              return yield* Effect.fail(call.error("invalid", "That is not a plugin id.", { reason: "id" }))
            const disabled = ExtensionsStore.readDisabled()
            const plugins = new Set(disabled.plugins)
            if (enabled) plugins.delete(id)
            else plugins.add(id)
            yield* persist(call, () => ExtensionsStore.writeDisabled({ plugins: [...plugins], skills: disabled.skills }))
          }).pipe(Semaphore.withPermit(writing), Effect.andThen(overview)),

        repairStore: ({ file }, call) =>
          Effect.gen(function* () {
            const damaged = (file === "servers" ? ExtensionsStore.readMcp().problems : ExtensionsStore.readDisabled().problems).some((problem) => problem.damaged)
            if (!damaged) return yield* Effect.fail(call.error("invalid", "That file is not damaged.", { reason: "intact" }))
            if (!ExtensionsStore.moveAside(file)) return yield* Effect.fail(call.error("invalid", "The file could not be moved aside.", { reason: "move" }))
            yield* mcp.reload()
            yield* skills.reload()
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
            yield* persist(call, () => ExtensionsStore.writeDisabled({ plugins: disabled.plugins, skills: [...list] }))
            yield* skills.reload()
          }).pipe(Semaphore.withPermit(writing), Effect.andThen(overview)),
      })
      .pipe(Effect.catchCause((cause) => Effect.logWarning("the molly extensions RPC is unavailable", { cause })))
  }),
})

/**
 * The user's own servers and the page's off switch, as a transform on the MCP set, and the judgement of the project's
 * servers the page shows. `events` is the config update feed. Split from the plugin so a test can register it beside the
 * config plugin without the rest of the plugin context.
 *
 * It does not decide what a project's servers may do: that is `ConfigMcpPlugin`, which builds the set from the gated
 * documents (`ExtensionsStore.gatedDocuments`) on its own snapshot of the config, so the approval and the servers
 * cannot come from two readings of the files.
 */
export const registerMcp = Effect.fn("MollyExtensions.registerMcp")(function* (
  events: Stream.Stream<{ readonly type: string }, unknown>,
) {
  const config = yield* Config.Service
  const mcp = yield* Mcp.Service
  // The same way the MCP config plugin keeps its entries: refreshed on every config update, then the set is rebuilt. A
  // transform runs synchronously, so it cannot read them itself. Only the timeout defaults come from here.
  const loaded = { entries: [] as Entry[] }
  yield* events.pipe(
    Stream.filter((event) => event.type === "config.updated"),
    Stream.runForEach(() =>
      config.entries().pipe(
        Effect.tap((entries) => Effect.sync(() => (loaded.entries = entries))),
        Effect.andThen(mcp.reload()),
        Effect.catchCause((cause) => Effect.logError("failed to reload the user's MCP servers", { cause })),
      ),
    ),
    Effect.ignore,
    Effect.forkScoped({ startImmediately: true }),
  )
  loaded.entries = yield* config.entries()

  yield* mcp.transform((editor) => {
    const timeout = ExtensionsStore.timeoutDefaults(loaded.entries)
    const merged = (config: McpSchema.ServerConfig) => ({ ...config, timeout: { ...timeout, ...config.timeout } })

    // The servers the user added on the page are theirs: they replace a config server of the same name.
    // One whose definition is not the one the user approved is left out until they review it (Settings > Extensions).
    const store = ExtensionsStore.readMcp()
    const { allowed } = ExtensionDigest.gate("mcp", Object.entries(store.servers), ([name]) => name)
    for (const [name, config] of allowed) editor.set(name, merged(config))

    // The switch on the page, for any server.
    for (const name of store.off) editor.update(name, (server) => void (server.disabled = true))
  })
})

export const MCP_PLUGIN_ID = "molly.mcp"

/**
 * `registerMcp` as a plugin of its own. It is registered right after the MCP config plugin and before the codemode defaults
 * and the policy plugin, so a server added on the page is governed by them like a configured one (a name the policy denies
 * stays denied, and the codemode defaults apply).
 */
export const McpPlugin = define({
  id: MCP_PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    yield* registerMcp(ctx.event.subscribe({ types: ["config.updated"] }))
  }),
})

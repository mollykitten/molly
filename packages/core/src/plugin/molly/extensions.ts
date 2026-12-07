export * as MollyExtensionsPlugin from "./extensions.js"

import { randomUUID } from "node:crypto"
import { readdirSync } from "node:fs"
import path from "node:path"
import { define } from "@opencode/plugin/effect/plugin"
import type { Document, Entry } from "@opencode/schema/config"
import type { Mcp as McpSchema } from "@opencode/schema/mcp"
import { MollyExtensions } from "@opencode/schema/molly-extensions"
import { Tool } from "@opencode/schema/tool"
import { TeamRoles } from "@molly/plugin-team/roles"
import { tilde } from "@molly/plugin-sandbox/user-config"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Deferred, Effect, Exit, Result, Semaphore, Stream } from "effect"
import { Config } from "../../config.js"
import { Location } from "../../location.js"
import { Mcp } from "../../mcp/index.js"
import { Skill } from "../../skill.js"
import { SkillFile } from "../../config/plugin/skill-file.js"
import { SkillScan } from "../../config/plugin/skill-scan.js"
import { ClaudeSources } from "./claude-import-sources.js"
import { ClaudeStore } from "./claude-import-store.js"
import { ExtensionDigest } from "./extension-digest.js"
import { ExtensionsStore } from "./extensions-store.js"
import { JudgeTrust } from "./judge-trust.js"
import { MollyHome } from "./home.js"
import { MollySettings } from "./molly-settings.js"
import { OwnSkills } from "./own-skills.js"

export const PLUGIN_ID = "molly.extensions"

/** The most tools one server lists on the page; a server with more says how many. */
const MAX_TOOLS = 200

/** A write the page or a settings card asked for, refused: the message is the person's to read. */
type Invalid = { readonly type: "invalid"; readonly message: string; readonly reason: string }
/** A server saved whose content cannot be pinned: it waits for review. */
type Blocked = { readonly type: "blocked"; readonly message: string; readonly reason: MollyExtensions.IntegrityReason }

const invalid = (message: string, reason: string): Invalid => ({ type: "invalid", message, reason })

/**
 * `molly_settings` proposals waiting for their card, by id. One per process, not per folder: the window that answers the
 * card may run in another folder's instance of this plugin than the session that proposed. An entry lives only while its
 * tool call waits; only `settingsApply` marks one applied.
 */
type Proposal = {
  readonly sessionID: string
  readonly change: MollySettings.Change
  readonly hash: string
  readonly fields: readonly MollySettings.Field[]
  state: "pending" | "applying" | "applied"
  held?: MollyExtensions.IntegrityReason
  /** Done when the Apply that is running finishes, either way: the tool waits on it before it says what happened. */
  settled?: Deferred.Deferred<void>
}
const proposals = new Map<string, Proposal>()
/** More waiting cards than anyone answers; past it a new proposal is refused, not an old one dropped. */
const MAX_PROPOSALS = 64
/** One session's share of them, so a session that proposes in a loop does not leave the others no room. */
export const MAX_PROPOSALS_PER_SESSION = 4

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
    const persist = (run: () => void) =>
      Effect.try({ try: run, catch: (error) => error }).pipe(
        Effect.catch((error) =>
          error instanceof ExtensionsStore.DamagedStore ? Effect.fail(invalid(error.message, "damaged")) : Effect.die(error),
        ),
      )

    const known = Effect.fn("MollyExtensions.knownServer")(function* (name: string) {
      const rows = yield* mcpRows(yield* config.entries())
      return rows.find((row) => row.name === name)
    })

    // --- the writes: the page's RPC and a settings card both go through these, under the same lock ----------------------
    // The caller holds `writing`.

    const saveServer = Effect.fn("MollyExtensions.saveServer")(function* (name: string, server: MollyExtensions.McpInput) {
      const trimmed = name.trim()
      if (!ExtensionsStore.NAME.test(trimmed)) return yield* Effect.fail(invalid("A name has letters, digits, - and _ (up to 64).", "name"))
      const made = ExtensionsStore.fromInput(server)
      if ("problem" in made) return yield* Effect.fail(invalid(made.problem, made.problem))
      const store = ExtensionsStore.readMcp()
      const entries = yield* config.entries()
      // A name the user's config files already define is theirs to edit by hand; the page does not shadow it.
      if (!(trimmed in store.servers) && gate(entries).project.has(trimmed) && gate(entries).state !== "trusted")
        return yield* Effect.fail(invalid(`The project defines a server called "${trimmed}" that waits for your approval. Pick another name.`, "exists"))
      if (!(trimmed in store.servers) && ExtensionsStore.definedBy(entries, () => true).has(trimmed))
        return yield* Effect.fail(invalid(`"${trimmed}" is defined in a config file. Pick another name, or edit that file.`, "exists"))
      yield* persist(() =>
        ExtensionsStore.writeMcp({
          kept: store.kept,
          servers: { ...store.servers, [trimmed]: made.config },
          off: store.off.filter((item) => item !== trimmed),
        }),
      )
      // The user typed this definition and pressed save (or applied the card that showed it): that is the approval. Content
      // that cannot be pinned is not approved, so the server stays held; say so instead of a plain "saved".
      const approved = yield* Effect.try({ try: () => ExtensionDigest.approve("mcp", trimmed, "page"), catch: (error) => error }).pipe(Effect.orDie)
      yield* mcp.reload()
      if (!approved.ok)
        return yield* Effect.fail<Blocked>({
          type: "blocked",
          message: "The server was saved, but its content cannot be pinned, so it waits for review and does not connect yet.",
          reason: ExtensionDigest.heldReason("mcp", trimmed) ?? "keyUnavailable",
        })
    })

    const removeServer = Effect.fn("MollyExtensions.removeServer")(function* (name: string) {
      const store = ExtensionsStore.readMcp()
      if (!(name in store.servers)) return yield* Effect.fail(invalid(`"${name}" is not one of your servers.`, "unknown"))
      const { [name]: _removed, ...rest } = store.servers
      yield* persist(() => ExtensionsStore.writeMcp({ kept: store.kept, servers: rest, off: store.off.filter((item) => item !== name) }))
      yield* persist(() => ExtensionDigest.forget("mcp", name))
      yield* mcp.reload()
    })

    const setServerEnabled = Effect.fn("MollyExtensions.setServerEnabled")(function* (name: string, enabled: boolean) {
      const row = yield* known(name)
      if (!row) return yield* Effect.fail(invalid(`There is no server called "${name}".`, "unknown"))
      const store = ExtensionsStore.readMcp()
      const off = new Set(store.off)
      if (enabled) off.delete(name)
      else off.add(name)
      yield* persist(() => ExtensionsStore.writeMcp({ kept: store.kept, servers: store.servers, off: [...off] }))
      yield* mcp.reload()
      // A server switched off at runtime stays off until connected; switching it on connects it now.
      if (enabled && row.state !== "waiting") yield* mcp.connect(name).pipe(Effect.ignore)
      if (!enabled) yield* mcp.disconnect(name).pipe(Effect.ignore)
    })

    const setPluginEnabled = Effect.fn("MollyExtensions.setPluginEnabled")(function* (id: string, enabled: boolean) {
      if (guarded.has(id))
        return yield* Effect.fail(invalid("This plugin keeps safety rules in force, or is the one behind this page, and cannot be switched off.", "locked"))
      if (!/^[A-Za-z0-9@._/:-]{1,200}$/.test(id)) return yield* Effect.fail(invalid("That is not a plugin id.", "id"))
      const disabled = ExtensionsStore.readDisabled()
      const plugins = new Set(disabled.plugins)
      if (enabled) plugins.delete(id)
      else plugins.add(id)
      yield* persist(() => ExtensionsStore.writeDisabled({ plugins: [...plugins], skills: disabled.skills }))
    })

    const setSkillEnabled = Effect.fn("MollyExtensions.setSkillEnabled")(function* (id: string, enabled: boolean) {
      const rows = yield* skillRows(yield* config.entries())
      if (!rows.some((row) => row.id === id)) return yield* Effect.fail(invalid(`There is no skill called "${id}".`, "unknown"))
      const disabled = ExtensionsStore.readDisabled()
      const list = new Set(disabled.skills)
      if (enabled) list.delete(id)
      else list.add(id)
      yield* persist(() => ExtensionsStore.writeDisabled({ plugins: disabled.plugins, skills: [...list] }))
      yield* skills.reload()
    })

    /**
     * A skill, a role or the global instructions, written the way an import the user confirmed writes them (the import
     * store's writers), then approved as what the card showed, and loaded again. The global instructions are not pinned,
     * like an imported `CLAUDE.md`.
     */
    const writeText = Effect.fn("MollyExtensions.writeText")(function* (
      apply: Extract<MollySettings.Apply, { op: "skill_save" | "agent_save" | "instructions_save" }>,
    ) {
      if (apply.op === "instructions_save") {
        yield* Effect.try({ try: () => ClaudeStore.writeInstructions(apply.text, "write"), catch: () => invalid("The global AGENTS.md could not be written.", "write") })
        return undefined
      }
      const kind = apply.op === "skill_save" ? "skill" : "agent"
      yield* Effect.try({
        try: () => (apply.op === "skill_save" ? ClaudeStore.writeSkillFolder(apply.id, apply.files) : ClaudeStore.writeAgentFile(apply.id, apply.text)),
        // A failed write names a path; the message stays out of the reply.
        catch: () => invalid(`The ${kind} could not be written.`, "write"),
      })
      const approved = yield* Effect.try({ try: () => ExtensionDigest.approve(kind, apply.id, "page"), catch: (error) => error }).pipe(Effect.orDie)
      yield* reloadKind(kind)
      return approved.ok ? undefined : ExtensionDigest.heldReason(kind, apply.id) ?? "keyUnavailable"
    })

    // --- molly_settings -------------------------------------------------------------------------------------------

    /** Molly's settings as they are now, for checking a proposal: the same rows the page shows, and the files of `$MOLLY_HOME`. */
    const settingsWorld = Effect.fn("MollyExtensions.settingsWorld")(function* (): Effect.fn.Return<MollySettings.World> {
      const entries = yield* config.entries()
      const current = gate(entries)
      const defined = ExtensionsStore.definedBy(entries, () => true)
      const agents = yield* ctx.agent.list().pipe(
        Effect.map((output) => output.data.map((agent) => String(agent.id))),
        Effect.orElseSucceed(() => [] as string[]),
      )
      const plugins = yield* ctx.plugin.list().pipe(
        Effect.map((output) => output.data.map((plugin) => String(plugin.id))),
        Effect.orElseSucceed(() => [] as string[]),
      )
      const instructions = ClaudeSources.readRegular(MollyHome.instructions(), ClaudeSources.MAX_TEXT * 4)
      const disabled = ExtensionsStore.readDisabled()
      return {
        mcp: yield* mcpRows(entries),
        store: ExtensionsStore.readMcp(),
        skills: yield* skillRows(entries),
        ownSkills: new Set(ClaudeStore.readStoredSkills().keys()),
        agents,
        ownAgents: new Map(ClaudeStore.readStoredAgents().map((agent) => [agent.id, agent.text] as const)),
        roles: new Set(agents.filter((id) => TeamRoles.byID(id) !== undefined)),
        ...(instructions.kind === "text" ? { instructions: instructions.text } : {}),
        ...(instructions.kind === "refused" ? { instructionsRefused: instructions.reason } : {}),
        onDisk: (kind, id) => {
          const wanted = (kind === "skill" ? id : `${id}.md`).toLowerCase()
          const names = Result.try(() => readdirSync(kind === "skill" ? MollyHome.skills() : MollyHome.agents()))
          const found = Result.isSuccess(names) ? names.success.find((name) => name.toLowerCase() === wanted) : undefined
          return found === undefined ? undefined : kind === "skill" ? found : found.slice(0, -".md".length)
        },
        integrity: new Map(ExtensionDigest.check().map((entry) => [`${entry.item.kind}:${entry.item.id}`, { state: entry.state, digest: entry.item.tree.digest }] as const)),
        plugins,
        pluginsOff: disabled.plugins,
        pluginsLocked: [...guarded],
        definedElsewhere: (name) => (current.project.has(name) && current.state !== "trusted") || defined.has(name),
        skillFiles: (id) => ClaudeSources.readSkillFolder(path.join(MollyHome.skills(), id)),
      }
    })

    /** Writes a proposal as its card showed it, with the values the person typed. The caller holds `writing`. */
    const applyProposal = Effect.fn("MollyExtensions.applyProposal")(function* (apply: MollySettings.Apply, typed: Readonly<Record<string, string>>) {
      switch (apply.op) {
        case "mcp_save": {
          const server = MollySettings.withValues(apply.server, apply.fields, typed, ExtensionsStore.readMcp().servers[apply.name], apply.kept)
          return yield* saveServer(apply.name, server).pipe(
            Effect.as(undefined),
            Effect.catch((error) => (error.type === "blocked" ? Effect.succeed(error.reason) : Effect.fail(error))),
          )
        }
        case "mcp_remove":
          return yield* removeServer(apply.name).pipe(Effect.as(undefined))
        case "mcp_enable":
          return yield* setServerEnabled(apply.id, apply.enabled).pipe(Effect.as(undefined))
        case "skill_enable":
          return yield* setSkillEnabled(apply.id, apply.enabled).pipe(Effect.as(undefined))
        case "plugin_enable":
          return yield* setPluginEnabled(apply.id, apply.enabled).pipe(Effect.as(undefined))
        default:
          return yield* writeText(apply)
      }
    })

    // A proposal is always a question to a person: no allow rule, no permission mode and no reviewer answers it. A deny
    // (a role closed to everything, the user's own rule) stays a deny.
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.sync(() => {
        if (event.action !== MollySettings.ACTION || event.effect === "deny") return
        event.effect = "ask"
      }),
    )

    const failure = (message: string) => new Tool.Error({ message })

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name: MollySettings.NAME,
          options: { codemode: false },
          description: MollySettings.description,
          input: MollySettings.Input,
          output: MollySettings.Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              const world = yield* settingsWorld()
              if (input.action === "show") {
                const text = MollySettings.show(world)
                return { output: { text }, content: text }
              }
              if (!input.change) return yield* failure("propose needs a change.")
              const planned = MollySettings.plan(input.change, world)
              if ("refused" in planned) return yield* failure(planned.refused)
              if (proposals.size >= MAX_PROPOSALS) return yield* failure("Too many settings cards are waiting. Wait for the person to answer them.")
              const own = [...proposals.values()].filter((item) => item.sessionID === context.sessionID).length
              if (own >= MAX_PROPOSALS_PER_SESSION)
                return yield* failure(`This session already has ${own} settings cards waiting. Wait for the person to answer them before proposing another.`)
              const id = randomUUID()
              const hash = MollySettings.hash(planned.card, world)
              const fields = planned.apply.op === "mcp_save" ? planned.apply.fields : []
              const proposal: Proposal = { sessionID: context.sessionID, change: input.change, hash, fields, state: "pending" }
              proposals.set(id, proposal)
              const card: MollyExtensions.SettingsCard = { ...planned.card, id, hash }
              const answered = yield* Effect.gen(function* () {
                const exit = yield* ctx.permission
                  .assert({
                    sessionID: context.sessionID,
                    agent: context.agent,
                    action: MollySettings.ACTION,
                    resources: [`${planned.card.change}:${planned.card.subject}`],
                    // No `save`: "always" is never offered for a settings card, and an answer is never remembered.
                    metadata: { settings: card },
                    source: { type: "tool", messageID: context.messageID, id: context.id },
                  })
                  .pipe(Effect.exit)
                // The card can close while its Apply is still writing (the request was cancelled, the answer failed): what
                // the model is told comes from the proposal, never from how the card closed.
                if (proposal.state === "applying" && proposal.settled) yield* Deferred.await(proposal.settled).pipe(Effect.timeoutOption("30 seconds"))
                return exit
              }).pipe(Effect.ensuring(Effect.sync(() => proposals.delete(id))))
              const what = `${planned.card.change.replace("_", " ")} ${planned.card.subject}`
              if (proposal.state === "applying") {
                const text = `Unknown: ${what}. The card closed while Apply was still writing, so the change may or may not be saved. Tell the person to check it in Settings > Extensions.`
                return { output: { text }, content: text }
              }
              if (proposal.state !== "applied") {
                // A rejection or a failure of the card is the reply the model gets, as it is for any tool.
                if (Exit.isFailure(answered)) return yield* Effect.failCause(answered.cause)
                const text = `Not applied: ${what}. A settings change is written only by the Apply button on its card in the Molly window, and that did not happen. Nothing changed.`
                return { output: { text }, content: text }
              }
              // The card may have been answered from another folder's window: this session's registries load the change too.
              if (planned.apply.op === "skill_save" || planned.apply.op === "skill_enable") yield* reloadKind("skill")
              if (planned.apply.op === "agent_save") yield* reloadKind("agent")
              if (planned.apply.op.startsWith("mcp_")) yield* reloadKind("mcp")
              const text = proposal.held
                ? `Applied: ${what}. Its content cannot be pinned (${proposal.held}), so it waits for review in Settings > Extensions and is not loaded yet.`
                : `Applied: ${what}.`
              return { output: { text }, content: text }
            }),
        })
      })
      .pipe(Effect.orDie)

    yield* ctx.rpc
      .register(MollyExtensions.Definition, {
        overview: () => overview(),

        mcpSave: ({ name, server }, call) =>
          saveServer(name, server).pipe(
            Effect.mapError((error) =>
              error.type === "blocked"
                ? call.error("blocked", error.message, { reason: error.reason })
                : call.error("invalid", error.message, { reason: error.reason }),
            ),
            Semaphore.withPermit(writing),
            Effect.andThen(overview),
          ),

        mcpRemove: ({ name }, call) =>
          removeServer(name).pipe(
            Effect.mapError((error) => call.error("invalid", error.message, { reason: error.reason })),
            Semaphore.withPermit(writing),
            Effect.andThen(overview),
          ),

        mcpSetEnabled: ({ name, enabled }, call) =>
          setServerEnabled(name, enabled).pipe(
            Effect.mapError((error) => call.error("invalid", error.message, { reason: error.reason })),
            Semaphore.withPermit(writing),
            Effect.andThen(overview),
          ),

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
          setPluginEnabled(id, enabled).pipe(
            Effect.mapError((error) => call.error("invalid", error.message, { reason: error.reason })),
            Semaphore.withPermit(writing),
            Effect.andThen(overview),
          ),

        repairStore: ({ file }, call) =>
          Effect.gen(function* () {
            const damaged = (file === "servers" ? ExtensionsStore.readMcp().problems : ExtensionsStore.readDisabled().problems).some((problem) => problem.damaged)
            if (!damaged) return yield* Effect.fail(call.error("invalid", "That file is not damaged.", { reason: "intact" }))
            if (!ExtensionsStore.moveAside(file)) return yield* Effect.fail(call.error("invalid", "The file could not be moved aside.", { reason: "move" }))
            yield* mcp.reload()
            yield* skills.reload()
          }).pipe(Semaphore.withPermit(writing), Effect.andThen(overview)),

        skillSetEnabled: ({ id, enabled }, call) =>
          setSkillEnabled(id, enabled).pipe(
            Effect.mapError((error) => call.error("invalid", error.message, { reason: error.reason })),
            Semaphore.withPermit(writing),
            Effect.andThen(overview),
          ),

        settingsApply: ({ id, hash, values }, call) =>
          Effect.gen(function* () {
            const proposal = proposals.get(id)
            if (!proposal || proposal.state !== "pending") return yield* Effect.fail(call.error("unknown", "There is no settings card waiting with that id.", {}))
            // Only the card's own fields are taken; a value for anything else is refused, never written.
            const extra = Object.keys(values).find((name) => !proposal.fields.some((field) => field.name === name))
            if (extra !== undefined) return yield* Effect.fail(call.error("invalid", "A value was sent for a field the card does not have.", { reason: "field" }))
            if (hash !== proposal.hash) return yield* Effect.fail(call.error("stale", "The card changed since it was shown.", {}))
            // Taken before anything yields: the map is shared by every folder's plugin, each with its own lock, so a second
            // Apply of the same card finds it taken.
            proposal.state = "applying"
            const settled = Deferred.makeUnsafe<void>()
            proposal.settled = settled
            return yield* Effect.gen(function* () {
              // Checked again against the settings as they are now: what the card showed must still be what would be written.
              const world = yield* settingsWorld()
              const planned = MollySettings.plan(proposal.change, world)
              if ("refused" in planned || MollySettings.hash(planned.card, world) !== proposal.hash)
                return yield* Effect.fail(call.error("stale", "The setting changed since the card was shown. Nothing was written.", {}))
              const held = yield* applyProposal(planned.apply, values).pipe(
                Effect.mapError((error) => call.error("invalid", error.message, { reason: error.reason })),
              )
              proposal.state = "applied"
              if (held) proposal.held = held
              return {}
            }).pipe(
              // Anything short of a finished write (a refusal, a failure, an interruption) leaves the card to answer again.
              Effect.onExit((exit) =>
                Effect.sync(() => {
                  if (exit._tag === "Failure" && proposal.state === "applying") proposal.state = "pending"
                }).pipe(Effect.andThen(Deferred.succeed(settled, undefined))),
              ),
            )
          }).pipe(Semaphore.withPermit(writing)),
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

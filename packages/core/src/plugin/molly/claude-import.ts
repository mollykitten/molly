export * as MollyClaudeImportPlugin from "./claude-import.js"

import os from "node:os"
import { define } from "@opencode/plugin/effect/plugin"
import { TeamModels } from "@opencode/plugin-team/models"
import { TeamSlots } from "@opencode/plugin-team/slots"
import { Agent } from "../../agent.js"
import { MollyClaudeImport } from "@opencode/schema/molly-claude-import"
import { MollyOnboarding } from "@opencode/schema/molly-onboarding"
import { writeFileAtomic } from "@opencode/plugin-molly-sandbox/user-config"
import { Effect, Semaphore } from "effect"
import { Config } from "../../config.js"
import { Mcp } from "../../mcp/index.js"
import { Skill } from "../../skill.js"
import { SkillFile } from "../../config/plugin/skill-file.js"
import { SkillScan } from "../../config/plugin/skill-scan.js"
import { FSUtil } from "@opencode/util/fs-util"
import { ClaudeModels } from "./claude-import-models.js"
import { ClaudeSources } from "./claude-import-sources.js"
import { ClaudeStore } from "./claude-import-store.js"
import { ExtensionsStore } from "./extensions-store.js"
import { MollyHome } from "./home.js"

export const PLUGIN_ID = "molly.claude-import"

/**
 * Bringing a Claude Code setup over (`MollyClaudeImport` in `@opencode/schema`), and loading what was brought.
 *
 * The RPC has two methods and both are for the window the user is looking at: `scan` reads the Claude files now (and only
 * the sources it is asked for), `apply` copies the items the user ticked into `$MOLLY_HOME` and remembers where they came
 * from (`$MOLLY_HOME/imports/claude.json`). Neither is in Code Mode's route list (`codemode/api-policy.ts`), the launch
 * secret and the sandbox's port rule keep agents away from the API, and a shell request that names this RPC is refused as
 * a second line (`ExtensionsStore.reachesRpc`).
 *
 * The loading half is the plain one: agents of `$MOLLY_HOME/agents` and skills of `$MOLLY_HOME/skills` are added to the
 * registries here, before the config plugins, so anything a project or a config file defines under the same id wins. This
 * plugin never opens a file of Claude's after an import.
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const mcp = yield* Mcp.Service
    const skills = yield* Skill.Service
    const fs = yield* FSUtil.Service
    const writing = Semaphore.makeUnsafe(1)

    let publish: Effect.Effect<void> = Effect.void

    // --- loading what was imported -----------------------------------------------------------------------------------

    yield* ctx.agent.transform((editor) => {
      for (const stored of ClaudeStore.readStoredAgents()) {
        const markdown = ClaudeSources.parseMarkdown(stored.text)
        if (!markdown) continue
        const data = markdown.data
        const description = typeof data.description === "string" ? data.description : undefined
        const model = typeof data.model === "string" ? data.model : undefined
        const slash = model ? model.indexOf("/") : -1
        const tools = typeof data["claude-tools"] === "string" ? data["claude-tools"].split(",").map((item) => item.trim()) : undefined
        const disallowed = typeof data["claude-disallowed-tools"] === "string" ? data["claude-disallowed-tools"].split(",").map((item) => item.trim()) : undefined
        const rules = ClaudeStore.rulesFor(tools, disallowed).rules
        editor.update(Agent.ID.make(stored.id), (agent) => {
          agent.name = Agent.Name.make(stored.id)
          if (description) agent.description = description
          agent.mode = "subagent"
          if (model && slash > 0) agent.model = { providerID: model.slice(0, slash) as never, id: model.slice(slash + 1) as never }
          agent.system = markdown.body.trim()
          agent.permissions.push(...rules)
        })
      }
    })

    // The skills folder is scanned here, in an effect, and the registry's transform only adds what was found.
    let ownSkills: Skill.Info[] = []
    const refreshSkills = Effect.fn("MollyClaudeImport.refreshSkills")(function* () {
      const root = MollyHome.skills()
      const found: Skill.Info[] = []
      const resolved = yield* fs.realPath(root).pipe(Effect.orElseSucceed(() => undefined))
      if (resolved) {
        for (const file of yield* SkillScan.scan(resolved).pipe(Effect.provideService(FSUtil.Service, fs), Effect.orElseSucceed(() => [] as string[]))) {
          const read = ClaudeSources.readRegular(file, ClaudeSources.MAX_TEXT)
          if (read.kind !== "text") continue
          const parsed = SkillFile.parse(resolved, file, read.text)
          if (parsed._tag === "Parsed") found.push(parsed.skill)
        }
      }
      ownSkills = found
    })
    yield* refreshSkills()
    yield* skills.transform((editor) => {
      for (const skill of ownSkills) editor.add(skill)
    })

    // --- what Molly has now ------------------------------------------------------------------------------------------

    const models = Effect.fn("MollyClaudeImport.models")(function* () {
      const listed = yield* ctx.model.list().pipe(
        Effect.map((output) => output.data),
        Effect.orElseSucceed(() => []),
      )
      const slots = TeamSlots.load().value
      return { available: new Set(listed.map(TeamModels.ref)), slots } satisfies ClaudeModels.Context
    })

    const existing = Effect.fn("MollyClaudeImport.existing")(function* () {
      const storedAgents = ClaudeStore.readStoredAgents()
      const stored = new Map(storedAgents.map((agent) => [agent.id, agent.text] as const))
      const liveAgents = yield* ctx.agent.list().pipe(
        Effect.map((output) => output.data.map((agent) => String(agent.id))),
        Effect.orElseSucceed(() => [] as string[]),
      )
      const storedSkills = ClaudeStore.readStoredSkills()
      const liveSkills = yield* skills.list().pipe(Effect.map((list) => list.map((skill) => String(skill.id))), Effect.orElseSucceed(() => [] as string[]))
      const store = ExtensionsStore.readMcp()
      const entries = yield* config.entries().pipe(Effect.orElseSucceed(() => []))
      const defined = [...ExtensionsStore.definedBy(entries, () => true).keys()]
      const live = yield* mcp.servers().pipe(Effect.map((list) => list.map((server) => String(server.name))), Effect.orElseSucceed(() => [] as string[]))
      let instructions: string | undefined
      const file = ClaudeSources.readRegular(MollyHome.instructions(), ClaudeSources.MAX_TEXT * 4)
      if (file.kind === "text") instructions = file.text

      return {
        ...(instructions === undefined ? {} : { instructions }),
        agents: stored,
        otherAgents: new Set(liveAgents.filter((id) => !stored.has(id))),
        skills: storedSkills,
        otherSkills: new Set(liveSkills.filter((id) => !storedSkills.has(id))),
        servers: new Map(Object.entries(store.servers).map(([name, server]) => [name, ClaudeStore.serverText(JSON.parse(JSON.stringify(server)))] as const)),
        otherServers: new Set([...defined, ...live].filter((name) => !(name in store.servers))),
        projectServer: ClaudeStore.readProjectServer,
        record: ClaudeStore.readRecord(),
      } satisfies ClaudeStore.Existing
    })

    const candidates = (only: ReadonlySet<MollyClaudeImport.Kind>, home: string): { readonly found: ClaudeStore.Candidates; readonly problems: MollyClaudeImport.Problem[] } => {
      const problems: MollyClaudeImport.Problem[] = []
      const instructions = only.has("instructions") ? ClaudeSources.readInstructions(home) : undefined
      const agents = only.has("agent") ? ClaudeSources.readAgents(home) : undefined
      const found = only.has("skill") ? ClaudeSources.readSkills(home) : undefined
      const servers = only.has("mcp") ? ClaudeSources.readMcp(home) : undefined
      for (const source of [instructions, agents, found, servers]) if (source) problems.push(...source.problems)
      return {
        found: {
          ...(instructions?.item ? { instructions: instructions.item } : {}),
          agents: agents?.items ?? [],
          skills: found?.items ?? [],
          ...(servers ? { mcp: servers } : {}),
        },
        problems,
      }
    }

    const kinds = (only: ReadonlyArray<MollyClaudeImport.Kind> | undefined): ReadonlySet<MollyClaudeImport.Kind> =>
      new Set(only ?? (["instructions", "agent", "skill", "mcp"] as const))

    const plan = Effect.fn("MollyClaudeImport.plan")(function* (only: ReadonlySet<MollyClaudeImport.Kind>) {
      const home = os.homedir()
      const read = candidates(only, home)
      const planned = ClaudeStore.plan(read.found, yield* existing(), yield* models())
      return { planned, problems: read.problems }
    })

    // --- the RPC -----------------------------------------------------------------------------------------------------

    yield* ctx.rpc
      .register(MollyClaudeImport.Definition, {
        scan: ({ only }) =>
          Effect.gen(function* () {
            const wanted = kinds(only)
            const { planned, problems } = yield* plan(wanted)
            return { items: planned.map((entry) => entry.item), problems, scanned: [...wanted] }
          }),

        apply: ({ choices }, call) =>
          Effect.gen(function* () {
            const wanted = new Set<MollyClaudeImport.Kind>()
            for (const choice of choices) {
              const kind = choice.key === "instructions" ? "instructions" : choice.key.split(":")[0]
              wanted.add(kind === "agent" || kind === "skill" || kind === "mcp" || kind === "instructions" ? kind : "instructions")
            }
            // The sources are read again: what is copied is what is there now, and an item the user ticked while it
            // was different (its hash) is left alone.
            const { planned } = yield* plan(wanted)
            const byKey = new Map(planned.map((entry) => [entry.item.key, entry] as const))
            const imported: MollyClaudeImport.Report["imported"][number][] = []
            const skipped: MollyClaudeImport.Report["skipped"][number][] = []
            const record = { ...ClaudeStore.readRecord() }
            const now = Date.now()
            const touched = { agents: false, skills: false, servers: false }

            for (const choice of choices) {
              const entry = byKey.get(choice.key)
              const leave = (reason: string, name = choice.key) => {
                skipped.push({ key: choice.key, kind: entry?.item.kind ?? "instructions", name: entry?.item.name ?? name, reason })
              }
              if (!entry) {
                leave("It is not in Claude's files any more.")
                continue
              }
              const item = entry.item
              if (item.blocked) {
                leave(item.blocked)
                continue
              }
              if (item.hash !== choice.hash) {
                leave("It changed in Claude's files after the list was shown. Scan again.")
                continue
              }
              if (item.conflict === "same") {
                record[item.key] = { kind: item.kind, name: item.name, hash: item.hash, importedAt: record[item.key]?.importedAt ?? now, into: record[item.key]?.into ?? "already in Molly" }
                leave("Molly already has an identical copy.")
                continue
              }
              const exists = item.conflict === "exists" || item.conflict === "builtin" || item.conflict === "changed"
              if (exists && choice.action === "import") {
                leave("Molly already has one with that name. Choose replace or keep both.")
                continue
              }
              const action: MollyClaudeImport.Action = exists ? choice.action : "import"

              try {
                const write = entry.write
                let into = ""
                const notes: string[] = [...item.notes.filter((note) => !note.startsWith("Goes into"))]
                if (write.kind === "instructions") {
                  ClaudeStore.writeInstructions(write.text, action === "keep-both" ? "append" : "write")
                  into = "global instructions"
                } else if (write.kind === "agent") {
                  const id = action === "keep-both" ? yield* freeName(write.id, (name) => ClaudeStore.readStoredAgents().some((agent) => agent.id === name) || false) : write.id
                  ClaudeStore.writeAgentFile(id, ClaudeStore.renderAgent(write.agent, id, write.mapping))
                  into = `agent ${id}`
                  touched.agents = true
                } else if (write.kind === "skill") {
                  const taken = ClaudeStore.readStoredSkills()
                  const id = action === "keep-both" ? yield* freeName(write.skill.id, (name) => taken.has(name)) : write.skill.id
                  ClaudeStore.writeSkillFolder(id, write.skill.files)
                  into = `skill ${id}`
                  touched.skills = true
                } else if (write.server.project) {
                  const name =
                    action === "keep-both" ? yield* freeName(write.server.name, (candidate) => ClaudeStore.readProjectServer(write.server.project!, candidate) !== undefined) : write.server.name
                  ClaudeStore.writeProjectServer(write.server.project, name, write.server.config)
                  into = `the config of ${ClaudeSources.label(write.server.project)}`
                  notes.push("Molly asks you to approve it the first time that project opens.")
                } else {
                  const store = ExtensionsStore.readMcp()
                  const name = action === "keep-both" ? yield* freeName(write.server.name, (candidate) => candidate in store.servers) : write.server.name
                  ExtensionsStore.writeMcp({
                    kept: store.kept,
                    servers: { ...store.servers, [name]: write.server.config as never },
                    off: store.off.filter((entryName) => entryName !== name),
                  })
                  into = `server ${name}`
                  touched.servers = true
                }
                record[item.key] = { kind: item.kind, name: item.name, hash: item.hash, importedAt: now, into }
                imported.push({ key: item.key, kind: item.kind, name: item.name, action, into, notes })
              } catch {
                // The reason is fixed: a failed write names a path, and the message of one that failed on a file that holds a
                // secret should never go anywhere.
                leave("It could not be written.")
              }
            }

            if (imported.length > 0) ClaudeStore.writeRecord(record)
            if (touched.agents) yield* ctx.agent.reload().pipe(Effect.ignore)
            if (touched.skills) yield* refreshSkills().pipe(Effect.andThen(skills.reload()), Effect.ignore)
            if (touched.servers) yield* mcp.reload().pipe(Effect.ignore)
            if (imported.length > 0) yield* publish
            return { imported, skipped }
          }).pipe(Semaphore.withPermit(writing)),
      })
      .pipe(
        Effect.map((rpc) => {
          publish = rpc.events
            .emit("changed", {})
            .pipe(Effect.catchCause((cause) => Effect.logWarning("failed to publish an import change", { cause })))
        }),
        Effect.catchCause((cause) => Effect.logWarning("the molly claude-import RPC is unavailable", { cause })),
      )

    // --- the first-run setup ---------------------------------------------------------------------------------------

    const readOnboarding = (): MollyOnboarding.State => {
      const read = ClaudeSources.readRegular(MollyHome.onboarding(), 64 * 1024)
      if (read.kind !== "text") return { done: false }
      try {
        const parsed = JSON.parse(read.text) as { done?: unknown; at?: unknown }
        return parsed.done === true ? { done: true, ...(typeof parsed.at === "number" ? { at: parsed.at } : {}) } : { done: false }
      } catch {
        return { done: false }
      }
    }
    let publishOnboarding: Effect.Effect<void> = Effect.void
    const setOnboarding = (done: boolean) =>
      Effect.gen(function* () {
        const state: MollyOnboarding.State = done ? { done: true, at: Date.now() } : { done: false }
        yield* Effect.try({
          try: () => writeFileAtomic(MollyHome.onboarding(), JSON.stringify({ version: 1, ...state }, null, 2) + "\n"),
          catch: () => new Error("The setup state could not be saved."),
        }).pipe(Effect.orDie)
        yield* publishOnboarding
        return state
      })

    yield* ctx.rpc
      .register(MollyOnboarding.Definition, {
        get: () => Effect.sync(readOnboarding),
        finish: () => setOnboarding(true),
        reset: () => setOnboarding(false),
      })
      .pipe(
        Effect.map((rpc) => {
          publishOnboarding = rpc.events
            .emit("changed", {})
            .pipe(Effect.catchCause((cause) => Effect.logWarning("failed to publish an onboarding change", { cause })))
        }),
        Effect.catchCause((cause) => Effect.logWarning("the molly onboarding RPC is unavailable", { cause })),
      )
  }),
})

/** `<name>-claude`, then `-claude-2`, … the first that is free. */
function freeName(name: string, taken: (candidate: string) => boolean): Effect.Effect<string> {
  return Effect.sync(() => {
    for (let n = 1; n < 1000; n++) {
      const candidate = n === 1 ? `${name}-claude` : `${name}-claude-${n}`
      if (!taken(candidate)) return candidate
    }
    return `${name}-claude-${Date.now()}`
  })
}

export * as MollyModelsPlugin from "./models-settings.js"

import os from "node:os"
import path from "node:path"
import { define } from "@opencode/plugin/effect/plugin"
import { MollyModels } from "@opencode/schema/molly-models"
import { ProfileConfig } from "@molly/plugin-team/profiles"
import { TeamModels } from "@molly/plugin-team/models"
import { TeamRoles } from "@molly/plugin-team/roles"
import { Ledger, RoutingConfig as Config } from "@molly/plugin-team/routing"
import { TeamSlots } from "@molly/plugin-team/slots"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import { MollyHome } from "./home.js"
import { ModelsConfig } from "./models-config.js"
import { Credential } from "../../credential.js"
import { Integration } from "@opencode/schema/integration"
import { ChatGPTProfiles } from "../provider/chatgpt-profiles.js"

export const PLUGIN_ID = "molly.models"

const SCOPES = Config.SCOPES

/** A file's text, or nothing when it is missing, too big or not a regular file (the view then says nothing about it). */
function peek(file: string): string | undefined {
  try {
    return ModelsConfig.readText(file)
  } catch {
    return undefined
  }
}

const refText = (ref: Config.Ref | undefined) => (ref ? Config.refText(ref) : null)

/**
 * Settings → Models (`MollyModels` in `@opencode/schema`): one answer for which model does what, and the writes a person
 * can make on that page. It reads what the other molly plugins already decide (team roles and slots, routing and spend,
 * profiles) through the same pure functions they use, so the page and the Team panel cannot disagree, and writes only:
 *
 * - `agents.<role>.model` in the user's config, or in the project's config file;
 * - the slot file, the routing file and the caps, all under `$MOLLY_HOME`, except a project's own caps, which go in
 *   `<project>/.molly/routing.json` and can only lower the user's.
 *
 * It never writes a profile file or a trust store: approving a project's profile file stays a command the user types.
 * Files are read again on every call and by the engines on every request, so a change applies at once.
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const directory: string = ctx.location.directory
    // The directory the config service writes `Config.update` to, so a role set here is the file it would read.
    const globalService = yield* Global.Service
    const credentials = yield* Credential.Service
    const accounts = credentials.list(Integration.ID.make("openai")).pipe(Effect.map(ChatGPTProfiles.profiles))
    // Two quick clicks, or two projects' windows, must not read the same file and each write over the other: the lock
    // is one per real file for the whole process (`ModelsConfig.withLocks`), not one per plugin instance.
    const ledger = new Ledger(path.join(MollyHome.routing(), "ledger.jsonl"))

    const globalConfig = () => ModelsConfig.configFile(globalService.config)
    const projectConfig = () => ModelsConfig.configFile(directory)
    const routingFile = () => path.join(MollyHome.routing(), Config.GLOBAL_FILE)
    const projectRoutingFile = () => path.join(directory, Config.PROJECT_FILE)

    const layers = () => {
      const warnings: string[] = []
      const layer = (file: string): Config.Layer => {
        const text = peek(file)
        if (text === undefined) return {}
        const parsed = Config.parse(text)
        if (parsed.warning) warnings.push(`${file}: ${parsed.warning}`)
        return parsed.value
      }
      const global = layer(routingFile())
      const project = layer(projectRoutingFile())
      // The environment is the user's, like the global file: its caps join the global ones and the lower of each wins.
      const env = Config.fromEnv(process.env)
      const caps: { session?: number; day?: number; month?: number } = { ...global.caps }
      for (const scope of SCOPES) {
        const a = caps[scope]
        const b = env.caps?.[scope]
        if (b !== undefined) caps[scope] = a === undefined ? b : Math.min(a, b)
      }
      return { global, project, user: { ...global, caps }, merged: Config.merge({ ...global, caps }, project), warnings }
    }

    const agents = Effect.fn("MollyModels.agents")(function* () {
      return (yield* ctx.agent.list()).data
    })

    const available = Effect.fn("MollyModels.available")(function* () {
      const models = yield* ctx.model.list().pipe(
        Effect.map((output) => output.data),
        Effect.orElseSucceed(() => []),
      )
      return new Set(models.map(TeamModels.ref))
    })

    const view = Effect.fn("MollyModels.view")(function* (): Effect.fn.Return<MollyModels.View> {
      const warnings: string[] = []
      const known = yield* agents().pipe(Effect.orElseSucceed(() => []))
      const models = yield* available()
      const setup = TeamModels.setup(models)
      const slotFile = TeamSlots.load()
      if (slotFile.warning) warnings.push(slotFile.warning)
      const globalText = peek(globalConfig())
      const projectText = peek(projectConfig())
      const preferences = yield* Effect.try(() => ChatGPTProfiles.read(ModelsConfig.readText(ChatGPTProfiles.file()))).pipe(
        Effect.orElseSucceed(() => {
          warnings.push(`Cannot read ${ChatGPTProfiles.file()}`)
          return {} as Record<string, string>
        }),
      )

      const roles = TeamRoles.all.map((role): MollyModels.Role => {
        const isBrain = role.mode === "primary"
        const configured = known.find((agent) => agent.id === role.id)?.model
        const fallback = isBrain ? undefined : TeamModels.pick(role.slot, models, role.slot ? slotFile.value[role.slot] : undefined)
        const source: MollyModels.Source = configured
          ? "config"
          : isBrain
            ? "inherited"
            : fallback
              ? "default"
              : role.slot === "advisor"
                ? "none"
                : "inherited"
        return {
          id: role.id,
          chatgpt: preferences[role.id] ?? null,
          kind: isBrain ? "brain" : role.id === "advisor" ? "advisor" : "role",
          slot: role.slot ?? null,
          model: configured ? TeamModels.ref(configured) : (fallback ?? null),
          source,
          global: ModelsConfig.readRoleModel(globalText, role.id),
          project: ModelsConfig.readRoleModel(projectText, role.id),
          available: source !== "none",
        }
      })

      const slots = TeamSlots.SLOTS.map(
        (slot): MollyModels.SlotRow => ({
          slot,
          defaults: TeamModels.defaults[slot],
          override: slotFile.value[slot] ?? null,
          // The Auto reviewer follows the fast slot until the user picks a model for it.
          effective: TeamModels.pick(slot, models, slot === "autoReviewer" ? (slotFile.value.autoReviewer ?? slotFile.value.fast) : slotFile.value[slot]) ?? null,
        }),
      )

      const routing = layers()
      warnings.push(...routing.warnings)
      try {
        ledger.refresh()
      } catch {
        // A ledger that cannot be read shows no spend; it never stops the page.
      }
      const now = Date.now()
      const spent = (scope: MollyModels.CapScope) =>
        scope === "day" ? ledger.totals.day(now) : scope === "month" ? ledger.totals.month(now) : null

      const profiles = ProfileConfig.describe(directory)

      return {
        directory,
        roles,
        chatgpt: yield* accounts,
        slots,
        routing: {
          cheap: refText(routing.global.cheap),
          cheapEffective: refText(routing.merged.cheap),
          escalation: {
            model: refText(routing.global.escalation?.model),
            judgeFailures: routing.merged.escalation.judgeFailures,
            toolFailures: routing.merged.escalation.toolFailures,
            auto: routing.merged.escalation.auto,
          },
        },
        caps: SCOPES.map(
          (scope): MollyModels.Cap => ({
            scope,
            global: routing.user.caps?.[scope] ?? null,
            project: routing.project.caps?.[scope] ?? null,
            effective: routing.merged.caps[scope] ?? null,
            warnAbove: routing.merged.warnAbove[scope] ?? null,
            spent: spent(scope),
          }),
        ),
        profiles: {
          enabled: profiles.enabled,
          rows: profiles.profiles.map(
            (profile): MollyModels.ProfileRow => ({
              id: profile.id,
              label: profile.label,
              source: profile.source,
              match: profile.match,
              temperature: profile.options.temperature ?? null,
              topP: profile.options.topP ?? null,
              topK: profile.options.topK ?? null,
              maxTokens: profile.options.maxTokens ?? null,
              reasoningEffort: profile.options.reasoningEffort ?? null,
              editFormat: profile.editFormat ?? null,
              hideTools: profile.hideTools,
              hasPrompt: profile.prompt !== undefined,
              repairRules: profile.repair.length,
              guesses: profile.guesses,
            }),
          ),
          projectTrust: profiles.projectTrust,
          projectCode: profiles.projectCode ?? null,
          warnings: profiles.warnings,
        },
        files: {
          home: os.homedir(),
          globalConfig: globalConfig(),
          projectConfig: projectConfig(),
          routing: routingFile(),
          slots: TeamSlots.file(),
          profiles: profiles.files.user,
          projectProfiles: profiles.files.project,
        },
        setup: { provider: setup, hint: setup === "none" ? TeamModels.CONNECT_HINT : null },
        warnings,
      }
    })

    /** A role's model as the agents list says it, `provider/model`; undefined while the role has none of its own. */
    const modelOf = (id: string) =>
      agents().pipe(
        Effect.map((list) => {
          const model = list.find((agent) => agent.id === id)?.model
          return model ? TeamModels.ref(model) : undefined
        }),
        Effect.orElseSucceed(() => undefined),
      )

    // The config reloads on a file watcher (a debounce, then a reload), so the agents list can lag a write by a moment.
    // Waiting until it shows the model just written keeps the answer from reading "overridden by an agent file" for an
    // edit that simply has not landed yet. A clear has nothing to wait for, so it waits a beat only.
    const settle = Effect.fn("MollyModels.settle")(function* (id: string, expected: string | null) {
      for (let tries = 0; tries < 12; tries++) {
        if (expected === null) return yield* Effect.sleep("250 millis")
        if ((yield* modelOf(id)) === expected) return
        yield* Effect.sleep("100 millis")
      }
    })

    const attempt = <E>(call: { readonly error: (type: "invalid", message: string, data: { readonly reason: string }) => E }, run: () => void) =>
      Effect.try({ try: run, catch: (error) => error }).pipe(
        Effect.catch((error) =>
          error instanceof ModelsConfig.Invalid ? Effect.fail(call.error("invalid", error.message, { reason: error.message })) : Effect.die(error),
        ),
      )

    const edit = (file: string, change: (text: string, label: string) => string) => {
      const before = ModelsConfig.readText(file) ?? ""
      const after = change(before, file)
      if (after !== before) ModelsConfig.writeText(file, after)
    }

    yield* ctx.rpc
      .register(MollyModels.Definition, {
        read: () => view(),

        setChatGPT: ({ role, id }, call) =>
          accounts.pipe(
            Effect.flatMap((profiles) =>
              attempt(call, () => edit(ChatGPTProfiles.file(), (text) => ChatGPTProfiles.edit(text, role, id, profiles))),
            ),
            ModelsConfig.withLocks([ChatGPTProfiles.file()]),
            Effect.andThen(view),
          ),

        setRole: ({ layer, role, model }, call) =>
          Effect.gen(function* () {
            yield* attempt(call, () => {
              if (!TeamRoles.byID(role)) throw new ModelsConfig.Invalid(`There is no role called "${role}".`)
              const value = model === null ? null : ModelsConfig.requireRef(model, "The model")
              edit(layer === "global" ? globalConfig() : projectConfig(), (text, label) => ModelsConfig.editRoleModel(text, role, value, label))
            })
            yield* settle(role, model === null ? null : model.trim())
          }).pipe(ModelsConfig.withLocks([layer === "global" ? globalConfig() : projectConfig()]), Effect.andThen(view)),

        setSlot: ({ slot, model }, call) =>
          attempt(call, () => {
            edit(TeamSlots.file(), (text, label) => ModelsConfig.editSlot(text, slot, model, label))
          }).pipe(ModelsConfig.withLocks([TeamSlots.file()]), Effect.andThen(view)),

        setRouting: ({ patch }, call) =>
          attempt(call, () => edit(routingFile(), (text, label) => ModelsConfig.editRouting(text, patch, label))).pipe(
            ModelsConfig.withLocks([routingFile()]),
            Effect.andThen(view),
          ),

        // A project's cap is judged against the user's own file, so both files are held while it is written.
        setCap: ({ layer, scope, amount }, call) =>
          attempt(call, () => {
            const value = amount === null ? null : ModelsConfig.requireAmount(amount)
            if (layer === "project" && value !== null) ModelsConfig.requireProjectCap(value, layers().user.caps?.[scope])
            edit(layer === "global" ? routingFile() : projectRoutingFile(), (text, label) => ModelsConfig.editCap(text, scope, value, label))
          }).pipe(
            ModelsConfig.withLocks(layer === "global" ? [routingFile()] : [routingFile(), projectRoutingFile()]),
            Effect.andThen(view),
          ),
      })
      .pipe(
        // The page is a window onto files: a host that refuses the registration must not take the other plugins down.
        Effect.catchCause((cause) => Effect.logWarning("the molly models RPC is unavailable", { cause })),
      )
  }),
})

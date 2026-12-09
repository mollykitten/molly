import { Plugin } from "@opencode/plugin/effect"
import { Agent } from "@opencode/schema/agent"
import type { Session } from "@opencode/schema/session"
import { Tool } from "@opencode/schema/tool"
import { DateTime, Effect, Predicate, Stream } from "effect"
import { TeamGuard } from "./guard.js"
import { TeamModels } from "./models.js"
import { TeamRoles } from "./roles.js"
import { TeamSlots } from "./slots.js"
import { ProfileConfig } from "./profile-config.js"
import { Team } from "./rpc.js"
import Subsessions, { make as makeSubsessions } from "./sessions/plugin.js"
import { SubsessionSafety } from "./sessions/safety.js"
import { TeamState } from "./state.js"

/** A session with its times as plain milliseconds, which is what the Team data reads. */
const timed = (session: Session.Info): TeamState.SessionLike => ({
  ...session,
  time: {
    updated: DateTime.toEpochMillis(session.time.updated),
    busy: session.time.busy === undefined ? undefined : DateTime.toEpochMillis(session.time.busy),
    idle: session.time.idle === undefined ? undefined : DateTime.toEpochMillis(session.time.idle),
  },
})

/**
 * A model's profile name for the panel, or undefined while the user has not turned `showProfile` on. The model is
 * written `providerID/modelID`, as the Team data writes it.
 */
function profileNamer(directory: string): ((model: string) => string | null) | undefined {
  if (!ProfileConfig.load(directory).showProfile) return undefined
  return (model) => {
    const slash = model.indexOf("/")
    if (slash <= 0) return null
    const resolved = ProfileConfig.resolve(directory, { providerID: model.slice(0, slash), id: model.slice(slash + 1) })
    // The neutral default says nothing worth a line in the panel.
    return resolved === undefined || resolved.id === "fallback" ? null : resolved.label
  }
}

/** Children are read a page at a time; this bounds the pages so a runaway cursor cannot loop. */
const PAGE_LIMIT = 100
const MAX_PAGES = 50

const changing = [
  "session.created",
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.usage.updated",
] as const

const runKey = (sessionID: string) => `run:${sessionID}`

/** Upstream's default agent; its id is fixed in core (`Agent.defaultID`), which this package cannot import. */
const UPSTREAM_BUILD = Agent.ID.make("build")

/**
 * Molly's built-in Mixture of Agents: the `molly` brain, the role agents and the advisor, as ordinary agents that
 * the user can override per role in config (`agents.<id>`), plus the `molly.team` RPC the Team panel reads.
 */
export default Plugin.define({
  id: "molly.team",
  effect: (ctx) =>
    Effect.gen(function* () {
      // Registered before the config agent plugin, so `agents.<role>` in any config layer, and agent files, win.
      yield* ctx.agent.transform((editor) => {
        for (const role of TeamRoles.all) {
          editor.update(role.id, (agent) => {
            agent.name = Agent.Name.make(role.name)
            agent.description = role.description
            agent.mode = role.mode
            agent.color = role.color
            agent.instructions = role.instructions
            // The role's rules replace the generic defaults of a new agent: last match wins, so a user's rules,
            // appended after these by the config plugin, override any of them (read-only roles: see `guard`).
            agent.permissions.splice(0, agent.permissions.length, ...role.permissions)
          })
        }
        // molly is the default agent, and it covers `build`, so upstream's `build` leaves the selector (a session that
        // already runs it keeps it: only the listing hides it). Both are set before the config agent plugin, so
        // `default_agent` and `agents.build.hidden: false` in any config layer still win.
        editor.default(Agent.ID.make(TeamRoles.brain.id))
        if (editor.get(UPSTREAM_BUILD)) editor.update(UPSTREAM_BUILD, (agent) => void (agent.hidden = true))
        // Receives only the global permissions the config plugin appends to every agent, so the guard that runs
        // after it can tell them from a role's own rules. It is removed there and never reaches a session.
        editor.update(TeamGuard.PROBE, (agent) => {
          agent.mode = "subagent"
          agent.hidden = true
          agent.permissions.splice(0, agent.permissions.length)
        })
      })

      const listModels = () =>
        ctx.model.list().pipe(
          Effect.map((output) => output.data),
          Effect.orElseSucceed(() => []),
        )

      const available = Effect.fn("TeamPlugin.available")(function* () {
        const models = yield* listModels()
        return new Set(models.map(TeamModels.ref))
      })

      let advisorWarned = false

      // A role with no model of its own (none in config, none in an agent file) gets its slot's default model when that
      // model is available; otherwise it inherits the model of the session that spawned it. The advisor never
      // inherits: with no model the call is refused, so the brain is told and does not mistake the answer of its own
      // model for a second opinion. A follow-up to an existing child of the same role keeps that child's model.
      yield* ctx.tool.hook("execute.before", (event) =>
        Effect.gen(function* () {
          if (event.tool !== "subagent" || !Predicate.isObject(event.input)) return
          const input = event.input
          const role = typeof input.agent === "string" ? TeamRoles.byID(input.agent) : undefined
          if (!role || role.mode !== "subagent") return
          const agent = yield* ctx.agent.get({ agentID: Agent.ID.make(role.id) }).pipe(Effect.option)
          const existing =
            typeof input.sessionID === "string" && input.sessionID !== ""
              ? yield* ctx.session.get({ sessionID: input.sessionID as Session.ID }).pipe(Effect.option)
              : undefined
          // A follow-up to a child of another role switches it to this one, which is a spawn as far as the model goes.
          const continuing = existing !== undefined && existing._tag === "Some" && existing.value.agent === role.id
          // The advisor's built-in defaults skip the model of the session that asks: a second opinion from the same model is none.
          const caller =
            role.slot === "advisor"
              ? yield* ctx.session.get({ sessionID: event.sessionID as Session.ID }).pipe(Effect.option)
              : undefined
          const exclude = caller !== undefined && caller._tag === "Some" && caller.value.model ? TeamModels.ref(caller.value.model) : undefined
          const facts = {
            slot: role.slot,
            explicit: (typeof input.model === "string" && input.model !== "") || continuing,
            configured: agent._tag === "Some" && agent.value.data.model !== undefined,
            available: yield* available(),
            choice: role.slot === undefined ? undefined : TeamSlots.load().value[role.slot],
            exclude,
          }
          if (TeamModels.unavailable(facts)) {
            if (!advisorWarned) {
              advisorWarned = true
              yield* Effect.logWarning(
                "molly team: no model is available for the advisor; set agents.advisor.model or connect a provider",
              )
            }
            return yield* new Tool.Error({
              message:
                "The advisor is unavailable: no model is configured for it and none of its defaults is connected (or the only one is your own model). " +
                `${TeamModels.CONNECT_HINT} ` +
                "Do not ask it again. Decide yourself, or ask the user one question if you truly cannot.",
            })
          }
          const chosen = TeamModels.spawnModel(facts)
          if (chosen !== undefined) event.input = { ...input, model: chosen }
        }),
      )

      // Remember which role a child was spawned as: a later follow-up may switch the child to another agent, and its
      // history must not move with it.
      yield* ctx.tool.hook("execute.after", (event) =>
        Effect.gen(function* () {
          if (event.tool !== "subagent" || event.status !== "completed" || !Predicate.isObject(event.input)) return
          const input = event.input
          const metadata = event.result.metadata
          const child = Predicate.isObject(metadata) ? metadata.sessionID : undefined
          if (typeof input.agent !== "string" || typeof child !== "string") return
          if ((yield* ctx.storage.get(runKey(child))) !== undefined) return
          yield* ctx.storage.set(runKey(child), input.agent)
        }).pipe(Effect.ignore),
      )

      // A read-only role does not inherit its parent's session-level allow rules: they sit after the agent's rules, so
      // an allow the user gave the brain would otherwise reopen the shell and the edit tools for a scout.
      yield* ctx.session.hook("prompt", (event) =>
        Effect.gen(function* () {
          const session = yield* ctx.session.get({ sessionID: event.sessionID })
          const role = session.agent === undefined ? undefined : TeamRoles.byID(session.agent)
          if (!role?.readOnly || session.permissions === undefined) return
          const kept = TeamGuard.inherited(session.permissions)
          if (kept.length === session.permissions.length) return
          yield* ctx.session.update({ sessionID: session.id, permissions: kept })
        }).pipe(Effect.ignore),
      )

      // A read-only role may not pass an expansion to rg, find or git: its guards see the words as written, and the
      // expansion only becomes a word (`--pre=sh`) when the shell runs it. Other agents and other commands are untouched.
      yield* ctx.permission.hook("evaluate", (event) =>
        Effect.gen(function* () {
          if (event.action !== "shell" || event.effect === "deny" || !TeamGuard.expandsGuarded(event.metadata)) return
          const agent = event.agent ?? (yield* ctx.session.get({ sessionID: event.sessionID })).agent
          if (agent === undefined || !TeamRoles.byID(agent)?.readOnly) return
          event.effect = "deny"
          event.message = TeamGuard.EXPANSION_REFUSAL
        }).pipe(
          // The agent could not be read, so the request is not let through without the user.
          Effect.catchCause(() =>
            Effect.sync(() => {
              if (event.effect === "deny") return
              event.effect = "ask"
            }),
          ),
        ),
      )

      // Verdicts are read from each finished child's last message once per change of that child.
      const reports = new Map<string, { readonly stamp: string; readonly report: string }>()

      const state = Effect.fn("TeamPlugin.state")(function* (sessionID: string) {
        const id = sessionID as Session.ID
        const session = yield* ctx.session.get({ sessionID: id })
        const children: Session.Info[] = []
        let cursor: Session.ListCursor | undefined
        for (let page = 0; page < MAX_PAGES; page++) {
          const listed = yield* ctx.session.list({ parentID: id, limit: PAGE_LIMIT, cursor })
          children.push(...listed.data)
          if (listed.cursor.next === undefined) break
          cursor = listed.cursor.next
        }
        const agents = (yield* ctx.agent.list()).data
        // One read of the models serves both the available set and the plans.
        const listed = yield* listModels()
        const models = new Set(listed.map(TeamModels.ref))
        // A model priced only by its catalog price runs on a plan that does not charge per token (a Claude subscription).
        const plans = new Set(
          listed.filter((model) => SubsessionSafety.price(model)?.listed === true).map(TeamModels.ref),
        )
        const defaults = new Map<string, string>()
        const choices = TeamSlots.load().value
        for (const role of TeamRoles.all) {
          const picked = TeamModels.pick(role.slot, models, role.slot === undefined ? undefined : choices[role.slot])
          if (picked !== undefined) defaults.set(role.id, picked)
        }
        const texts = new Map<string, string>()
        yield* Effect.forEach(
          children.map(timed).filter((child) => !TeamState.isRunning(child)),
          (child) => {
            // A child changes `updated` and `idle` with every round of work, so a report read for one stamp stays
            // right until the next. Only a found report is kept: a child that has not answered yet is read again.
            const stamp = `${child.time.updated}:${child.time.idle ?? ""}`
            const cached = reports.get(child.id)
            if (cached?.stamp === stamp) {
              texts.set(child.id, cached.report)
              return Effect.void
            }
            return ctx.session.context({ sessionID: child.id as Session.ID }).pipe(
              Effect.map(TeamState.lastReport),
              Effect.tap((report) =>
                Effect.sync(() => {
                  if (report === undefined) return
                  reports.set(child.id, { stamp, report })
                  texts.set(child.id, report)
                }),
              ),
              Effect.ignore,
            )
          },
          { concurrency: 4 },
        )
        const spawned = new Map<string, string>()
        yield* Effect.forEach(
          children,
          (child) =>
            ctx.storage.get(runKey(child.id)).pipe(
              Effect.tap((agent) => Effect.sync(() => typeof agent === "string" && spawned.set(child.id, agent))),
            ),
          { concurrency: 8, discard: true },
        )
        return TeamState.build({
          session: timed(session),
          children: children.map(timed),
          roles: TeamRoles.all,
          agents: agents.map((agent) => ({ id: agent.id, model: agent.model })),
          defaults,
          reports: texts,
          spawned,
          profileFor: profileNamer(ctx.location.directory),
          planFor: (model) => plans.has(model),
        })
      })

      const rpc = yield* ctx.rpc
        .register(Team.Definition, {
          state: (input, call) =>
            state(input.sessionID).pipe(
              // Anything that goes wrong reading the session means there is no such session to show.
              Effect.mapError((error) => call.error("notFound", String(error), {})),
            ),
        })
        .pipe(Effect.orDie)

      // Tell the panel a session of the brain changed: its own events, and its children's events on the parent.
      yield* ctx.event.subscribe({ types: changing }).pipe(
        Stream.runForEach((event) =>
          ctx.session.get({ sessionID: event.data.sessionID }).pipe(
            Effect.flatMap((session) => rpc.events.emit("changed", { sessionID: session.parentID ?? session.id })),
            Effect.ignore,
          ),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )
    }),
})

/**
 * The hard layer for read-only roles. It runs after the config agent plugin: by then the config has appended its
 * global `permissions` (and the v1 `permission:` migration, and agent files) to every agent, and a global `allow`
 * would reopen the shell and the edit tools of a scout. This puts the role's rules back after them and keeps the
 * user's own `deny` rules, so only a deliberate `agents.<role>.permissions` can widen a read-only role.
 */
export const guard = Plugin.define({
  id: "molly.team.guard",
  effect: (ctx) =>
    Effect.gen(function* () {
      const warned = new Set<string>()
      yield* ctx.agent.transform((editor) => {
        const global = editor.get(TeamGuard.PROBE)?.permissions ?? []
        for (const role of TeamRoles.all.filter((item) => item.readOnly)) {
          const agent = editor.get(role.id)
          if (!agent) continue
          const hardened = TeamGuard.harden({ role: role.permissions, current: agent.permissions, global })
          editor.update(role.id, (item) => item.permissions.splice(0, item.permissions.length, ...hardened.permissions))
          // An explicit override of a read-only role is allowed, and worth knowing about: once per role and override.
          const note = `${role.id}:${JSON.stringify(hardened.explicit)}`
          if (hardened.explicit.length > 0 && !warned.has(note)) {
            warned.add(note)
            Effect.runSync(
              Effect.logWarning(
                `molly team: agents.${role.id}.permissions overrides the read-only rules of ${role.id}; ${hardened.explicit.length} rule(s) apply after them`,
              ),
            )
          }
        }
        editor.remove(TeamGuard.PROBE)
      })
    }),
})

/**
 * Sub-sessions: full sessions of their own that the brain starts, nested under it, with reports back and messages both
 * ways. See `docs/molly/team.md`.
 */
export const subsessions = Subsessions

/** The same plugin with the server's half of the parent's environment (`SubsessionEnvironment.Host`) plugged in. */
export { makeSubsessions }

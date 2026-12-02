import { Plugin } from "@opencode/plugin/effect"
import { Agent } from "@opencode/schema/agent"
import type { Session } from "@opencode/schema/session"
import { DateTime, Effect, Predicate, Stream } from "effect"
import { TeamModels } from "./models.js"
import { TeamRoles } from "./roles.js"
import { Team } from "./rpc.js"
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

/** Child sessions listed per brain session; a brain with more runs than this is far past a readable Team panel. */
const CHILD_LIMIT = 200

const changing = [
  "session.created",
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.usage.updated",
] as const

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
            // appended after these by the config plugin, override any of them.
            agent.permissions.splice(0, agent.permissions.length, ...role.permissions)
          })
        }
      })

      const available = Effect.fn("TeamPlugin.available")(function* () {
        const models = yield* ctx.model.list().pipe(
          Effect.map((output) => output.data),
          Effect.orElseSucceed(() => []),
        )
        return new Set(models.map(TeamModels.ref))
      })

      // A role with no model of its own (none in config, none in an agent file) gets its slot's default model when that
      // model is available; otherwise it inherits the model of the session that spawned it.
      yield* ctx.tool.hook("execute.before", (event) =>
        Effect.gen(function* () {
          if (event.tool !== "subagent" || !Predicate.isObject(event.input)) return
          const input = event.input
          const role = typeof input.agent === "string" ? TeamRoles.byID(input.agent) : undefined
          if (!role || role.mode !== "subagent") return
          const agent = yield* ctx.agent.get({ agentID: Agent.ID.make(role.id) })
          const chosen = TeamModels.spawnModel({
            slot: role.slot,
            explicit: (typeof input.model === "string" && input.model !== "") || (typeof input.sessionID === "string" && input.sessionID !== ""),
            configured: agent.data.model !== undefined,
            available: yield* available(),
          })
          if (chosen !== undefined) event.input = { ...input, model: chosen }
        }).pipe(Effect.ignore),
      )

      const state = Effect.fn("TeamPlugin.state")(function* (sessionID: string) {
        const id = sessionID as Session.ID
        const session = yield* ctx.session.get({ sessionID: id })
        const children = (yield* ctx.session.list({ parentID: id, limit: CHILD_LIMIT })).data
        const agents = (yield* ctx.agent.list()).data
        const models = yield* available()
        const defaults = new Map<string, string>()
        for (const role of TeamRoles.all) {
          const picked = TeamModels.pick(role.slot, models)
          if (picked !== undefined) defaults.set(role.id, picked)
        }
        const reports = new Map<string, string>()
        // Verdicts come from each finished child's last message; a running child has no report yet.
        yield* Effect.forEach(
          children.filter((child) => !TeamState.isRunning(timed(child))),
          (child) =>
            ctx.session.context({ sessionID: child.id }).pipe(
              Effect.map(TeamState.lastReport),
              Effect.tap((report) => Effect.sync(() => report !== undefined && reports.set(child.id, report))),
              Effect.ignore,
            ),
          { concurrency: 4 },
        )
        return TeamState.build({
          session: timed(session),
          children: children.map(timed),
          roles: TeamRoles.all,
          agents: agents.map((agent) => ({ id: agent.id, model: agent.model })),
          defaults,
          reports,
        })
      })

      const rpc = yield* ctx.rpc
        .register(Team.Definition, {
          state: (input) => state(input.sessionID).pipe(Effect.orDie),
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

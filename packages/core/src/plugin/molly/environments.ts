export * as MollyEnvironmentsPlugin from "./environments.js"

import { isSessionID, readSessionFolders, removeSessionFolders, writeSessionFolders } from "@molly/plugin-sandbox/session-folders"
import { readSessionFamily, removeSessionFamily } from "@molly/plugin-sandbox/session-family"
import { removeSessionMode } from "@molly/plugin-sandbox/session-mode"
import { define } from "@opencode/plugin/effect/plugin"
import { PermissionPolicy } from "../../permission/policy.js"
import { Wildcard } from "../../util/wildcard.js"
import { MollyEnvironments } from "@opencode/schema/molly-environments"
import { Clock, Effect, Stream } from "effect"
import { ClaudePresets } from "./environments-claude.js"
import { EnvironmentsBind } from "./environments-bind.js"
import { EnvironmentsConfig } from "./environments-config.js"
import { MollyHome } from "./home.js"

export const PLUGIN_ID = "molly.environments"


/**
 * Environments (`MollyEnvironments` in `@opencode/schema`): the presets a session is started from, kept in
 * `$MOLLY_HOME/environments.json`, and the window's way to list, save, remove and import them. The file is read again on
 * every call and written only through `EnvironmentsConfig.update`: under the file's lock, through a temporary file and a rename, and
 * never while the file is damaged. The Claude Desktop import reads Claude's own presets files only when `presets` or
 * `import` is called.
 *
 * A session started in an environment may write to the environment's extra folders. The window creates the worktrees
 * (the same calls as a plain new worktree) and then asks `bind` to record the folders; `bind` only accepts folders the
 * user listed or worktrees of their repositories, and records them where the sandbox reads them, never in the session's
 * metadata. Reading those folders with the file tools needs no approval either (a hook below); what a tool may do there is
 * what the agent's rules say for the worktree, and the sandbox still judges every request after this plugin.
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const file = () => MollyHome.environments()

    // The handlers are registered before the emitter exists, so they reach it through this reference.
    let publish: Effect.Effect<void> = Effect.void

    const knownModel = Effect.fn("MollyEnvironments.knownModel")(function* () {
      const models = yield* ctx.model.list().pipe(
        Effect.map((output) => output.data),
        Effect.orElseSucceed(() => []),
      )
      const refs = new Map(models.map((model) => [`${model.providerID}/${model.id}`, model]))
      const has = (model: { readonly providerID: string; readonly id: string }) => refs.has(`${model.providerID}/${model.id}`)
      return Object.assign(has, {
        variants: (model: { readonly providerID: string; readonly id: string }) =>
          refs.get(`${model.providerID}/${model.id}`)?.variants.map((variant) => String(variant.id)),
      })
    })

    const refuse = <E>(
      call: { readonly error: (type: "invalid", message: string, data: { readonly message: string }) => E },
      message: string,
    ) => Effect.fail(call.error("invalid", message, { message }))

    /** A write: what `EnvironmentsConfig.update` answered, an `invalid` for a refusal, `changed` for the window after a success. */
    const write = <A, E>(
      call: { readonly error: (type: "invalid", message: string, data: { readonly message: string }) => E },
      result: Effect.Effect<EnvironmentsConfig.Result<A>>,
    ) =>
      result.pipe(
        Effect.flatMap((outcome) => (outcome.ok ? publish.pipe(Effect.as(outcome.value)) : refuse(call, outcome.message))),
      )

    const boundFolders = (sessionID: string) => readSessionFolders({ sessionID }).folders

    // Which file tool asked: a permission request carries the call id, not the tool name (the same bookkeeping as the links
    // plugin's, for the same reason).
    const calls = new Map<string, string>()
    yield* ctx.tool.hook("execute.before", (event) => Effect.sync(() => void calls.set(String(event.id), event.tool)))
    yield* ctx.tool.hook("execute.after", (event) => Effect.sync(() => void calls.delete(String(event.id))))

    const callerOf = (event: { readonly call?: string; readonly source?: { readonly type: string; readonly id?: unknown } }) => {
      const id = event.call ?? (event.source?.type === "tool" ? String(event.source.id) : undefined)
      return id === undefined ? undefined : calls.get(id)
    }

    // The folders of a session's environment are part of its workspace, so reading them with grep, glob, list or read is not
    // "outside the project". Only an `ask` from the agent's own default is relaxed: never a `deny`, never a rule the user
    // wrote for that path, never an edit, a `cd` or a command's directory, and only for a path inside a recorded folder.
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.sync(() => {
        // Which folders a session may write to is the user's to change: not through this plugin's RPC from a shell either.
        if (event.action === "shell" && event.effect !== "deny" && event.resources.some(EnvironmentsBind.reachesApi)) {
          event.effect = "deny"
          event.message = "Environments are changed by the user in Settings, not through the API by an agent."
          return
        }

        const named = (event.scoped ?? []).some(
          (rule) => rule.effect === "ask" && event.resources.some((resource) => Wildcard.match(resource, rule.resource, PermissionPolicy.ignoresCase(event.action, resource))),
        )
        if (
          EnvironmentsBind.relaxes({
            action: event.action,
            effect: event.effect,
            resources: event.resources,
            tool: callerOf(event),
            folders: event.action === "external_directory" ? boundFolders(String(event.sessionID)) : [],
            named,
          })
        )
          event.effect = "allow"
      }).pipe(Effect.ignore),
    )

    // A session that is archived or deleted keeps no folders: its binding file goes with it. (Un-archiving brings the session
    // back without them, and it cannot be bound again: a binding is for a session that is being created.) A sub-session the
    // server recorded (`molly.team`'s family file) is the exception on archive: its binding, mode and keep-out list stay for the
    // un-archived session, and go when it is deleted.
    yield* ctx.event.subscribe({ types: ["session.archived", "session.deleted"] }).pipe(
      Stream.runForEach((event) =>
        Effect.sync(() => {
          const sessionID = String(event.data.sessionID)
          if (event.type === "session.archived" && readSessionFamily({ sessionID }) !== undefined) return
          removeSessionFolders({ sessionID })
          // The permission mode of the session goes too (`molly.sandbox`'s file, under the same rule).
          removeSessionMode({ sessionID })
          removeSessionFamily({ sessionID })
        }).pipe(Effect.ignore),
      ),
      Effect.forkScoped,
    )

    yield* ctx.rpc
      .register(MollyEnvironments.Definition, {
        list: () =>
          Effect.sync(() => {
            const loaded = EnvironmentsConfig.load(file())
            return loaded.file.ok ? EnvironmentsConfig.view(loaded.file.value) : EnvironmentsConfig.view(EnvironmentsConfig.empty, loaded.file.message)
          }),

        save: ({ environment }, call) =>
          Effect.gen(function* () {
            const context = EnvironmentsConfig.defaultContext()
            const now = yield* Clock.currentTimeMillis
            return yield* write(
              call,
              EnvironmentsConfig.update(file(), (current) => {
                const checked = EnvironmentsConfig.validate(environment, current, context, { now })
                return checked.ok ? { ok: true, value: { file: EnvironmentsConfig.withEnvironment(current, checked.value), value: checked.value } } : checked
              }),
            )
          }),

        remove: ({ id }, call) =>
          id === MollyEnvironments.LOCAL_ID
            ? refuse(call, "Local is built in and cannot be removed.")
            : write(
                call,
                EnvironmentsConfig.update(file(), (current) => ({ ok: true, value: { file: EnvironmentsConfig.without(current, id), value: {} } })),
              ),

        touch: ({ id }, call) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            return yield* write(
              call,
              EnvironmentsConfig.update(file(), (current) => ({ ok: true, value: { file: EnvironmentsConfig.touched(current, id, now), value: {} } })),
            )
          }),

        setLocal: ({ settings }, call) =>
          write(
            call,
            EnvironmentsConfig.update(file(), (current) => {
              const cleaned = EnvironmentsConfig.cleanSettings(settings)
              if (!cleaned.ok) return cleaned
              const next = EnvironmentsConfig.withLocal(current, cleaned.value)
              return { ok: true, value: { file: next, value: EnvironmentsConfig.localOf(next) } }
            }),
          ),

        bind: ({ environmentID, sessionID, folders }, call) =>
          Effect.gen(function* () {
            const loaded = EnvironmentsConfig.load(file())
            if (!loaded.file.ok) return yield* refuse(call, loaded.file.message)
            const environment = loaded.file.value.environments.find((item) => item.id === environmentID)
            if (!environment) return yield* refuse(call, `There is no environment ${environmentID}.`)
            const checked = EnvironmentsBind.check(environment, folders)
            if (!checked.ok) return yield* refuse(call, checked.message)

            // A binding is for a session that is being created right now: the window binds before it creates the session, and
            // takes the binding away (the empty list) for the same session when that start is undone, which is before the
            // session exists too. A session that already exists is refused, whatever the list; its binding goes with it when it is
            // archived or deleted. Anything but a plain "no such session" is a refusal as well.
            if (!isSessionID(sessionID)) return yield* refuse(call, `"${sessionID}" is not a session id.`)
            const exists = yield* ctx.session.get({ sessionID: sessionID as never }).pipe(
              Effect.as(true),
              Effect.catch((error) =>
                (error as { readonly _tag?: string })._tag === "Session.NotFoundError"
                  ? Effect.succeed(false)
                  : refuse(call, "Could not tell whether that session already exists, so its folders were not changed."),
              ),
            )
            if (exists) return yield* refuse(call, "That session already exists; the folders of a session are set only while it is being created.")

            const written = yield* Effect.try({
              try: () => writeSessionFolders({ sessionID, folders: checked.folders }),
              catch: (error) => (error instanceof Error ? error.message : String(error)),
            }).pipe(Effect.catch((message) => refuse(call, message)))
            if (written.rejected.length > 0)
              return yield* refuse(call, written.rejected.map((item) => `${item.path} ${item.reason}.`).join(" "))
            return { folders: checked.folders }
          }),

        folders: ({ sessionID }) => Effect.sync(() => ({ folders: boundFolders(sessionID) })),

        presets: () =>
          Effect.gen(function* () {
            const known = yield* knownModel()
            const loaded = EnvironmentsConfig.load(file())
            return ClaudePresets.rows(
              ClaudePresets.read(),
              loaded.file.ok ? loaded.file.value : EnvironmentsConfig.empty,
              EnvironmentsConfig.defaultContext(),
              known,
            )
          }),

        import: ({ keys }, call) =>
          Effect.gen(function* () {
            const known = yield* knownModel()
            const context = EnvironmentsConfig.defaultContext()
            const now = yield* Clock.currentTimeMillis
            // Only the file(s) the chosen keys belong to are opened.
            const found = ClaudePresets.read(undefined, undefined, ClaudePresets.sourcesOf(keys))
            // What the file's other environments are is only known inside the lock, so the pass runs there.
            let skipped: ReadonlyArray<ClaudePresets.Unusable> = []
            const imported = yield* write(
              call,
              EnvironmentsConfig.update(file(), (current) => {
                const result = ClaudePresets.importPresets(keys, found, current, context, known, { now })
                skipped = result.skipped
                return { ok: true, value: { file: result.file, value: result.imported } }
              }),
            )
            return { imported, skipped: skipped.map(({ key, name, reason }) => ({ key, name, reason })) }
          }),
      })
      .pipe(
        Effect.map((rpc) => {
          publish = rpc.events
            .emit("changed", {})
            .pipe(Effect.catchCause((cause) => Effect.logWarning("failed to publish an environments change", { cause })))
        }),
        // The page is a window onto a file: a host that refuses the registration must not take the other plugins down.
        Effect.catchCause((cause) => Effect.logWarning("the molly environments RPC is unavailable", { cause })),
      )
  }),
})

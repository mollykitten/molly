export * as MollyProjectsPlugin from "./projects.js"

import { canonical, isWithin } from "@molly/plugin-sandbox/paths"
import { type BindingOwner, isSessionID, readSessionFolders, removeSessionFolders, writeSessionFolders } from "@molly/plugin-sandbox/session-folders"
import { readSessionFamily, removeSessionFamily } from "@molly/plugin-sandbox/session-family"
import { removeSessionMode } from "@molly/plugin-sandbox/session-mode"
import { define } from "@opencode/plugin/effect/plugin"
import { MollyProjects } from "@opencode/schema/molly-projects"
import { Clock, Context, Effect, Stream } from "effect"
import { Location } from "../../location.js"
import { PermissionPolicy } from "../../permission/policy.js"
import { Project } from "../../project.js"
import { Session } from "../../session.js"
import { SessionSchema } from "../../session/schema.js"
import { AbsolutePath } from "../../schema.js"
import { Wildcard } from "../../util/wildcard.js"
import { MollyHome } from "./home.js"
import { ProjectsBind } from "./projects-bind.js"
import { ClaudePresets } from "./projects-claude.js"
import { ProjectsConfig } from "./projects-config.js"
import { ProjectsMigration } from "./projects-migration.js"

export const PLUGIN_ID = "molly.projects"

/**
 * Project settings (`MollyProjects` in `@opencode/schema`): what a session started in a project gets besides its main
 * folder, kept in `$MOLLY_HOME/projects.json` by the core's project id, and the window's way to list, save, reset and
 * import them. The file is read again on every call and written only through `ProjectsConfig.update`: under the file's
 * lock, through a temporary file and a rename, and never while the file is damaged. The Claude Desktop import reads
 * Claude's own presets files only when `presets` or `import` is called. Saved environments are moved here once
 * (`ProjectsMigration`).
 *
 * A session may write to its project's extra folders. The window creates the worktrees (the same calls as a plain new
 * worktree) and then asks `bind` to record the folders; `bind` takes the project from the directory of the call (the new
 * session's), only accepts that project's folders or worktrees of their repositories, and records them where the sandbox
 * reads them, never in the session's metadata. Reading those folders with the file tools needs no approval either (a hook
 * below); what a tool may do there is what the agent's rules say for the worktree, and the sandbox still judges every
 * request after this plugin.
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const project = yield* Project.Service
    const sessions = yield* Session.Service
    const file = () => MollyHome.projects()
    const report = () => MollyHome.projectsMigration()

    // The handlers are registered before the emitter exists, so they reach it through this reference.
    let publish: Effect.Effect<void> = Effect.void

    const known = () =>
      project.list({ archived: true }).pipe(
        Effect.map((items): ProjectsConfig.Known[] =>
          items.map((item) => ({ id: String(item.id), canonical: String(item.canonical), ...(item.name ? { name: item.name } : {}) })),
        ),
      )

    const resolve = (directory: string) =>
      project.resolve(AbsolutePath.make(directory)).pipe(Effect.map((resolved) => ({ id: String(resolved.id), canonical: String(resolved.canonical) })))

    const nameOf = (projectID: string) => known().pipe(Effect.map((items) => items.find((item) => item.id === projectID)?.name))

    // A name is given only to a project that has none; one the user chose is never replaced.
    const nameIfNone = (projectID: string, name: string) =>
      nameOf(projectID).pipe(
        Effect.flatMap((current) =>
          current === undefined ? project.update({ projectID: Project.ID.make(projectID), name }).pipe(Effect.ignore) : Effect.void,
        ),
      )

    // Saved environments become project settings once. `projects.json` is written last of the new files and marks the move as
    // done; a move that fails before it is retried at the next start. Projects are named only after it is written, and the old
    // file is renamed to `environments.json.bak` after that.
    yield* ProjectsMigration.run(
      { environments: MollyHome.legacyEnvironments(), projects: file(), report: report() },
      { resolve, name: nameOf, rename: (projectID, name) => project.update({ projectID: Project.ID.make(projectID), name }).pipe(Effect.ignore) },
      ProjectsConfig.defaultContext(),
    ).pipe(Effect.catchCause((cause) => Effect.logWarning("the move from environments to projects failed", { cause })))

    const knownModel = Effect.fn("MollyProjects.knownModel")(function* () {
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

    /** The project of each preset's folder that is on this machine, for the pure import functions to look up. */
    const locator = Effect.fn("MollyProjects.locator")(function* (found: ClaudePresets.Found, context: ProjectsConfig.Context) {
      const places = new Map<string, ClaudePresets.Place>()
      for (const preset of found.presets) {
        if (places.has(preset.cwd) || !context.probe.isDirectory(preset.cwd)) continue
        places.set(preset.cwd, yield* resolve(preset.cwd))
      }
      const locate: ClaudePresets.Locate = (cwd) => places.get(cwd)
      return locate
    })

    const refuse = <E>(
      call: { readonly error: (type: "invalid", message: string, data: { readonly message: string }) => E },
      message: string,
    ) => Effect.fail(call.error("invalid", message, { message }))

    /** A write: what `ProjectsConfig.update` answered, an `invalid` for a refusal, `changed` for the window after a success. */
    const write = <A, E>(
      call: { readonly error: (type: "invalid", message: string, data: { readonly message: string }) => E },
      result: Effect.Effect<ProjectsConfig.Result<A>>,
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

    // The extra folders of a session are part of its workspace, so reading them with grep, glob, list or read is not
    // "outside the project". Only an `ask` from the agent's own default is relaxed: never a `deny`, never a rule the user
    // wrote for that path, never an edit, a `cd` or a command's directory, and only for a path inside a recorded folder.
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.sync(() => {
        // Which folders a session may write to is the user's to change: not through this plugin's RPC from a shell either.
        if (event.action === "shell" && event.effect !== "deny" && event.resources.some(ProjectsBind.reachesApi)) {
          event.effect = "deny"
          event.message = "Project settings and the folders of a session are changed by the user, not through the API by an agent."
          return
        }

        const named = (event.scoped ?? []).some(
          (rule) => rule.effect === "ask" && event.resources.some((resource) => Wildcard.match(resource, rule.resource, PermissionPolicy.ignoresCase(event.action, resource))),
        )
        if (
          ProjectsBind.relaxes({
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

    // A binding is made before its session exists, from the directory the start runs in. Once the session exists, it keeps
    // the binding only if it was created in that project and in (or under) that directory: a binding asked for from one project
    // cannot be carried to a session created in another. A binding without an owner (an older file, a sub-session's, which
    // the server writes itself) is left as it is.
    // The check listens to every location, not only this instance's: the instance that answered `bind` is the one that is
    // surely running, and the session it bound may be created anywhere. Each running instance checks; the first that finds
    // a mismatch takes the binding away, the others then find none. The project is the one the server recorded for the
    // session (resolved from the same directory `bind` resolves). A check that fails takes the binding away too.
    yield* ctx.event.subscribe({ types: ["session.created"] }).pipe(
      Stream.runForEach((event) => checkNewSession(event.data)),
      Effect.updateContext((context: Context.Context<Location.Service>) => Context.omit(Location.Service)(context)),
      // Subscribed before the plugin counts as started: a session created right after a `bind` is never missed.
      Effect.forkScoped({ startImmediately: true }),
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
      .register(MollyProjects.Definition, {
        list: () =>
          Effect.gen(function* () {
            const projects = yield* known()
            const loaded = ProjectsConfig.load(file())
            const migration = ProjectsMigration.pending(report())
            const view = loaded.file.ok ? ProjectsConfig.view(loaded.file.value, projects) : ProjectsConfig.view(ProjectsConfig.empty, [], loaded.file.message)
            return migration ? { ...view, migration } : view
          }),

        save: ({ projectID, settings }, call) =>
          Effect.gen(function* () {
            const found = (yield* known()).find((item) => item.id === projectID)
            if (!found) return yield* refuse(call, "There is no project with that id.")
            const context = ProjectsConfig.defaultContext()
            const saved = yield* write(
              call,
              ProjectsConfig.update(file(), (current) => {
                const checked = ProjectsConfig.validate(settings, found.canonical, context)
                return checked.ok ? { ok: true, value: { file: ProjectsConfig.withProject(current, projectID, checked.value), value: checked.value } } : checked
              }),
            )
            return ProjectsConfig.entryOf(found, saved)
          }),

        reset: ({ projectID }, call) =>
          write(call, ProjectsConfig.update(file(), (current) => ({ ok: true, value: { file: ProjectsConfig.without(current, projectID), value: {} } }))),

        setDefaults: ({ defaults }, call) =>
          write(
            call,
            ProjectsConfig.update(file(), (current) => {
              const cleaned = ProjectsConfig.cleanDefaults(defaults)
              if (!cleaned.ok) return cleaned
              return { ok: true, value: { file: ProjectsConfig.withDefaults(current, cleaned.value), value: cleaned.value } }
            }),
          ),

        ackMigration: () =>
          Effect.gen(function* () {
            yield* ProjectsMigration.acknowledge(report(), yield* Clock.currentTimeMillis).pipe(
              Effect.catchCause((cause) => Effect.logWarning("the projects migration report could not be marked as shown", { cause })),
            )
            return {}
          }),

        bind: ({ sessionID, folders }, call) =>
          Effect.gen(function* () {
            const loaded = ProjectsConfig.load(file())
            if (!loaded.file.ok) return yield* refuse(call, loaded.file.message)
            // The project is the one of the directory this call is made in (the new session's), never one the window names. The
            // main folder is that directory itself: a session in a subfolder of a repository is not given the repository's root
            // or its other worktrees.
            const directory = canonical(ctx.location.directory)
            const place = yield* resolve(directory)
            const settings = loaded.file.value.projects[place.id]
            const name = (yield* nameOf(place.id)) ?? place.canonical
            const checked = ProjectsBind.check({ name, main: directory, additionalFolders: settings?.additionalFolders ?? [] }, folders)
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
              try: () => writeSessionFolders({ sessionID, folders: checked.folders, owner: { projectID: place.id, directory } }),
              catch: (error) => (error instanceof Error ? error.message : String(error)),
            }).pipe(Effect.catch((message) => refuse(call, message)))
            if (written.rejected.length > 0)
              return yield* refuse(call, written.rejected.map((item) => `${item.path} ${item.reason}.`).join(" "))

            // The session may have been created between the check above and the write, before this binding existed for the
            // `session.created` check to see. Asked again now: a session that is there keeps the binding only by the same rule,
            // and a session that cannot be read takes it away.
            const created = yield* sessions.get(SessionSchema.ID.make(sessionID)).pipe(
              Effect.map((session) => ({ found: true as const, session })),
              Effect.catchTag("Session.NotFoundError", () => Effect.succeed({ found: false as const })),
              Effect.catchCause(() => Effect.succeed(undefined)),
            )
            const kept =
              created !== undefined &&
              (!created.found ||
                sameOwner({ projectID: place.id, directory }, { projectID: String(created.session.projectID), directory: canonical(String(created.session.location.directory)) }))
            if (!kept) {
              removeSessionFolders({ sessionID })
              return yield* refuse(call, "The session appeared outside this project while its folders were being set, or could not be read, so its folders were not kept.")
            }
            return { folders: checked.folders }
          }),

        folders: ({ sessionID }) => Effect.sync(() => ({ folders: boundFolders(sessionID) })),

        presets: () =>
          Effect.gen(function* () {
            const catalog = yield* knownModel()
            const context = ProjectsConfig.defaultContext()
            const loaded = ProjectsConfig.load(file())
            const found = ClaudePresets.read()
            const locate = yield* locator(found, context)
            return ClaudePresets.rows(found, loaded.file.ok ? loaded.file.value : ProjectsConfig.empty, context, catalog, locate)
          }),

        import: ({ keys }, call) =>
          Effect.gen(function* () {
            const catalog = yield* knownModel()
            const context = ProjectsConfig.defaultContext()
            // Only the file(s) the chosen keys belong to are opened.
            const found = ClaudePresets.read(undefined, undefined, ClaudePresets.sourcesOf(keys))
            const locate = yield* locator(found, context)
            // What the file holds is only known inside the lock, so the pass runs there.
            let skipped: ReadonlyArray<ClaudePresets.Unusable> = []
            const imported = yield* write(
              call,
              ProjectsConfig.update(file(), (current) => {
                const result = ClaudePresets.importPresets(keys, found, current, context, catalog, locate)
                skipped = result.skipped
                return { ok: true, value: { file: result.file, value: result.imported } }
              }),
            )
            for (const item of imported) yield* nameIfNone(item.projectID, item.name)
            const projects = yield* known()
            return {
              imported: imported.map((item) => {
                const info = projects.find((candidate) => candidate.id === item.projectID)
                return ProjectsConfig.entryOf(info ?? { id: item.projectID, canonical: "" }, item.settings)
              }),
              skipped: skipped.map(({ key, name, reason }) => ({ key, name, reason })),
            }
          }),
      })
      .pipe(
        Effect.map((rpc) => {
          publish = rpc.events
            .emit("changed", {})
            .pipe(Effect.catchCause((cause) => Effect.logWarning("failed to publish a projects change", { cause })))
        }),
        // The page is a window onto a file: a host that refuses the registration must not take the other plugins down.
        Effect.catchCause((cause) => Effect.logWarning("the molly projects RPC is unavailable", { cause })),
      )
  }),
})

/** A session keeps its binding only in the project it was bound for, and in (or under) the directory the start ran in. */
function sameOwner(owner: BindingOwner, session: { readonly projectID: string; readonly directory: string }) {
  return session.projectID === owner.projectID && isWithin(session.directory, owner.directory)
}

/**
 * What the server does when a session is created: the session keeps a binding made for it only by `sameOwner`. A binding
 * without an owner is left alone. A check that cannot run (the event cannot be read, the file cannot be judged) takes the
 * binding away: it fails closed.
 */
export const checkNewSession = (data: { readonly sessionID: unknown; readonly projectID?: unknown; readonly location?: { readonly directory: unknown } }) => {
  const sessionID = String(data.sessionID)
  return Effect.gen(function* () {
    const owner = readSessionFolders({ sessionID }).owner
    if (owner === undefined) return
    if (data.location === undefined) return yield* Effect.fail("the event names no directory")
    const session = { projectID: String(data.projectID), directory: canonical(String(data.location.directory)) }
    if (sameOwner(owner, session)) return
    removeSessionFolders({ sessionID })
    yield* Effect.logWarning("a session was created outside the project its folders were bound for; its folders were taken away", {
      sessionID,
      boundProject: owner.projectID,
      boundDirectory: owner.directory,
      sessionProject: session.projectID,
      sessionDirectory: session.directory,
    })
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => removeSessionFolders({ sessionID })).pipe(
        Effect.ignore,
        Effect.andThen(Effect.logWarning("could not check a new session's folders, so they were taken away", { sessionID, cause })),
      ),
    ),
  )
}

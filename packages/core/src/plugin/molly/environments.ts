export * as MollyEnvironmentsPlugin from "./environments.js"

import { define } from "@opencode/plugin/effect/plugin"
import { MollyEnvironments } from "@opencode/schema/molly-environments"
import { Clock, Effect } from "effect"
import { ClaudePresets } from "./environments-claude.js"
import { EnvironmentsConfig } from "./environments-config.js"
import { MollyHome } from "./home.js"

export const PLUGIN_ID = "molly.environments"

/**
 * Environments (`MollyEnvironments` in `@opencode/schema`): the presets a session is started from, kept in
 * `$MOLLY_HOME/environments.json`, and the window's way to list, save, remove and import them. The file is read again on
 * every call and written only through `EnvironmentsConfig.update`: under the file's lock, through a temporary file and a rename, and
 * never while the file is damaged. The Claude Desktop import reads Claude's own presets files only when `presets` or
 * `import` is called. Starting a session from an environment is not done here.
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
      const refs = new Set(models.map((model) => `${model.providerID}/${model.id}`))
      return (model: { readonly providerID: string; readonly id: string }) => refs.has(`${model.providerID}/${model.id}`)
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

export * as Formatter from "./formatter.js"

import { Context, Effect, Layer } from "effect"
import { ChildProcess } from "effect/process"
import path from "path"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { AppProcess } from "@opencode/util/process"
import type { FileAccess } from "./file-access.js"
import { Location } from "./location.js"
import { ProcessSandbox } from "./process-sandbox.js"
import type { Info } from "./formatter/builtins.js"
import { State } from "./state.js"

type Data = {
  formatters: Info[]
}

export type Editor = {
  set: (formatter: Info) => void
  remove: (name: string) => void
}

export interface Interface extends State.Transformable<Editor> {
  readonly file: (target: FileAccess.Target) => Effect.Effect<boolean>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/v2/Formatter") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const location = yield* Location.Service
    const processes = yield* AppProcess.Service
    const commands = new WeakMap<Info, string[] | false>()
    const state = State.create<Data, Editor>({
      name: "formatter",
      initial: () => ({ formatters: [] }),
      editor: (editor) => ({
        set: (formatter) => {
          const index = editor.formatters.findIndex((item) => item.name === formatter.name)
          if (index === -1) editor.formatters.push(formatter)
          else editor.formatters[index] = formatter
        },
        remove: (name) => {
          editor.formatters = editor.formatters.filter((formatter) => formatter.name !== name)
        },
      }),
    })

    const command = Effect.fnUntraced(function* (formatter: Info) {
      const cached = commands.get(formatter)
      if (cached !== undefined) return cached
      const result = yield* formatter.enabled
      if (result !== false) commands.set(formatter, result)
      return result
    })

    const file = Effect.fn("Formatter.file")(function* (target: FileAccess.Target) {
      // A formatter is the server's own child, acting on the server's own disk.
      if (!target.environment.local) return false
      const filepath = target.absolute
      const extension = path.extname(filepath)
      const matching = state.get().formatters.filter((formatter) => formatter.extensions.includes(extension))

      for (const formatter of matching) {
        const enabled = yield* command(formatter)
        if (enabled === false) continue
        const cmd = enabled.map((argument) => argument.replace("$FILE", filepath))
        // A formatter runs code the session may have written (`prettier.config.js`), so it runs under the profile the session's shell
        // commands run under, with a small environment. Where no profile can be built it does not run (and the file stays as written).
        const plan = ProcessSandbox.confine({
          command: cmd[0],
          args: cmd.slice(1),
          environment: formatter.environment,
          session: target.session,
          root: location.directory,
        })
        if (plan.kind === "refused") {
          yield* Effect.logWarning("formatter not run: the sandbox cannot be applied", {
            file: filepath,
            command: cmd,
            reason: plan.reason,
          })
          return false
        }
        yield* Effect.logInfo("formatting file", { file: filepath, command: cmd, sandboxed: plan.kind === "sandboxed" })
        const result = yield* processes
          .run(
            plan.kind === "sandboxed"
              ? ChildProcess.make(plan.command, plan.args, {
                  cwd: location.directory,
                  env: plan.env,
                  extendEnv: false,
                  stdin: "ignore",
                  stdout: "ignore",
                  stderr: "ignore",
                })
              : ChildProcess.make(cmd[0], cmd.slice(1), {
                  cwd: location.directory,
                  env: formatter.environment,
                  extendEnv: true,
                  stdin: "ignore",
                  stdout: "ignore",
                  stderr: "ignore",
                }),
          )
          .pipe(
            Effect.catch((error) =>
              Effect.logError("failed to format file", {
                file: filepath,
                command: cmd,
                error: error.message,
              }).pipe(Effect.as(undefined)),
            ),
          )
        if (!result) continue
        if (result.exitCode === 0) return true
        yield* Effect.logError("formatter exited unsuccessfully", {
          file: filepath,
          command: cmd,
          exitCode: result.exitCode,
        })
      }
      return false
    })

    return Service.of({ transform: state.transform, reload: state.reload, file })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Location.node, AppProcess.node],
})

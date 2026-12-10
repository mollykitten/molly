export * as ShellPermissions from "./permissions.js"

import { Global } from "@opencode/util/global"
import { Effect, Result, Schema } from "effect"
import { FileAccess } from "../file-access.js"
import { PermissionPolicy } from "../permission/policy.js"
import { ShellParse } from "./parse.js"

export class UnverifiableError extends Schema.TaggedError<UnverifiableError>()("ShellPermissions.UnverifiableError", {
  reason: Schema.String,
}) {
  override get message() {
    return `Portable shell scanner cannot analyze command: ${this.reason}. A shell deny rule is configured and the command cannot be checked against it; rewrite it without eval or other dynamic execution.`
  }
}

export const requests = Effect.fnUntraced(function* <E>(
  access: FileAccess.Interface,
  input: {
    readonly command: string
    readonly program: string
    readonly target: FileAccess.Target
    readonly once?: boolean
    /** The agent's and session's policy, read only for a command the scanner can't analyze. */
    readonly policy: Effect.Effect<PermissionPolicy.Policy, E>
  },
) {
  const scanned = yield* Effect.result(
    ShellParse.scan(input.command, input.program, input.target.absolute, {
      // The server's home is where a local `~` points, which a bare `os.homedir()` can miss.
      home: input.target.environment.local ? Global.Path.home : null,
      path: input.target.environment.path,
    }),
  )
  if (Result.isFailure(scanned)) {
    // A deny pattern can't be matched against subcommands the scanner couldn't find.
    if (PermissionPolicy.hasDeny(yield* input.policy, "shell"))
      return yield* new UnverifiableError({ reason: scanned.failure.reason })
    // An unanalyzed command may reach any directory, so only rules allowing every directory settle it, and approval
    // is never saved as a pattern.
    return [
      { action: "external_directory", resources: ["*"], save: undefined },
      { action: "shell", resources: [input.command], save: undefined, metadata: { reason: scanned.failure.reason } },
    ]
  }
  const parsed = scanned.success
  // Directory arguments are relative to the command's working directory on the same machine.
  const directories = yield* Effect.forEach(parsed.directories, (directory) =>
    access.resolve({ path: directory, base: input.target, kind: "directory" }),
  )
  const external = FileAccess.externalDirectoryRequest([input.target, ...directories])
  const expands = expansions(parsed.commands)
  const command =
    parsed.commands.length > 0 || input.once
      ? {
          action: "shell",
          resources: parsed.commands.length > 0 ? resources(parsed.commands) : [input.command],
          save: saved(parsed.commands),
          ...(expands.length > 0 ? { metadata: { expands } } : {}),
        }
      : undefined
  return [external, command].flatMap((request) =>
    request ? [{ ...request, save: input.once ? undefined : request.save }] : [],
  )
})

/**
 * What "Always" saves: each command's pattern and, when its parsed words are a resource too, theirs, so the next run
 * passes both and the card does not come back.
 */
export function saved(commands: ShellParse.Result["commands"]) {
  return commands.flatMap((command) =>
    command.wordsSave === undefined ? [command.save] : [command.save, command.wordsSave],
  )
}

/**
 * The names of the commands with an argument that expands as it runs (`rg y "$x"`, `find . {-delete,}`, `rg x *`), for
 * rules that a word known only then could slip past, such as a read-only role's guard on `rg --pre`. The shell request
 * carries them as `metadata.expands`.
 */
export function expansions(commands: ShellParse.Result["commands"]) {
  return [...new Set(commands.flatMap((command) => (command.expands === undefined ? [] : [command.expands])))]
}

/**
 * The resources a shell rule is matched against: each command's source text and, when quotes, tabs or escaped newlines
 * change how it reads, its parsed words too, so `rg x "--pre=sh"` cannot hide a word from a deny pattern. Every
 * resource must be allowed, so the extra one only makes a command stricter. The source text stays first, for the card.
 */
export function resources(commands: ShellParse.Result["commands"]) {
  return commands.flatMap((command) =>
    command.words === undefined ? [command.resource] : [command.resource, command.words],
  )
}

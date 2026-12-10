import { Effect, FileSystem, Option } from "effect"

/** `directory` when it is a folder that exists; null for a file or nothing there. */
export const existingDirectory = Effect.fn("Files.existingDirectory")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem
  const info = yield* fs.stat(directory).pipe(Effect.option)

  return Option.isSome(info) && info.value.type === "Directory" ? directory : null
})

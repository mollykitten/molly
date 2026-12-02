import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"

// The server's managed service reads its port from this file (`opencode service set port`). Without one it takes the
// channel's default, which is the port of an installed OpenCode's service. The file is only ever created here, never
// changed: one that already exists (a port the user set, say) is left as it is.
export function seedServiceConfig(file: string, port: number) {
  mkdirSync(path.dirname(file), { recursive: true })

  try {
    writeFileSync(file, JSON.stringify({ port }) + "\n", { flag: "wx", mode: 0o600 })
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") return
    throw error
  }
}

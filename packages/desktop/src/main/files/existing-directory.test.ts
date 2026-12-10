import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeFileSystem } from "@effect/platform-node"
import { Effect } from "effect"
import { existingDirectory } from "./existing-directory"

const run = (directory: string) => Effect.runPromise(existingDirectory(directory).pipe(Effect.provide(NodeFileSystem.layer)))

const roots: string[] = []

afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

const root = () => {
  const made = mkdtempSync(path.join(tmpdir(), "molly-default-project-"))

  roots.push(made)

  return made
}

// "Where to start a new session" offers the Default Project only while its folder is there.
describe("the Default Project's folder", () => {
  test("is answered while it is a folder", async () => {
    const folder = path.join(root(), "Default Project")

    mkdirSync(folder)
    expect(await run(folder)).toBe(folder)
  })

  test("is no answer once it is gone, or when a file stands in its place", async () => {
    const base = root()
    const file = path.join(base, "Default Project")

    expect(await run(file)).toBeNull()
    writeFileSync(file, "")
    expect(await run(file)).toBeNull()
  })
})

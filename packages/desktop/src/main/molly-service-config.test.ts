import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { seedServiceConfig } from "./molly-service-config"

function withDirectory(run: (root: string) => void) {
  const root = mkdtempSync(path.join(tmpdir(), "molly-service-config-"))

  try {
    run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test("creates the file and the directories above it", () => {
  withDirectory((root) => {
    const file = path.join(root, "xdg", "config", "opencode", "service.json")
    seedServiceConfig(file, 47474)
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ port: 47474 })
  })
})

test("leaves a file that already exists as it is", () => {
  withDirectory((root) => {
    const file = path.join(root, "service.json")
    mkdirSync(root, { recursive: true })
    writeFileSync(file, '{"port":5000,"hostname":"127.0.0.1"}')
    seedServiceConfig(file, 47474)
    expect(readFileSync(file, "utf8")).toBe('{"port":5000,"hostname":"127.0.0.1"}')
  })
})

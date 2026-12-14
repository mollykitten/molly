import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { loadRemoteCli } from "./remote-cli-manifest"

const archive = { file: "molly-cli-0.5.0-linux-x64-baseline.tgz", sha256: "a".repeat(64), size: 123 }

const valid = {
  version: "0.5.0",
  baseUrl: "https://github.com/mollykitten/molly/releases/download/molly-v0.5.0/",
  targets: { "linux-x64-baseline": archive },
}

function withManifest(content: string | undefined, run: (directory: string) => void) {
  const directory = mkdtempSync(path.join(tmpdir(), "molly-remote-cli-"))

  try {
    if (content !== undefined) writeFileSync(path.join(directory, "remote-cli.json"), content)
    run(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

const packaged = (resourcesPath: string, version = "0.5.0", env: Record<string, string> = {}) =>
  loadRemoteCli({ packaged: true, resourcesPath, version, env })

describe("remote CLI manifest", () => {
  test("a packaged app reads the manifest in its resources, with the settings its own service gets", () => {
    withManifest(JSON.stringify(valid), (resources) => {
      const remote = packaged(resources)

      expect(remote.manifest).toEqual(valid)
      expect(remote.directory).toBeUndefined()
      expect(remote.unavailable).toBeUndefined()
      expect(remote.port).toBe(47474)
      expect(remote.env.OPENCODE_DIR_NAME).toBe("molly")
      expect(remote.env.OPENCODE_BRAND).toBe("molly")
    })
  })

  test("a packaged app ignores the development directory", () => {
    withManifest(JSON.stringify(valid), (resources) => {
      withManifest(JSON.stringify({ ...valid, version: "9.9.9" }), (other) => {
        const remote = packaged(resources, "0.5.0", { OPENCODE_DESKTOP_REMOTE_CLI_DIR: other })

        expect(remote.manifest?.version).toBe("0.5.0")
        expect(remote.directory).toBeUndefined()
      })
    })
  })

  test("a development app reads the manifest only from the named directory, at any version", () => {
    withManifest(JSON.stringify(valid), (directory) => {
      const load = (env: Record<string, string>) =>
        loadRemoteCli({ packaged: false, resourcesPath: directory, version: "local", env })

      expect(load({}).manifest).toBeUndefined()
      expect(load({}).unavailable).toContain("OPENCODE_DESKTOP_REMOTE_CLI_DIR")
      expect(load({ OPENCODE_DESKTOP_REMOTE_CLI_DIR: directory }).directory).toBe(directory)
      expect(load({ OPENCODE_DESKTOP_REMOTE_CLI_DIR: directory }).manifest?.version).toBe("0.5.0")
    })
  })

  test("a missing manifest is reported, not thrown", () => {
    withManifest(undefined, (resources) => {
      expect(packaged(resources).manifest).toBeUndefined()
      expect(packaged(resources).unavailable).toContain("remote-cli.json")
    })
  })

  test("a manifest for another version than the app is refused", () => {
    withManifest(JSON.stringify(valid), (resources) => {
      expect(packaged(resources, "0.6.0").manifest).toBeUndefined()
      expect(packaged(resources, "0.6.0").unavailable).toContain("0.6.0")
    })
  })

  test.each([
    ["not JSON", "{"],
    ["http", JSON.stringify({ ...valid, baseUrl: "http://github.com/a/" })],
    ["another host", JSON.stringify({ ...valid, baseUrl: "https://github.com.evil.example/a/" })],
    ["credentials in the URL", JSON.stringify({ ...valid, baseUrl: "https://u:p@github.com/a/" })],
    ["no trailing slash", JSON.stringify({ ...valid, baseUrl: "https://github.com/a" })],
    ["a path as a file name", JSON.stringify({ ...valid, targets: { x: { ...archive, file: "../a.tgz" } } })],
    ["a short sha256", JSON.stringify({ ...valid, targets: { x: { ...archive, sha256: "abc" } } })],
    ["a zero size", JSON.stringify({ ...valid, targets: { x: { ...archive, size: 0 } } })],
    ["a version with shell characters", JSON.stringify({ ...valid, version: "0.5.0;id" })],
  ])("rejects %s", (_name, content) => {
    withManifest(content, (resources) => {
      expect(packaged(resources).manifest).toBeUndefined()
      expect(packaged(resources).unavailable).toContain("remote-cli.json")
    })
  })
})

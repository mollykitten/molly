import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { ProcessSandbox } from "@opencode/core/process-sandbox"

// What a formatter is started with where there is no sandbox backend.
const plan = (config: unknown) => {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-confine-")))
  const home = path.join(base, "home")
  const root = path.join(base, "work")
  mkdirSync(root, { recursive: true })
  mkdirSync(path.join(home, ".molly", "sandbox"), { recursive: true })
  writeFileSync(path.join(home, ".molly", "sandbox", "config.json"), JSON.stringify(config))
  const result = ProcessSandbox.confine({
    command: "prettier",
    args: ["--write", "a.ts"],
    environment: { PRETTIER_CONFIG: "x" },
    root,
    home,
    env: {
      MOLLY_HOME: path.join(home, ".molly"),
      PATH: "/usr/bin",
      OPENCODE_SERVER_PASSWORD: "secret",
      ANTHROPIC_API_KEY: "secret",
    },
    platform: "linux",
  })
  rmSync(base, { recursive: true, force: true })
  return result
}

describe("ProcessSandbox.confine without a backend", () => {
  test("refused until the person consents", () => {
    expect(plan({}).kind).toBe("refused")
  })

  test("with the consent the program runs without the variables a command is not given", () => {
    const result = plan({ runWithoutBackend: true })
    expect(result.kind).toBe("plain")
    if (result.kind !== "plain") return
    expect(result.env).toMatchObject({ PATH: "/usr/bin", PRETTIER_CONFIG: "x" })
    expect(result.env).not.toHaveProperty("OPENCODE_SERVER_PASSWORD")
    expect(result.env).not.toHaveProperty("ANTHROPIC_API_KEY")
  })

  test("with the sandbox turned off by the user it runs as before, with the server's environment", () => {
    expect(plan({ mode: "off" })).toEqual({ kind: "plain" })
  })
})

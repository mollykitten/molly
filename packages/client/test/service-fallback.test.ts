import { afterEach, expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"
import { fallback } from "../src/service-probe"

const saved = process.env["XDG_STATE_HOME"]

const savedName = process.env["OPENCODE_DIR_NAME"]

afterEach(() => {
  if (saved === undefined) delete process.env["XDG_STATE_HOME"]
  else process.env["XDG_STATE_HOME"] = saved

  if (savedName === undefined) delete process.env["OPENCODE_DIR_NAME"]
  else process.env["OPENCODE_DIR_NAME"] = savedName
})

test("an unset XDG_STATE_HOME resolves under the home state directory", () => {
  delete process.env["XDG_STATE_HOME"]
  expect(fallback()).toBe(join(homedir(), ".local", "state", "opencode", "service.json"))
})

test("an empty XDG_STATE_HOME resolves like an unset one", () => {
  process.env["XDG_STATE_HOME"] = ""
  expect(fallback()).toBe(join(homedir(), ".local", "state", "opencode", "service.json"))
})

test("an absolute XDG_STATE_HOME is used as the state directory", () => {
  process.env["XDG_STATE_HOME"] = "/tmp/opencode-state"
  expect(fallback()).toBe(join("/tmp/opencode-state", "opencode", "service.json"))
})

test("OPENCODE_DIR_NAME replaces the opencode directory name, and only a plain name does", () => {
  delete process.env["XDG_STATE_HOME"]
  process.env["OPENCODE_DIR_NAME"] = "molly"
  expect(fallback()).toBe(join(homedir(), ".local", "state", "molly", "service.json"))

  for (const value of ["", "..", ".", "../x", "a/b"]) {
    process.env["OPENCODE_DIR_NAME"] = value
    expect(fallback(), value).toBe(join(homedir(), ".local", "state", "opencode", "service.json"))
  }
})

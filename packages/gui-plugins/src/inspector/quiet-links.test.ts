import { describe, expect, test } from "bun:test"
import { commandError, linkCommand, unlinkCommand } from "./quiet/links"

describe("linkCommand", () => {
  test("a folder is written in double quotes", () => {
    expect(linkCommand("/dev/sota-client")).toEqual({ ok: true, name: "link", text: '"/dev/sota-client"' })
  })

  test("spaces, single quotes and Windows separators stay inside the quotes", () => {
    expect(linkCommand("/Users/me/My Projects/it's")).toEqual({ ok: true, name: "link", text: `"/Users/me/My Projects/it's"` })
    expect(linkCommand("C:\\dev\\api")).toEqual({ ok: true, name: "link", text: '"C:\\dev\\api"' })
  })

  test("a path with a double quote in it cannot be written", () => {
    expect(linkCommand('/dev/say "hi"')).toEqual({ ok: false, error: "quote" })
  })

  test("an empty path sends nothing", () => {
    expect(linkCommand("")).toEqual({ ok: false, error: "empty" })
    expect(linkCommand("  ")).toEqual({ ok: false, error: "empty" })
  })
})

describe("unlinkCommand", () => {
  test("a repo is removed by its name, in quotes", () => {
    expect(unlinkCommand({ name: "client", path: "/dev/sota-client" })).toEqual({ ok: true, name: "unlink", text: '"client"' })
    expect(unlinkCommand({ name: "api.v2_x-1", path: "/dev/api" })).toEqual({ ok: true, name: "unlink", text: '"api.v2_x-1"' })
  })

  test("a repo named all is removed by its path, since the word all removes every link", () => {
    expect(unlinkCommand({ name: "all", path: "/dev/all" })).toEqual({ ok: true, name: "unlink", text: '"/dev/all"' })
    expect(unlinkCommand({ name: "ALL", path: "/dev/ALL" })).toEqual({ ok: true, name: "unlink", text: '"/dev/ALL"' })
  })

  test("a name the plugin would read as something else falls back to the path", () => {
    expect(unlinkCommand({ name: "my repo", path: "/dev/my repo" })).toEqual({ ok: true, name: "unlink", text: '"/dev/my repo"' })
  })

  test("a path with a double quote cannot stand in for the name", () => {
    expect(unlinkCommand({ name: "all", path: '/dev/"all"' })).toEqual({ ok: false, error: "quote" })
    expect(unlinkCommand({ name: "all", path: "" })).toEqual({ ok: false, error: "empty" })
  })
})

describe("commandError", () => {
  test("the server's text comes through as it is, line breaks included", () => {
    expect(commandError(new Error("Nothing was linked.\n  /x is not a directory."))).toBe("Nothing was linked.\n  /x is not a directory.")
    expect(commandError(Object.assign(new Error("not approved: run /link trust abc123"), { command: "link" }))).toBe(
      "not approved: run /link trust abc123",
    )
  })

  test("a failure without words has none to show", () => {
    expect(commandError(new Error(""))).toBeUndefined()
    expect(commandError(new Error("  "))).toBeUndefined()
    expect(commandError("busy")).toBeUndefined()
    expect(commandError(undefined)).toBeUndefined()
  })
})

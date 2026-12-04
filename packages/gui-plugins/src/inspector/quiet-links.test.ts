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
  test("names the folder, not the repo, so a stale row cannot remove more than itself", () => {
    expect(unlinkCommand({ name: "client", path: "/dev/sota-client" })).toEqual({ ok: true, name: "unlink", text: '"/dev/sota-client"' })
    expect(unlinkCommand({ name: "web", path: "/dev/my web" })).toEqual({ ok: true, name: "unlink", text: '"/dev/my web"' })
    expect(unlinkCommand({ name: "all", path: "/dev/all" })).toEqual({ ok: true, name: "unlink", text: '"/dev/all"' })
    expect(unlinkCommand({ name: "ALL", path: "/dev/ALL" })).toEqual({ ok: true, name: "unlink", text: '"/dev/ALL"' })
  })

  test("a path with a quote falls back to a plain name, never to `all`", () => {
    expect(unlinkCommand({ name: "client", path: '/dev/"c"' })).toEqual({ ok: true, name: "unlink", text: '"client"' })
    expect(unlinkCommand({ name: "all", path: '/dev/"all"' })).toEqual({ ok: false, error: "quote" })
    expect(unlinkCommand({ name: "my repo", path: '/dev/"x"' })).toEqual({ ok: false, error: "quote" })
  })

  test("a name that is a verb of the command (status, trust, list) is never sent as a name, like all", () => {
    for (const name of ["status", "Trust", "LIST"])
      expect(unlinkCommand({ name, path: '/dev/"x"' }), name).toEqual({ ok: false, error: "quote" })
  })

  test("a row without a path and without a plain name cannot be removed from here", () => {
    expect(unlinkCommand({ name: "all", path: "" })).toEqual({ ok: false, error: "empty" })
    expect(unlinkCommand({ name: "client", path: "" })).toEqual({ ok: true, name: "unlink", text: '"client"' })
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

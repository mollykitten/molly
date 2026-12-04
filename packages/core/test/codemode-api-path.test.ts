import { describe, expect, test } from "bun:test"
import { Effect, Exit } from "effect"
import { CodeModeApi } from "@opencode/core/codemode/api"

const resolve = (url: string) => Effect.runSyncExit(CodeModeApi.path(url, "ses_agent"))

const reaches = (url: string) => {
  const exit = resolve(url)

  return Exit.isSuccess(exit) ? exit.value : undefined
}

// What an agent's `fetch("opencode:///api/...")` can name. The terminals of the user and the restore of a session's files
// are not among them, whatever the spelling: the check is on the path the server would route, not on the text.
describe("opencode:// paths", () => {
  test("still name the API, with the calling session standing in for `current`", () => {
    expect(reaches("opencode:///api/session")).toBe("/api/session")
    expect(reaches("opencode:///api/session/current/diff?scope=session")).toBe("/api/session/ses_agent/diff?scope=session")
    expect(reaches("opencode:///api/vcs/diff")).toBe("/api/vcs/diff")
    // Words that merely contain the names are fine.
    expect(reaches("opencode:///api/session/current/message")).toBe("/api/session/ses_agent/message")
    expect(reaches("opencode:///api/terminals-guide")).toBe("/api/terminals-guide")
  })

  test.each([
    "opencode:///api/experimental/session/current/terminal/read",
    "opencode:///api/experimental/session/current/terminal",
    "opencode:///api/experimental/session/ses_other/terminal/read?lines=500",
    "opencode:///api/experimental/persistent-pty/pty_1/snapshot",
    "opencode:///api/experimental/persistent-pty/pty_1/connect-token",
    "opencode:///api/pty",
    "opencode:///api/pty/pty_1/connect",
  ])("refuse the user's terminal: %s", (url) => {
    expect(reaches(url)).toBeUndefined()
  })

  test.each([
    "opencode:///api/session/current/restore",
    "opencode:///api/session/ses_other/restore",
    "opencode:///api/session/ses_other/restore/",
  ])("refuse restoring files: %s", (url) => {
    expect(reaches(url)).toBeUndefined()
  })

  test.each([
    "opencode:///api/experimental/session/current/Terminal/read",
    "opencode:///api/experimental/session/current/%74erminal/read",
    "opencode:///api/experimental/session/current/%2574erminal/read",
    "opencode:///api/experimental/session/current//terminal//read",
    "opencode:///api/experimental/session/current/./terminal/read",
    "opencode:///api/experimental/session/current/x/../terminal/read",
    "opencode:///api/experimental/session/current/x%2F..%2Fterminal/read",
    "opencode:///api/experimental/session/current/x%252F..%252Fterminal/read",
    "opencode:///api/experimental/PERSISTENT-PTY/pty_1/snapshot",
    "opencode:///api/session/current/RESTORE",
    "opencode:///api/session/current/%72estore",
    "opencode:///api/session/current/restore?files=a",
    "opencode:///api/session/current/restore#x",
  ])("refuse however it is spelled: %s", (url) => {
    expect(reaches(url)).toBeUndefined()
  })

  test("refuse a segment that cannot be decoded rather than guess", () => {
    expect(reaches("opencode:///api/experimental/session/current/%E0%A4%A/terminal/read")).toBeUndefined()
  })

  test("say why in the error", () => {
    const exit = resolve("opencode:///api/experimental/session/current/terminal/read")

    expect(Exit.isFailure(exit) && String(exit.cause)).toContain("terminals")
  })
})

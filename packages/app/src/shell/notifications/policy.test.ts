import { describe, expect, test } from "bun:test"
import { notificationContent, shouldNotify, type NotifyDecision } from "./policy"

const base: NotifyDecision = {
  enabled: true,
  muted: false,
  hidden: false,
  windowFocused: false,
  sessionVisible: false,
}

describe("shouldNotify", () => {
  test("a background window notifies, whether or not the session is shown in it", () => {
    expect(shouldNotify({ ...base, windowFocused: false, sessionVisible: false })).toBe(true)
    expect(shouldNotify({ ...base, windowFocused: false, sessionVisible: true })).toBe(true)
  })

  test("a focused window notifies about a session that is not on screen", () => {
    expect(shouldNotify({ ...base, windowFocused: true, sessionVisible: false })).toBe(true)
  })

  test("a focused window with the session on screen is silent", () => {
    expect(shouldNotify({ ...base, windowFocused: true, sessionVisible: true })).toBe(false)
  })

  test("a switch that is off, a muted session and a hidden server stay silent", () => {
    expect(shouldNotify({ ...base, enabled: false })).toBe(false)
    expect(shouldNotify({ ...base, muted: true })).toBe(false)
    expect(shouldNotify({ ...base, hidden: true })).toBe(false)
  })
})

describe("notificationContent", () => {
  const t = (key: string) =>
    ({
      "notification.molly.finished.title": "Session finished",
      "notification.molly.approval.title": "Needs your approval",
      "notification.molly.question.title": "Needs your answer",
      "notification.molly.failed.title": "Session failed",
      "notification.molly.untitled": "Untitled session",
      "notification.molly.hidden": "A session",
    })[key] ?? key

  test("says the status and the session's name, and nothing else", () => {
    expect(notificationContent("finished", "Fix the tunnel", t)).toEqual({
      title: "Session finished",
      description: "Fix the tunnel",
    })
    expect(Object.keys(notificationContent("approval", "Fix the tunnel", t)).sort()).toEqual(["description", "title"])
    expect(notificationContent("question", "Fix the tunnel", t).title).toBe("Needs your answer")
    expect(notificationContent("failed", "Fix the tunnel", t).title).toBe("Session failed")
  })

  test("with names switched off the body is a neutral line, whatever the title says", () => {
    expect(notificationContent("finished", "Add my API key sk-123 to the config", t, false)).toEqual({
      title: "Session finished",
      description: "A session",
    })
  })

  test("a session without a name gets a neutral line, not an id", () => {
    expect(notificationContent("finished", undefined, t).description).toBe("Untitled session")
    expect(notificationContent("failed", "   ", t).description).toBe("Untitled session")
  })
})

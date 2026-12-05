import { describe, expect, test } from "bun:test"
import { PERMISSION_MODE_EVENT, readPermissionModeEvent } from "./permission-event"

const event = (detail: Record<string, string> | null) => new CustomEvent(PERMISSION_MODE_EVENT, { detail })

describe("readPermissionModeEvent", () => {
  test("reads a session and one of the five modes", () => {
    expect(readPermissionModeEvent(event({ sessionID: "ses_a", mode: "acceptEdits" }))).toEqual({ sessionID: "ses_a", mode: "acceptEdits" })
    expect(readPermissionModeEvent(event({ sessionID: "ses_a", mode: "plan" }))).toEqual({ sessionID: "ses_a", mode: "plan" })
    expect(readPermissionModeEvent(event({ sessionID: "ses_a", mode: "bypass" }))?.mode).toBe("bypass")
  })

  test("reads nothing from another mode, a missing session, no detail or another kind of event", () => {
    expect(readPermissionModeEvent(event({ sessionID: "ses_a", mode: "yolo" }))).toBeUndefined()
    expect(readPermissionModeEvent(event({ mode: "auto" }))).toBeUndefined()
    expect(readPermissionModeEvent(event(null))).toBeUndefined()
    expect(readPermissionModeEvent(new Event(PERMISSION_MODE_EVENT))).toBeUndefined()
  })
})

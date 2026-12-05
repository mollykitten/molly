import { describe, expect, test } from "bun:test"
import type { PermissionMode } from "@/composer/permission-mode"
import { answerPlan, PLAN_APPROVAL_MODE } from "./plan-approval"

/** Records the calls in order, so a test can tell the mode change came before the answer. */
function setup(options: { fail?: boolean } = {}) {
  const calls: string[] = []

  return {
    calls,
    failed: "The permission mode could not be changed.",
    setMode: async (mode: PermissionMode) => {
      calls.push(`mode:${mode}`)

      if (options.fail) throw new Error("refused")
    },
    reply: (decision: "once" | "reject", message?: string) => calls.push(message === undefined ? `reply:${decision}` : `reply:${decision}:${message}`),
  }
}

describe("answerPlan", () => {
  test("Approve and accept edits puts the session in Accept edits first, then answers once", async () => {
    const run = setup()

    expect(await answerPlan({ answer: "acceptEdits", ...run })).toEqual({ ok: true })
    expect(run.calls).toEqual(["mode:acceptEdits", "reply:once"])
  })

  test("Approve (manual) puts the session in Manual first, then answers once", async () => {
    const run = setup()

    expect(await answerPlan({ answer: "manual", ...run })).toEqual({ ok: true })
    expect(run.calls).toEqual(["mode:manual", "reply:once"])
  })

  test("an approval never leaves the session in Plan, and no approval is Always", () => {
    expect(Object.values(PLAN_APPROVAL_MODE)).toEqual(["acceptEdits", "manual"])
  })

  test("when the mode cannot be changed nothing is answered and the card gets the error", async () => {
    const run = setup({ fail: true })

    expect(await answerPlan({ answer: "acceptEdits", ...run })).toEqual({ ok: false, error: run.failed })
    expect(run.calls).toEqual(["mode:acceptEdits"])
  })

  test("Keep planning rejects with the edits as the message and leaves the mode alone", async () => {
    const run = setup()

    expect(await answerPlan({ answer: "keep", feedback: "  Split step two  ", ...run })).toEqual({ ok: true })
    expect(run.calls).toEqual(["reply:reject:Split step two"])
  })

  test("Keep planning with no text, or only spaces, rejects without a message", async () => {
    const empty = setup()
    const blank = setup()

    await answerPlan({ answer: "keep", ...empty })
    await answerPlan({ answer: "keep", feedback: "   ", ...blank })
    expect(empty.calls).toEqual(["reply:reject"])
    expect(blank.calls).toEqual(["reply:reject"])
  })
})

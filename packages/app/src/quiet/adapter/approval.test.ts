import { describe, expect, test } from "bun:test"
import type { PermissionRequest } from "@opencode/client/promise"
import { permissionSubject, quietApproval, waitingAction } from "./approval"

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}:${Object.values(params).join(",")}` : key

// SAFETY: the fixture carries every field of the request that the card reads; the rest does not affect it.
const request = (patch: Partial<PermissionRequest> = {}) =>
  ({
    id: "per_1",
    sessionID: "ses_1",
    action: "bash",
    resources: ["flutter test test/vpn/"],
    metadata: { input: { command: "flutter test test/vpn/" } },
    save: ["flutter test *"],
    ...patch,
  }) as PermissionRequest

describe("quietApproval", () => {
  test("a shell command is the card's command, with Allow once, Always for it and Deny", () => {
    const calls: string[] = []
    const model = quietApproval({ request: request(), t, decide: (response) => calls.push(response) })

    expect(model.title).toBe("ui.approval.kind.command")
    expect(model.command).toBe("flutter test test/vpn/")
    expect(model.primary.label).toBe("ui.permission.allowOnce")
    expect(model.secondary?.label).toBe("ui.approval.action.always:flutter test *")
    expect(model.deny?.label).toBe("ui.permission.deny")

    model.primary.onSelect?.()
    model.secondary?.onSelect?.()
    model.deny?.onSelect?.()
    expect(calls).toEqual(["once", "always", "reject"])
  })

  test("another action is a plain permission and shows its arguments", () => {
    const model = quietApproval({
      request: request({ action: "webfetch", resources: ["https://example.com"], metadata: { input: { url: "https://example.com" } } }),
      t,
      decide() {},
    })

    expect(model.title).toBe("ui.approval.kind.permission")
    expect(model.command).toContain("url: https://example.com")
  })

  test("leaving the sandbox is a one-time grant and has no Always", () => {
    const calls: string[] = []

    const model = quietApproval({
      request: request({ action: "sandbox.escape", metadata: { reason: "needs the network" } }),
      t,
      decide: (response) => calls.push(response),
    })

    expect(model.title).toBe("ui.approval.kind.sandbox")
    expect(model.secondary).toBeUndefined()
    expect(model.hint).toContain("ui.approval.agentSays")

    model.primary.onSelect?.()
    expect(calls).toEqual(["once"])
  })

  test("a risky action makes Deny the filled default", () => {
    const model = quietApproval({
      request: request({ message: "[molly-sandbox] writes outside the worktree" }),
      t,
      decide() {},
    })

    expect(model.title).toBe("ui.approval.kind.risky")
    expect(model.risky).toBe(true)
    expect(model.hint).toBe("writes outside the worktree")
  })
})

describe("a plan", () => {
  const plan = () => request({ action: "plan.approve", resources: ["plan"], metadata: { plan: "# Plan\n\n- one" } })

  test("is the plan card: the markdown, three answers, no Always, and no primary answer for the board", () => {
    const model = quietApproval({ request: plan(), t, decide() {} })

    expect(model.title).toBe("quiet.planApproval.title")
    expect(model.plan?.text).toBe("# Plan\n\n- one")
    expect(model.plan?.acceptEdits.label).toBe("quiet.planApproval.approveAcceptEdits")
    expect(model.plan?.manual.label).toBe("quiet.planApproval.approveManual")
    expect(model.plan?.keep.label).toBe("quiet.planApproval.keep")
    expect(model.secondary).toBeUndefined()
    expect(model.deny).toBeUndefined()
    expect(model.primary.onSelect).toBeUndefined()
    expect(waitingAction({ request: plan(), t, decide() {} })).toBeUndefined()
  })

  test("each button changes the mode before it answers, and Keep planning only answers", async () => {
    const calls: string[] = []

    const model = quietApproval({
      request: plan(),
      t,
      decide: (response, message) => calls.push(message === undefined ? response : `${response}:${message}`),
      setMode: async (mode) => void calls.push(`mode:${mode}`),
    })

    await model.plan?.acceptEdits.onSelect()
    await model.plan?.manual.onSelect()
    await model.plan?.keep.onSend("Split step two")
    await model.plan?.keep.onSend("")
    expect(calls).toEqual(["mode:acceptEdits", "once", "mode:manual", "once", "reject:Split step two", "reject"])
  })

  test("an approval whose mode change fails answers nothing and reports the card's error", async () => {
    const calls: string[] = []

    const model = quietApproval({
      request: plan(),
      t,
      decide: (response) => calls.push(response),
      setMode: () => Promise.reject(new Error("refused")),
    })

    expect(await model.plan?.acceptEdits.onSelect()).toEqual({ ok: false, error: "quiet.planApproval.modeFailed" })
    expect(calls).toEqual([])
  })
})

describe("a subagent's question", () => {
  const agents = new Map([
    ["ses_child", "scout"],
    ["ses_custom", "my-agent"],
  ])

  const agentOf = (id: string) => agents.get(id)

  const card = (patch: Partial<PermissionRequest>, mode?: "bypass" | "manual") =>
    quietApproval({ request: request(patch), t, decide() {}, sessionID: "ses_1", agentOf, mode })

  test("names the role that asks, and a role it does not know by its id", () => {
    // The card's own source stays after the role.
    expect(card({ sessionID: "ses_child" }).meta).toBe("quiet.approval.askedBy:quiet.role.scout · bash")
    expect(card({ sessionID: "ses_custom" }).meta).toBe("quiet.approval.askedBy:my-agent · bash")
  })

  test("the session's own request names no role", () => {
    expect(card({}).meta).toBe("bash")
  })

  test("in Bypass permissions it says why the mode did not answer, after the request's own message", () => {
    expect(card({ sessionID: "ses_child" }, "bypass").hint).toBe("quiet.approval.subagentBypass")
    expect(card({ sessionID: "ses_child", message: "needs a look" }, "bypass").hint).toBe(
      "needs a look quiet.approval.subagentBypass",
    )
    expect(card({ sessionID: "ses_child" }, "manual").hint).toBeUndefined()
    expect(card({}, "bypass").hint).toBeUndefined()
  })
})

describe("permissionSubject", () => {
  test("falls back to the action when there is nothing to show", () => {
    expect(permissionSubject({ action: "edit", resources: [], metadata: undefined })).toBe("edit")
  })
})

describe("the Always label", () => {
  test("shows the start of a long scope, on its first line", () => {
    const model = quietApproval({
      request: request({ save: [`${"x".repeat(80)}\nsecond line`] }),
      t,
      decide() {},
    })

    expect(model.secondary?.label).toBe(`ui.approval.action.always:${"x".repeat(39)}…`)
  })

  test("names every pattern the answer saves, and is not offered when there is none", () => {
    const label = (save?: string[]) => quietApproval({ request: request({ save }), t, decide() {} }).secondary?.label

    expect(label(["rm *", "touch *"])).toBe("ui.approval.action.always:rm *, touch *")
    expect(label([])).toBeUndefined()
    expect(label(undefined)).toBeUndefined()
  })

  test("a spend cap stops by default; raising it is the outlined answer and a Stop is a plain rejection", () => {
    const calls: string[] = []

    const model = quietApproval({
      request: request({
        action: "molly.routing.cap",
        resources: ["session"],
        metadata: { routing: { type: "cap", scope: "session", text: "$2.03 of $2" } },
      }),
      t,
      decide: (response) => calls.push(response),
    })

    expect(model.title).toBe("ui.approval.kind.spendCap")
    expect(model.command).toBe("$2.03 of $2 this session")
    expect(model.risky).toBe(true)
    // A spend cap is not a command: it gets the meter, not the terminal prompt every command card has.
    expect(model.icon).toBe("meter")
    expect(model.primary.label).toBe("ui.approval.action.raiseOnce")
    expect(model.deny?.label).toBe("ui.approval.action.stop")
    model.primary.onSelect?.()
    model.deny?.onSelect?.()
    expect(calls).toEqual(["once", "reject"])
  })

  test("only the spend cap card changes the icon; a command card keeps the terminal prompt", () => {
    const model = quietApproval({ request: request({ action: "bash", resources: ["ls"] }), t, decide: () => {} })

    expect(model.icon).toBeUndefined()
  })

  test("the escalation card names both models and switches only on the primary answer", () => {
    const calls: string[] = []

    const model = quietApproval({
      request: request({
        action: "molly.routing.escalate",
        resources: ["anthropic/opus"],
        metadata: { routing: { type: "escalate", model: "anthropic/opus", from: "openrouter/flash", why: "Checks failed twice." } },
      }),
      t,
      decide: (response) => calls.push(response),
    })

    expect(model.title).toBe("ui.approval.kind.escalate:anthropic/opus")
    expect(model.command).toBe("openrouter/flash  →  anthropic/opus")
    expect(model.hint).toBe("Checks failed twice.")
    model.primary.onSelect?.()
    model.deny?.onSelect?.()
    expect(calls).toEqual(["once", "reject"])
  })
})

describe("waitingAction (the board's Waiting card)", () => {
  test("is the inline card's primary answer, given through the same decide", () => {
    const board: string[] = []
    const inline: string[] = []

    const action = waitingAction({ request: request(), t, decide: (response) => board.push(response) })
    const card = quietApproval({ request: request(), t, decide: (response) => inline.push(response) })

    expect(action?.label).toBe(card.primary.label)

    action?.onSelect()
    card.primary.onSelect?.()
    expect(board).toEqual(["once"])
    expect(board).toEqual(inline)
  })

  test.each([
    ["leaving the sandbox", { action: "sandbox.escape" }, "ui.approval.action.runOutside"],
    ["a risky action", { message: "[molly-sandbox] writes outside the worktree" }, "ui.permission.allowOnce"],
  ])("%s keeps its variant's label and answers once", (_, patch, label) => {
    const calls: string[] = []
    const action = waitingAction({ request: request(patch), t, decide: (response) => calls.push(response) })

    expect(action?.label).toBe(label)
    action?.onSelect()
    expect(calls).toEqual(["once"])
  })
})

describe("the offer of a session of its own", () => {
  type Offer = Partial<{ worktree: boolean; context: "fresh" | "fork"; model: string | null }>

  const offer = (subsession: Offer = {}) =>
    request({
      action: "molly.subsession.offer",
      resources: ["fix-tunnel"],
      metadata: {
        subsession: {
          type: "offer",
          title: "Fix the tunnel race",
          name: "fix-tunnel",
          prompt: "Wait for the old core to close.",
          worktree: true,
          context: "fresh",
          model: null,
          ...subsession,
        },
      },
    })

  test("New session starts it, Do it here is a normal rejection, and there is no Always", () => {
    const calls: string[] = []
    const model = quietApproval({ request: offer(), t, decide: (response) => calls.push(response) })

    expect(model.title).toBe("quiet.subsessions.offer.title")
    expect(model.command).toBe("Fix the tunnel race")
    expect(model.primary.label).toBe("quiet.subsessions.offer.start")
    expect(model.deny?.label).toBe("quiet.subsessions.offer.here")
    expect(model.secondary).toBeUndefined()
    expect(model.risky).toBeUndefined()

    model.primary.onSelect?.()
    model.deny?.onSelect?.()
    expect(calls).toEqual(["once", "reject"])
  })

  test("the hint says whether it gets a worktree, and adds the fork", () => {
    const hint = (subsession: Offer) =>
      quietApproval({ request: offer(subsession), t, decide() {} }).hint

    expect(hint({ worktree: true })).toBe("quiet.subsessions.offer.worktree")
    expect(hint({ worktree: false })).toBe("quiet.subsessions.offer.shared")
    expect(hint({ worktree: false, context: "fork" })).toBe("quiet.subsessions.offer.shared quiet.subsessions.offer.fork")
    expect(hint({ worktree: true, context: "fork" })).toBe("quiet.subsessions.offer.worktree quiet.subsessions.offer.fork")
  })

  test("the model the brain named shows at the right of the header", () => {
    expect(quietApproval({ request: offer({ model: "anthropic/sonnet" }), t, decide() {} }).meta).toBe("anthropic/sonnet")
    expect(quietApproval({ request: offer(), t, decide() {} }).meta).toBeUndefined()
  })

  test("the board's waiting card has New session as its primary action", () => {
    const calls: string[] = []
    const action = waitingAction({ request: offer(), t, decide: (response) => calls.push(response) })

    expect(action?.label).toBe("quiet.subsessions.offer.start")
    action?.onSelect()
    expect(calls).toEqual(["once"])
  })

  test("the subject of the offer is its title, not its handle", () => {
    expect(permissionSubject(offer())).toBe("Fix the tunnel race")
  })

  test("a request that cannot be read as an offer is an ordinary permission", () => {
    const model = quietApproval({ request: request({ action: "molly.subsession.offer", metadata: { subsession: 1 } }), t, decide() {} })

    expect(model.title).toBe("ui.approval.kind.permission")
  })
})

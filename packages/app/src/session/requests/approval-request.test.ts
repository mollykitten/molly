import { describe, expect, test } from "bun:test"
import { approvalRequest } from "./approval-request"

const fallback = { subject: "git push --force", scope: "git push *", message: "plain" }

describe("approvalRequest", () => {
  test("a sandbox.escape request is the sandbox card with the agent's reason", () => {
    expect(
      approvalRequest({ action: "sandbox.escape", resources: ["brew install jq"], metadata: { reason: "needs the network" } }, fallback),
    ).toEqual({ type: "sandbox-escape", command: "brew install jq", agentReason: "needs the network", source: "sandbox.escape" })
  })

  test("a plan.approve request is the plan card with the markdown the agent submitted", () => {
    expect(
      approvalRequest({ action: "plan.approve", resources: ["plan"], metadata: { plan: "# Plan\n\n- one\n- two" } }, fallback),
    ).toEqual({ type: "plan", plan: "# Plan\n\n- one\n- two", source: "plan.approve" })
  })

  test("a plan that is missing or not text is a plan card with no text", () => {
    expect(approvalRequest({ action: "plan.approve", resources: ["plan"] }, fallback)).toMatchObject({ type: "plan", plan: "" })
    expect(approvalRequest({ action: "plan.approve", resources: ["plan"], metadata: { plan: 5 } }, fallback)).toMatchObject({
      type: "plan",
      plan: "",
    })
  })

  test("a request the classifier raised is a risky action without the prefix", () => {
    expect(
      approvalRequest(
        { action: "bash", resources: ["git push *"], message: "[molly-sandbox] Force-pushing rewrites remote history." },
        fallback,
      ),
    ).toEqual({ type: "risky", command: "git push --force", reason: "Force-pushing rewrites remote history.", source: "bash" })
  })

  test("a judge check stays a permission and says where it came from", () => {
    expect(approvalRequest({ action: "bash", resources: ["bun test"], metadata: { judge: true, command: "bun test" } }, fallback)).toMatchObject({
      type: "permission",
      source: "bash · judge",
    })
  })

  test("the routing actions are the escalation and spend-cap cards, built from their metadata", () => {
    expect(
      approvalRequest(
        {
          action: "molly.routing.escalate",
          resources: ["anthropic/opus"],
          metadata: { routing: { type: "escalate", model: "anthropic/opus", from: "openrouter/flash", why: "The checks sent this work back 2 times in a row." } },
        },
        fallback,
      ),
    ).toEqual({
      type: "escalate",
      model: "anthropic/opus",
      from: "openrouter/flash",
      reason: "The checks sent this work back 2 times in a row.",
      source: "routing",
    })
    expect(
      approvalRequest(
        { action: "molly.routing.cap", resources: ["session"], metadata: { routing: { type: "cap", scope: "session", text: "$2.03 of $2" } } },
        fallback,
      ),
    ).toMatchObject({ type: "spend-cap", scope: "session", text: "$2.03 of $2 this session", source: "routing · session" })
  })

  test("anything else is a plain permission", () => {
    expect(approvalRequest({ action: "edit", resources: ["a.ts"] }, fallback)).toEqual({
      type: "permission",
      subject: "git push --force",
      scope: "git push *",
      source: "edit",
      message: "plain",
    })
  })

  test("metadata of the wrong shape is ignored, not fatal", () => {
    expect(approvalRequest({ action: "sandbox.escape", resources: ["ls"], metadata: { reason: 5, judge: "yes" } }, fallback)).toMatchObject({
      type: "sandbox-escape",
      agentReason: "",
    })
    expect(approvalRequest({ action: "bash", resources: [], metadata: "nope" }, fallback)).toMatchObject({ type: "permission", source: "bash" })
  })
})

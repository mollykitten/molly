import { describe, expect, test } from "bun:test"
import { approvalRequest } from "./approval-request"

const fallback = { subject: "git push --force", scope: "git push *", message: "plain" }

describe("approvalRequest", () => {
  test("a sandbox.escape request is the sandbox card with the agent's reason", () => {
    expect(
      approvalRequest({ action: "sandbox.escape", resources: ["brew install jq"], metadata: { reason: "needs the network" } }, fallback),
    ).toEqual({ type: "sandbox-escape", command: "brew install jq", agentReason: "needs the network", source: "sandbox.escape" })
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

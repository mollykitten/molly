import { describe, expect, test } from "bun:test"
import type { PermissionRequest } from "@opencode/client/promise"
import type { MollyExtensions } from "@opencode/schema/molly-extensions"
import { quietApproval, waitingAction } from "./approval"
import { SETTINGS_PROPOSE, serverLines, settingsDiff } from "./settings-approval"

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}:${Object.values(params).join(",")}` : key

const card = (patch: Partial<MollyExtensions.SettingsCard> = {}): MollyExtensions.SettingsCard => ({
  change: "mcp_save",
  subject: "docs",
  creates: true,
  server: {
    transport: "stdio",
    target: "npx -y docs-mcp",
    values: [{ name: "REGION", value: "eu" }],
    fields: [{ name: "API_TOKEN", kind: "env", keep: false }],
  },
  id: "proposal-1",
  hash: "h".repeat(64),
  ...patch,
})

// SAFETY: the fixture carries every field of the request that the card reads; the rest does not affect it.
const request = (settings: MollyExtensions.SettingsCard | Record<string, string> = card()) =>
  ({
    id: "per_1",
    sessionID: "ses_1",
    action: SETTINGS_PROPOSE,
    resources: ["mcp_save:docs"],
    metadata: { settings },
  }) as PermissionRequest

describe("the settings card", () => {
  test("shows the change, the server and the fields, with Apply and Reject and no Always", () => {
    const model = quietApproval({ request: request(), t, decide() {}, applySettings: async () => undefined })

    expect(model.title).toBe("quiet.settingsApproval.title")
    expect(model.secondary).toBeUndefined()
    expect(model.deny).toBeUndefined()
    expect(model.settings?.summary).toBe("quiet.settingsApproval.mcpAdd:docs")
    expect(model.settings?.server?.lines).toEqual([
      { kind: "add", text: "npx -y docs-mcp" },
      { kind: "add", text: "REGION=eu" },
    ])
    expect(model.settings?.server?.fields).toEqual([{ name: "API_TOKEN", placeholder: "quiet.settingsApproval.value" }])
  })

  test("the board gets no answer to give: only the person, in the conversation, applies a change", () => {
    expect(waitingAction({ request: request(), t, decide() {}, applySettings: async () => undefined })).toBeUndefined()
  })

  test("Apply writes first and answers only once it is written", async () => {
    const order: string[] = []

    const model = quietApproval({
      request: request(),
      t,
      decide: (response) => order.push(`decide:${response}`),
      applySettings: async (target, values) => {
        order.push(`apply:${target.id}:${target.hash.length}:${JSON.stringify(values)}`)
      },
    })

    expect(await model.settings?.apply.onApply?.({ API_TOKEN: "typed" })).toEqual({ ok: true })
    expect(order).toEqual(['apply:proposal-1:64:{"API_TOKEN":"typed"}', "decide:once"])
  })

  test("a write that fails says why and answers nothing", async () => {
    const decided: string[] = []

    const model = quietApproval({
      request: request(),
      t,
      decide: (response) => decided.push(response),
      applySettings: async () => {
        throw new Error("The settings changed since this card was shown.")
      },
    })

    expect(await model.settings?.apply.onApply?.({})).toEqual({
      ok: false,
      error: "quiet.settingsApproval.failed:The settings changed since this card was shown.",
    })
    expect(decided).toEqual([])
  })

  test("Reject answers reject, and a card without a way to write can still be rejected", () => {
    const decided: string[] = []
    const model = quietApproval({ request: request(), t, decide: (response) => decided.push(response) })

    expect(model.settings?.apply.onApply).toBeUndefined()
    model.settings?.reject.onSelect()
    expect(decided).toEqual(["reject"])
  })

  test("a field the server already has a value for says that empty keeps it", () => {
    const model = quietApproval({
      request: request(card({ creates: false, server: { transport: "http", target: "https://x.test/mcp", values: [], fields: [{ name: "Authorization", kind: "header", keep: true }] } })),
      t,
      decide() {},
    })

    expect(model.settings?.summary).toBe("quiet.settingsApproval.mcpEdit:docs")
    expect(model.settings?.server?.targetLabel).toBe("quiet.settingsApproval.address")
    expect(model.settings?.server?.fields[0]?.placeholder).toBe("quiet.settingsApproval.keep")
  })

  test("a text change shows its file and diff", () => {
    // On the wire a text change has no `server` key at all.
    const { server: _, ...text } = card({ change: "agent_save", subject: "link-checker", creates: false, before: "a\nb\n", after: "a\nc\n" })

    const model = quietApproval({
      request: request(text),
      t,
      decide() {},
    })

    expect(model.settings?.summary).toBe("quiet.settingsApproval.roleEdit:link-checker")
    expect(model.settings?.diff?.file).toBe("agents/link-checker.md")
    expect(model.settings?.diff?.lines).toEqual([
      { kind: "ctx", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "c" },
    ])
  })

  test("a request that is not a readable card is a plain permission", () => {
    expect(quietApproval({ request: request({ change: "nope" }), t, decide() {} }).settings).toBeUndefined()
  })
})

describe("serverLines", () => {
  const server = { transport: "http" as const, target: "https://new.test/mcp", values: [], fields: [] }

  test("a changed address shows the old one removed and the new one added", () => {
    expect(serverLines("mcp_save", { ...server, previousTarget: "https://old.test/mcp" })).toEqual([
      { kind: "del", text: "https://old.test/mcp" },
      { kind: "add", text: "https://new.test/mcp" },
    ])
  })

  test("the same address stays a context line, and a removal is all removed", () => {
    expect(serverLines("mcp_save", { ...server, previousTarget: "https://new.test/mcp" })).toEqual([{ kind: "ctx", text: "https://new.test/mcp" }])
    expect(serverLines("mcp_remove", server)).toEqual([{ kind: "del", text: "https://new.test/mcp" }])
  })

  test("a value the change keeps shows its name only, and one it deletes is struck out by name", () => {
    const edit = { ...server, previousTarget: "https://new.test/mcp", values: [{ name: "REGION", value: "eu" }], kept: ["Authorization"], removed: ["X-Old"] }
    expect(serverLines("mcp_save", edit)).toEqual([
      { kind: "ctx", text: "https://new.test/mcp" },
      { kind: "add", text: "REGION=eu" },
      { kind: "ctx", text: "Authorization" },
      { kind: "del", text: "X-Old" },
    ])
  })
})

describe("settingsDiff", () => {
  test("a new text is all added", () => {
    expect(settingsDiff("", "one\ntwo\n")).toEqual([
      { kind: "add", text: "one" },
      { kind: "add", text: "two" },
    ])
  })

  test("long unchanged runs show their edges only", () => {
    const before = Array.from({ length: 20 }, (_, index) => `line ${index}`).join("\n") + "\n"
    const after = before.replace("line 10\n", "line ten\n")
    const lines = settingsDiff(before, after)

    expect(lines.filter((line) => line.kind !== "ctx")).toEqual([
      { kind: "del", text: "line 10" },
      { kind: "add", text: "line ten" },
    ])
    expect(lines.filter((line) => line.text === "…")).toHaveLength(2)
    expect(lines.length).toBeLessThan(12)
  })
})

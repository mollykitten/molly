import { describe, expect, test } from "bun:test"
import type { IntegrationInfo } from "@opencode/client/promise"
import { providerNoteKey } from "@/providers/catalog/order"
import { connectKind, keyAnswer, keyFields, keyReady, providersView } from "./providers-view"

const integration = (value: {
  id: string
  name?: string
  methods?: readonly unknown[]
  connections?: readonly unknown[]
  metadata?: IntegrationInfo["metadata"]
}) =>
  // SAFETY: the tests build only the fields the view reads.
  ({ name: value.id, methods: [{ type: "key" }], connections: [], ...value }) as IntegrationInfo

const models = new Map<string, number>()

type KeyMethod = Extract<IntegrationInfo["methods"][number], { type: "key" }>

type FormField = NonNullable<KeyMethod["form"]>[number]

describe("providersView", () => {
  const methods = [{ type: "key" }, { id: "chatgpt-browser", type: "oauth", label: "ChatGPT" }]

  test("offers ChatGPT browser login alongside an API key and without a key method", () => {
    const view = providersView({ integrations: [integration({ id: "openai", methods })], models })
    expect(view.available[0]?.connect).toEqual({ type: "chatgpt", key: true })
    expect(connectKind(integration({ id: "openai", methods: methods.slice(1) }))).toEqual({ type: "chatgpt", key: false })
  })

  test("keeps ChatGPT login available and isolates each profile's authorization status", () => {
    const personal = { type: "credential", id: "crd_a", label: "Personal", method: "oauth" }
    const work = { ...personal, id: "crd_b", label: "Work", status: { status: "needs_auth", message: "Sign in again" } }

    const row = (connections: readonly unknown[]) =>
      providersView({ integrations: [integration({ id: "openai", methods, connections })], models }).connected[0]

    expect(row([personal])?.chatgpt).toBe(true)
    expect(row([{ type: "env", name: "OPENAI_API_KEY" }])?.chatgpt).toBe(true)
    expect(row([personal, work])).toMatchObject({
      chatgpt: true,
      problem: undefined,
      accounts: [
        { id: "crd_a", label: "Personal", problem: undefined },
        { id: "crd_b", label: "Work", problem: "Sign in again" },
      ],
    })
  })

  test("never lists OpenCode's own service, its plan or the console", () => {
    const view = providersView({
      integrations: ["opencode", "opencode-go", "console-acme", "openai"].map((id) => integration({ id })),
      models,
    })

    expect(view.available.map((line) => line.id)).toEqual(["openai"])
    expect(view.connected).toEqual([])
  })

  test("one of them that was connected earlier stays in Connected, so it can be disconnected", () => {
    const view = providersView({
      integrations: [
        integration({ id: "opencode", connections: [{ type: "credential", id: "crd_1", label: "key", method: "key" }] }),
        integration({ id: "opencode-go", connections: [{ type: "credential", id: "crd_2", label: "key", method: "key" }] }),
        integration({ id: "console-acme", connections: [{ type: "env", name: "ACME_KEY" }] }),
      ],
      models,
    })

    expect(view.connected.map((line) => line.id).toSorted()).toEqual(["console-acme", "opencode", "opencode-go"])
    expect(view.available).toEqual([])
  })

  test("splits connected from connectable and puts the popular ones first", () => {
    const view = providersView({
      integrations: [
        integration({ id: "zeta", name: "Zeta" }),
        integration({ id: "openrouter", name: "OpenRouter" }),
        integration({ id: "alpha", name: "Alpha" }),
        integration({
          id: "anthropic",
          name: "Anthropic",
          connections: [{ type: "credential", id: "crd_a", label: "Work key", method: "key" }],
        }),
      ],
      models: new Map([["anthropic", 4]]),
    })

    expect(view.available.map((line) => line.id)).toEqual(["openrouter", "alpha", "zeta"])
    expect(view.available.map((line) => line.popular)).toEqual([true, false, false])
    expect(view.connected).toMatchObject([
      { id: "anthropic", models: 4, accounts: [{ id: "crd_a", label: "Work key", method: "key", inUse: true }], env: [] },
    ])
  })

  test("Lutheos and SubQ are listed with the popular ones, after OpenRouter, each with its note", () => {
    const view = providersView({
      integrations: ["subq", "mistral", "lutheos", "openrouter"].map((id) => integration({ id })),
      models,
    })

    expect(view.available.map((line) => [line.id, line.popular])).toEqual([
      ["openrouter", true],
      ["lutheos", true],
      ["subq", true],
      ["mistral", false],
    ])
    expect(view.available.map((line) => providerNoteKey(line.id))).toEqual([
      undefined,
      "dialog.provider.lutheos.note",
      "dialog.provider.subq.note",
      undefined,
    ])
  })

  test("a key found in the environment is shown and cannot be removed", () => {
    const view = providersView({
      integrations: [integration({ id: "openai", connections: [{ type: "env", name: "OPENAI_API_KEY" }] })],
      models,
    })

    expect(view.connected[0]).toMatchObject({ accounts: [], env: ["OPENAI_API_KEY"] })
  })

  test("marks the first of several accounts as the one in use", () => {
    const view = providersView({
      integrations: [
        integration({
          id: "openai",
          connections: [
            { type: "credential", id: "crd_1", label: "Personal", method: "key" },
            { type: "credential", id: "crd_2", label: "Work", method: "key" },
          ],
        }),
      ],
      models,
    })

    expect(view.connected[0]?.accounts.map((account) => [account.id, account.inUse])).toEqual([
      ["crd_1", true],
      ["crd_2", false],
    ])
  })

  test("carries a problem the server reported for a connection", () => {
    const view = providersView({
      integrations: [
        integration({
          id: "claude-agent",
          methods: [{ id: "claude-login", type: "external", label: "Claude Code login" }],
          connections: [
            {
              type: "credential",
              id: "crd_c",
              label: "Claude",
              method: "external",
              status: { status: "needs_auth", message: "Claude Code is not installed." },
            },
          ],
          metadata: { billing: "subscription" },
        }),
      ],
      models,
    })

    expect(view.connected[0]).toMatchObject({
      billing: "dialog.provider.claudeAgent.subscription",
      problem: "Claude Code is not installed.",
      accounts: [{ problem: "Claude Code is not installed." }],
    })
  })

  test("warns, by name, about the Anthropic settings the shell sets for Claude Agent", () => {
    const row = (metadata: IntegrationInfo["metadata"]) =>
      providersView({
        integrations: [
          integration({
            id: "claude-agent",
            methods: [{ id: "claude-login", type: "external", label: "Claude Code login" }],
            connections: [{ type: "credential", id: "crd_c", label: "Claude", method: "external" }],
            metadata,
          }),
        ],
        models,
      }).connected[0]!

    expect(row({ billing: "subscription" }).warnings).toBeUndefined()
    expect(row({ billing: "subscription", envNames: ["ANTHROPIC_BASE_URL"] }).warnings).toEqual([
      { key: "dialog.provider.claudeAgent.envIgnored", names: "ANTHROPIC_BASE_URL" },
    ])
    expect(row({ billing: "api", envNames: ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"], envUsed: true }).warnings).toEqual([
      { key: "dialog.provider.claudeAgent.envUsed", names: "ANTHROPIC_API_KEY / ANTHROPIC_BASE_URL" },
    ])
    expect(row({ billing: "subscription", projectIgnored: ["baseURL"] }).warnings).toEqual([
      { key: "dialog.provider.claudeAgent.projectIgnored", names: "baseURL" },
    ])
  })

  test("counts the providers that need a browser sign-in and names none of them", () => {
    const view = providersView({
      integrations: [
        integration({ id: "github-copilot", methods: [{ id: "device", type: "oauth", label: "Sign in" }] }),
        integration({ id: "chatgpt", methods: [{ id: "browser", type: "oauth", label: "Sign in" }] }),
        integration({ id: "plain-env", methods: [{ type: "env", names: ["PLAIN_KEY"] }] }),
        integration({ id: "groq" }),
      ],
      models,
    })

    expect(view.available.map((line) => line.id)).toEqual(["groq"])
    expect(view.unsupported).toBe(2)
  })
})

describe("connectKind", () => {
  test("a plain key method takes the key and nothing else", () => {
    expect(connectKind(integration({ id: "groq" }))).toEqual({ type: "key", fields: [] })
  })

  test("Claude Agent connects with one press, by its own method", () => {
    expect(
      connectKind(integration({ id: "claude-agent", methods: [{ id: "claude-login", type: "external", label: "x" }] })),
    ).toEqual({ type: "external", methodID: "claude-login" })
  })

  test("another provider's external method is not offered", () => {
    expect(connectKind(integration({ id: "other", methods: [{ id: "x", type: "external", label: "x" }] }))).toBeUndefined()
  })

  test("a key form with a choice, a condition or a number is not offered", () => {
    const form = (field: FormField) => integration({ id: "azure", methods: [{ type: "key", form: [field] }] })

    expect(connectKind(form({ key: "region", type: "string", options: [{ value: "a", label: "A" }] }))).toBeUndefined()
    expect(connectKind(form({ key: "x", type: "string", when: [{ key: "y", op: "eq", value: "z" }] }))).toBeUndefined()
    expect(connectKind(form({ key: "n", type: "integer" }))).toBeUndefined()
  })

  test("text fields are asked for, hidden ones take their default", () => {
    // SAFETY: only the form of the method is read.
    const fields = keyFields({
      type: "key",
      form: [
        { key: "resource", type: "string", title: "Resource name", required: true },
        { key: "version", type: "string", hidden: true, default: "v1" },
      ],
    } as never)

    expect(fields).toEqual([
      { key: "resource", title: "Resource name", required: true, description: undefined, placeholder: undefined, default: undefined },
    ])
  })
})

describe("the key form", () => {
  const fields = [
    { key: "resource", title: "Resource", required: true },
    { key: "region", title: "Region", required: false, default: "eu" },
  ]

  test("needs the key and every required field", () => {
    expect(keyReady(fields, "", { resource: "r" })).toBe(false)
    expect(keyReady(fields, "sk-1", {})).toBe(false)
    expect(keyReady(fields, "   ", { resource: "r" })).toBe(false)
    expect(keyReady(fields, "sk-1", { resource: "r" })).toBe(true)
    expect(keyReady([], "sk-1", {})).toBe(true)
  })

  test("sends what was typed, else the default, trimmed, and leaves out the empty", () => {
    expect(keyAnswer(fields, { resource: " acme " })).toEqual({ resource: "acme", region: "eu" })
    expect(keyAnswer(fields, { resource: "acme", region: "us" })).toEqual({ resource: "acme", region: "us" })
    expect(keyAnswer([{ key: "x", title: "X", required: false }], {})).toEqual({})
  })
})

import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { App } from "@opencode/core/app"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { CerebrasPlugin, KiloPlugin, NvidiaPlugin, ZenmuxPlugin } from "@opencode/core/plugin/provider/attribution"
import { OpenRouterPlugin } from "@opencode/core/plugin/provider/openrouter"
import { MollyBrand } from "@opencode/core/plugin/molly/brand"
import { Provider } from "@opencode/core/provider"
import { withEnv } from "../../fixture/env"
import { testEffect } from "../../lib/effect"
import { PluginTestLayer } from "../fixture"

const session = { id: "ses_child", parentID: "ses_parent", projectID: "hash-of-the-origin-remote" }
const input = (providerID: string, extra: Partial<MollyBrand.RequestInput> = {}): MollyBrand.RequestInput => ({
  providerID,
  session,
  affinity: "ses_parent",
  clientName: "desktop",
  useragent: "molly/1.2.3",
  ...extra,
})

const molly = { OPENCODE_BRAND: "molly" }
const upstream = { OPENCODE_BRAND: undefined }

const run = <A>(env: Record<string, string | undefined>, fn: () => A) => {
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  Object.entries(env).forEach(([key, value]) => {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  })
  try {
    return fn()
  } finally {
    Object.entries(previous).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    })
  }
}

describe("MollyBrand request headers", () => {
  // One row per provider kind: what each gets on the wire. `x-opencode-project` is in none of the Molly rows.
  const rows: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
    ["anthropic", ["User-Agent"]],
    ["openai", ["User-Agent"]],
    ["openrouter", ["User-Agent"]],
    ["google", ["User-Agent"]],
    ["fireworks-ai", ["User-Agent", "x-session-affinity"]],
    ["claude-agent", ["User-Agent", "x-opencode-session-id", "x-opencode-parent-session-id"]],
    [
      "opencode",
      [
        "User-Agent",
        "x-opencode-session-id",
        "x-opencode-parent-session-id",
        "x-session-affinity",
        "X-Session-Id",
        "x-parent-session-id",
        "x-opencode-session",
        "x-opencode-client",
      ],
    ],
  ]

  for (const [providerID, names] of rows)
    test(`Molly sends ${providerID} only ${names.join(", ")}`, () => {
      const headers = run(molly, () => MollyBrand.requestHeaders(input(providerID)))
      expect(Object.keys(headers).sort()).toEqual([...names].sort())
      expect(headers["User-Agent"]).toBe("molly/1.2.3")
      expect(headers).not.toHaveProperty("x-opencode-project")
    })

  test("opencode-go gets the gateway set too", () => {
    const headers = run(molly, () => MollyBrand.requestHeaders(input("opencode-go")))
    expect(headers["x-opencode-session-id"]).toBe("ses_child")
    expect(headers).not.toHaveProperty("x-opencode-project")
  })

  test("upstream keeps its full set for every provider", () => {
    const headers = run(upstream, () =>
      MollyBrand.requestHeaders(input("anthropic", { useragent: "opencode/dev/1/desktop" })),
    )
    expect(headers).toEqual({
      "x-opencode-session-id": "ses_child",
      "x-opencode-parent-session-id": "ses_parent",
      "x-session-affinity": "ses_parent",
      "X-Session-Id": "ses_parent",
      "x-parent-session-id": "ses_parent",
      "User-Agent": "opencode/dev/1/desktop",
      "x-opencode-project": "hash-of-the-origin-remote",
      "x-opencode-session": "ses_parent",
      "x-opencode-client": "desktop",
    })
  })

  test("a session without a parent sends no parent headers to a gateway", () => {
    const headers = run(molly, () =>
      MollyBrand.requestHeaders(input("opencode", { session: { id: "ses_a", projectID: "p" } })),
    )
    expect(headers).not.toHaveProperty("x-opencode-parent-session-id")
    expect(headers).not.toHaveProperty("x-parent-session-id")
  })

  test("a call with no session carries the session header only for the gateway", () => {
    run(molly, () => {
      expect(MollyBrand.generateHeaders("anthropic", "ses_x")).toEqual({})
      expect(MollyBrand.generateHeaders("opencode", "ses_x")).toEqual({ "x-opencode-session": "ses_x" })
    })
    run(upstream, () =>
      expect(MollyBrand.generateHeaders("anthropic", "ses_x")).toEqual({ "x-opencode-session": "ses_x" }),
    )
  })
})

describe("MollyBrand user agent and attribution", () => {
  const app = App.make({ name: "desktop", version: "1.2.3", channel: "prod" })

  test("the User-Agent every outgoing request shares is molly/<version>", () => {
    expect(run(molly, () => App.useragent(app))).toBe("molly/1.2.3")
    expect(run(upstream, () => App.useragent(app))).toBe("opencode/prod/1.2.3/desktop")
  })

  test("the referer names Molly, not OpenCode", () => {
    expect(run(molly, () => MollyBrand.referer())).toEqual({
      "HTTP-Referer": "https://kitten.software/molly",
      "X-Title": "Molly",
    })
    expect(run(upstream, () => MollyBrand.referer())).toEqual({
      "HTTP-Referer": "https://opencode.ai/",
      "X-Title": "opencode",
    })
  })
})

const it = testEffect(PluginTestLayer)

// Every provider that gets attribution headers, under Molly's brand: none mentions opencode.
const stamped = [
  {
    plugin: KiloPlugin,
    id: "kilo",
    baseURL: "https://api.kilo.ai/api/gateway",
    pkg: "@opencode/ai/providers/openai-compatible",
  },
  {
    plugin: ZenmuxPlugin,
    id: "zenmux",
    baseURL: "https://zenmux.ai/api/v1",
    pkg: "@opencode/ai/providers/openai-compatible",
  },
  {
    plugin: NvidiaPlugin,
    id: "nvidia",
    baseURL: "https://integrate.api.nvidia.com/v1",
    pkg: "@opencode/ai/providers/openai-compatible",
  },
  { plugin: CerebrasPlugin, id: "cerebras", baseURL: undefined, pkg: "@opencode/ai/providers/cerebras" },
  { plugin: OpenRouterPlugin, id: "openrouter", baseURL: undefined, pkg: "@opencode/ai/providers/openrouter" },
] as const

for (const row of stamped)
  it.effect(`${row.id} headers say Molly under OPENCODE_BRAND=molly`, () =>
    withEnv(molly, () =>
      Effect.gen(function* () {
        const catalog = yield* Provider.Service
        yield* catalog.transform((editor) => {
          editor.update(Provider.ID.make(row.id), (provider) => {
            provider.package = row.pkg
            if (row.baseURL) provider.settings = { baseURL: row.baseURL }
          })
        })
        const plugin = yield* Plugin.Service
        const host = yield* PluginHost.make(plugin, "test")
        yield* row.plugin.effect(host) as Effect.Effect<void, never, never>
        const headers = (yield* catalog.get(Provider.ID.make(row.id)))?.headers ?? {}
        expect(JSON.stringify(headers).toLowerCase()).not.toContain("opencode")
        expect(Object.keys(headers).length).toBeGreaterThan(0)
        if (row.id !== "cerebras") expect(headers["X-Title"] ?? headers["X-BILLING-INVOKE-ORIGIN"]).toMatch(/^Molly$/)
      }),
    ),
  )

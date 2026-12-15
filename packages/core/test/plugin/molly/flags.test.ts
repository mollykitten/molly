import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { Flag } from "@opencode/core/flag"
import { FlagResolve } from "@opencode/core/flag/resolve"
import { Document, Info } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { ConfigFlag } from "@opencode/schema/config/flag"
import { MollyFlags } from "@opencode/schema/config/molly-flags"
import { testEffect } from "../../lib/effect"

const chosen: string[] = ["artifacts", "codemode_agents", "compaction_jobs", "full_codemode", "idle_compaction", "sqlite_fts"]
const keys = Object.keys(ConfigFlag.registry) as ConfigFlag.Key[]
const document = (experimental: Record<string, boolean>) =>
  new Document({ type: "document", info: new Info({ experimental: new ConfigExperimental.Info(experimental) }) })
const resolve = (input: { channel?: string; overrides?: string; entries?: Document[] } = {}) =>
  Flag.resolve({ entries: input.entries ?? [], channel: input.channel ?? "latest", overrides: input.overrides, defaultOn: MollyFlags.defaultOn })

describe("molly flag defaults", () => {
  test("a release build turns exactly the chosen flags on, and never home_memory", () => {
    for (const channel of ["latest", "beta", "my-branch", "dev", "local"]) {
      const flags = resolve({ channel })
      const on: string[] = keys.filter((key) => flags[key].enabled)
      // Local and dev builds also have upstream's own on-by-default flags; releases have only molly's.
      for (const key of chosen) expect(flags[key as ConfigFlag.Key]).toEqual({ enabled: true, source: "default" })
      expect(flags.home_memory.enabled).toBe(channel === "dev" || channel === "local")
      expect(flags.project_overlay.enabled).toBe(channel === "dev" || channel === "local")
      if (channel === "latest" || channel === "beta" || channel === "my-branch") expect([...on].sort()).toEqual(chosen)
    }
  })

  test("the chosen set is in the registry, is not opt-in or local-only, and leaves home_memory to upstream", () => {
    expect(Object.keys(MollyFlags.releaseDefaults).sort()).toEqual(chosen)
    for (const key of Object.keys(MollyFlags.releaseDefaults) as ConfigFlag.Key[]) {
      expect(keys).toContain(key)
      expect(ConfigFlag.optInOnly.has(key)).toBe(false)
      expect(ConfigFlag.localOnly.has(key)).toBe(false)
    }
    for (const key of ["home_memory", "project_overlay"] as const) {
      expect(MollyFlags.defaultOn(key)).toBe(false)
      expect(Object.keys(MollyFlags.leftOff)).toContain(key)
    }
  })

  test("config and OPENCODE_FLAGS still win over molly's defaults", () => {
    expect(resolve({ entries: [document({ sqlite_fts: false })] }).sqlite_fts).toEqual({ enabled: false, source: "config" })
    expect(resolve({ overrides: "-full_codemode" }).full_codemode).toEqual({ enabled: false, source: "env" })
    // A user's own experimental block does not switch the rest of molly's set off.
    expect(resolve({ entries: [document({ machines: true })] }).artifacts).toEqual({ enabled: true, source: "default" })
    // Opting in to home_memory still works.
    expect(resolve({ entries: [document({ home_memory: true })] }).home_memory).toEqual({ enabled: true, source: "config" })
  })

  test("upstream's own resolve is untouched without the defaults", () => {
    const flags = Flag.resolve({ entries: [], channel: "latest" })
    expect(keys.filter((key) => flags[key].enabled)).toEqual([])
  })

  const it = testEffect(
    Flag.testLayer([], { app: { channel: "latest" } }).pipe(Layer.provide(Layer.succeed(Flag.Defaults, MollyFlags.defaultOn))),
  )

  it.effect("the running server's Flag service uses them in a release build", () =>
    Effect.gen(function* () {
      expect(yield* Flag.enabled("sqlite_fts")).toBe(true)
      expect(yield* Flag.enabled("home_memory")).toBe(false)
      expect(yield* Flag.enabled("opencode_api")).toBe(false)
    }),
  )

  test("MOLLY_FLAG_DEFAULTS=0 gives upstream's defaults back", () => {
    expect(FlagResolve.defaultsFromEnv({})?.("sqlite_fts")).toBe(true)
    expect(FlagResolve.defaultsFromEnv({ MOLLY_FLAG_DEFAULTS: "1" })?.("home_memory")).toBe(false)
    for (const off of ["0", "false", "OFF", " no "]) expect(FlagResolve.defaultsFromEnv({ MOLLY_FLAG_DEFAULTS: off })).toBeUndefined()
  })
})

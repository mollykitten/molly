import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createDraftPermissionMode } from "./permission"

/** An api whose `molly.sandbox` answers `setPermissionMode` as the script says: a message to fail with, or the mode. */
function api(script: Array<"unavailable" | "ok">) {
  const calls: Array<{ sessionID: string; mode: string }> = []
  const steps = [...script]

  return {
    calls,
    api: {
      rpc: () => ({
        setPermissionMode: async (input: { sessionID: string; mode: string }) => {
          calls.push(input)
          if (steps.shift() === "unavailable") throw new Error("RPC is unavailable: molly.sandbox")

          return { permissionMode: input.mode }
        },
      }),
    } as never,
  }
}

async function draft(script: Array<"unavailable" | "ok">, chosen?: "manual" | "acceptEdits" | "auto" | "bypass") {
  const fake = api(script)

  return createRoot(async (dispose) => {
    const mode = createDraftPermissionMode({ api: fake.api, directory: () => "/work", read: async () => "manual", wait: 1 })

    await Promise.resolve()
    await Promise.resolve()
    if (chosen) mode.set(chosen)

    return { ...mode, fake, dispose }
  })
}

describe("the first write of a new session's permission mode", () => {
  test("is tried again while the plugin's RPC is not registered yet, and takes", async () => {
    const mode = await draft(["unavailable", "unavailable", "ok"], "auto")

    expect(await mode.apply("ses_1", "/work")).toBe(true)
    expect(mode.fake.calls).toEqual([
      { sessionID: "ses_1", mode: "auto" },
      { sessionID: "ses_1", mode: "auto" },
      { sessionID: "ses_1", mode: "auto" },
    ])
    mode.dispose()
  })

  test("gives up after a few attempts and says it did not take, so the first prompt is not sent", async () => {
    const mode = await draft(Array.from({ length: 20 }, () => "unavailable" as const), "bypass")

    expect(await mode.apply("ses_1", "/work")).toBe(false)
    expect(mode.fake.calls.length).toBe(8)
    mode.dispose()
  })

  test("without a mode to show (no answer from Settings) there is nothing to write", async () => {
    const fake = api(["ok"])

    await createRoot(async (dispose) => {
      const mode = createDraftPermissionMode({ api: fake.api, directory: () => "/work", read: async () => undefined, wait: 1 })

      await Promise.resolve()
      await Promise.resolve()
      expect(await mode.apply("ses_1", "/work")).toBe(false)
      expect(fake.calls).toEqual([])
      dispose()
    })
  })
})

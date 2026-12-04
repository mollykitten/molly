import { describe, expect, test } from "bun:test"
import { MollyClaudeImport } from "@opencode/schema/molly-claude-import"
import { claudeImportClient, refusalMessage, type ClaudeImportApi } from "./client"

// A test stubs the methods it reaches; the client calls no other.
const apiOf = (imports: Record<string, unknown>, onboarding: Record<string, unknown> = {}): ClaudeImportApi =>
  ({ rpc: (definition: { id: string }) => (definition.id === MollyClaudeImport.Definition.id ? imports : onboarding) }) as unknown as ClaudeImportApi

describe("claudeImportClient", () => {
  test("scan sends the sources it was asked for, or none for all", async () => {
    const seen: unknown[] = []
    const client = claudeImportClient(
      apiOf({
        scan: async (input: unknown) => {
          seen.push(input)

          return { items: [], problems: [], scanned: [] }
        },
      }),
    )

    await client.scan()
    await client.scan(["agent", "skill"])

    expect(seen).toEqual([{}, { only: ["agent", "skill"] }])
  })

  test("apply sends the choices as they are", async () => {
    const seen: unknown[] = []
    const client = claudeImportClient(
      apiOf({
        apply: async (input: unknown) => {
          seen.push(input)

          return { imported: [], skipped: [] }
        },
      }),
    )

    await client.apply([{ key: "agent:a.md", hash: "h", action: "keep-both" }])

    expect(seen).toEqual([{ choices: [{ key: "agent:a.md", hash: "h", action: "keep-both" }] }])
  })

  test("the server's refusal is an Error with its reason, any other failure is rethrown as it came", async () => {
    const dropped = new TypeError("fetch failed")
    const client = claudeImportClient(
      apiOf({
        apply: async () => {
          throw { type: "invalid", message: "Nope." }
        },
        scan: async () => {
          throw dropped
        },
      }),
    )

    await expect(client.apply([])).rejects.toThrow("Nope.")
    await expect(client.scan()).rejects.toBe(dropped)
    expect(refusalMessage({ type: "invalid", message: "x" })).toBe("x")
    expect(refusalMessage({ type: "other", message: "x" })).toBeUndefined()
  })

  test("the setup state: get, finish, reset, and the location only when given", async () => {
    const seen: unknown[] = []
    const stub = (name: string, answer: unknown) => async (input: unknown, options: unknown) => {
      seen.push([name, input, options])

      return answer
    }
    const api = apiOf({}, { get: stub("get", { done: false }), finish: stub("finish", { done: true, at: 1 }), reset: stub("reset", { done: false }) })

    expect(await claudeImportClient(api).onboarding()).toEqual({ done: false })
    expect(await claudeImportClient(api, "/work").finishOnboarding()).toEqual({ done: true, at: 1 })
    expect(await claudeImportClient(api).resetOnboarding()).toEqual({ done: false })
    expect(seen).toEqual([
      ["get", {}, undefined],
      ["finish", {}, { location: { directory: "/work" } }],
      ["reset", {}, undefined],
    ])
  })

  test("events are optional: a server without them gives a no-op", () => {
    const client = claudeImportClient(apiOf({}))

    expect(typeof client.onImported(() => {})).toBe("function")
    expect(typeof client.onOnboardingChanged(() => {})).toBe("function")
  })
})

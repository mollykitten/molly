import { describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { consentOf, type ConsentSandbox } from "./model"
import { createSandboxConsent, type ConsentClient, type ConsentTarget } from "./store"

const settle = () => new Promise((resolve) => setImmediate(resolve))

const classes = (mode: "off" | "ask"): ConsentSandbox["classes"] => [
  { class: "brain", agents: [], mode, network: true },
]

const linux: ConsentSandbox = { supported: false, runWithoutBackend: false, classes: classes("ask") }

/** A server: what it answers, and what was written to it. */
function server(sandbox: ConsentSandbox = linux) {
  const writes: boolean[] = []
  const state = { sandbox }

  const client: ConsentClient = {
    safety: async () => ({ sandbox: state.sandbox }),
    updateSandbox: async ({ patch }) => {
      writes.push(patch.runWithoutBackend)
      state.sandbox = { ...state.sandbox, runWithoutBackend: patch.runWithoutBackend }

      return { sandbox: state.sandbox }
    },
  }

  return { client, writes }
}

const target = (key: string, client: ConsentClient): ConsentTarget => ({ server: key, client: () => client })

/** The controllers of a few servers, mounted like the rows of a page. */
async function mount(targets: ConsentTarget[]) {
  const mounted = createRoot((dispose) => ({
    dispose,
    consents: targets.map((item) => createSandboxConsent(() => item)),
  }))

  await settle()

  return mounted
}

describe("consentOf", () => {
  test.each<[string, ConsentSandbox | undefined, ReturnType<typeof consentOf>]>([
    ["no answer yet", undefined, undefined],
    ["a server with a sandbox", { ...linux, supported: true }, undefined],
    ["an older server, which would ignore a yes", { supported: false, classes: classes("ask") }, undefined],
    ["no backend and no consent", linux, "ask"],
    ["consent given", { ...linux, runWithoutBackend: true }, "allowed"],
    ["the sandbox already off for every agent", { ...linux, classes: classes("off") }, undefined],
  ])("%s", (_, sandbox, expected) => expect(consentOf(sandbox)).toBe(expected))
})

describe("createSandboxConsent", () => {
  test("a yes on one server is written to that server only and changes no other", async () => {
    const a = server()
    const b = server()
    const mounted = await mount([target("ssh:a", a.client), target("ssh:b", b.client)])
    const [onA, onB] = mounted.consents

    expect([onA!.state(), onB!.state()]).toEqual(["ask", "ask"])
    await onA!.allow()

    expect(a.writes).toEqual([true])
    expect(b.writes).toEqual([])
    expect([onA!.state(), onB!.state()]).toEqual(["allowed", "ask"])

    await onA!.withdraw()
    expect(a.writes).toEqual([true, false])
    expect(onA!.state()).toBe("ask")
    mounted.dispose()
  })

  test("two views of one server see one answer, and Not now hides it without a word to the server", async () => {
    const a = server()
    const mounted = await mount([target("ssh:two-views", a.client), target("ssh:two-views", a.client)])
    const [notice, page] = mounted.consents

    notice!.dismiss()
    expect(page!.dismissed()).toBe(true)
    expect(a.writes).toEqual([])

    await page!.allow()
    expect(notice!.state()).toBe("allowed")
    mounted.dispose()
  })

  test("a write the server refuses is reported and leaves the state as it was", async () => {
    const a = server()

    const mounted = await mount([
      target("ssh:refusing", {
        ...a.client,
        updateSandbox: async () => Promise.reject(new Error("config.json is not valid JSON")),
      }),
    ])

    const [consent] = mounted.consents

    await consent!.allow()
    expect(consent!.error()).toBe("config.json is not valid JSON")
    expect(consent!.state()).toBe("ask")
    expect(consent!.busy()).toBe(false)
    mounted.dispose()
  })

  test("a change the server saved but could not answer for is read back, so it can be withdrawn", async () => {
    const a = server()

    const mounted = await mount([
      target("ssh:lost-answer", {
        ...a.client,
        updateSandbox: async (input) => {
          await a.client.updateSandbox(input)

          return Promise.reject(new Error("connection lost"))
        },
      }),
    ])

    const [consent] = mounted.consents

    await consent!.allow()
    expect(consent!.error()).toBe("connection lost")
    expect(consent!.busy()).toBe(false)
    await settle()
    expect(consent!.state()).toBe("allowed")
    mounted.dispose()
  })

  test("a read that was slower than the change does not bring the old answer back", async () => {
    const a = server()
    const slow = Promise.withResolvers<{ sandbox: ConsentSandbox }>()
    const mounted = await mount([target("ssh:slow", { ...a.client, safety: () => slow.promise })])
    const [consent] = mounted.consents

    await consent!.allow()
    slow.resolve({ sandbox: linux })
    await settle()
    expect(consent!.state()).toBe("allowed")
    mounted.dispose()
  })

  test("the answer follows the server it is shown for", async () => {
    const a = server({ ...linux, runWithoutBackend: true })
    const b = server()

    const mounted = createRoot((dispose) => {
      const [current, setCurrent] = createSignal(target("ssh:first", a.client))

      return { dispose, setCurrent, consent: createSandboxConsent(current) }
    })

    await settle()
    expect(mounted.consent.state()).toBe("allowed")
    mounted.setCurrent(target("ssh:second", b.client))
    await settle()
    expect(mounted.consent.state()).toBe("ask")
    await mounted.consent.allow()
    expect([a.writes, b.writes]).toEqual([[], [true]])
    mounted.dispose()
  })
})

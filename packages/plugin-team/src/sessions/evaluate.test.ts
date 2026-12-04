import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { SubsessionEvaluate as Evaluate, type Event } from "./evaluate.js"
import { SubsessionSafety as Safety } from "./safety.js"

const OFFER = "molly.subsession.offer"
const event = (patch: Partial<Event> = {}): Event => ({ sessionID: "ses_a", action: "edit", resources: ["a.ts"], effect: "allow", ...patch })
const deps = (patch: Partial<Evaluate.Deps> = {}): Evaluate.Deps => ({
  root: () => Effect.succeed("ses_root"),
  refusal: () => Effect.succeed(undefined),
  branches: () => Effect.succeed({ all: ["molly/w-1"], own: [] as readonly string[] }),
  now: Effect.succeed(1_000),
  offer: OFFER,
  ...patch,
})
const run = (value: Event, d: Evaluate.Deps) => Effect.runPromise(Evaluate.evaluate(value, d)).then(() => value)

describe("the permission rules of linked sessions", () => {
  test("nothing special passes untouched", async () => {
    expect((await run(event(), deps())).effect).toBe("allow")
  })

  test("the offer always asks", async () => {
    expect((await run(event({ action: OFFER }), deps())).effect).toBe("ask")
  })

  test("a refusal the user gave in another session of the family denies", async () => {
    const refusal = () => Effect.succeed({ by: "ses_other", at: 900 })
    const out = await run(event(), deps({ refusal }))
    expect(out.effect).toBe("deny")
    expect(out.message).toContain("refused")
    // The session's own refusal, or an old one, does not.
    expect((await run(event(), deps({ refusal: () => Effect.succeed({ by: "ses_a", at: 900 }) }))).effect).toBe("allow")
    expect((await run(event(), deps({ refusal, now: Effect.succeed(Evaluate.REFUSAL_TTL + 1_000) }))).effect).toBe("allow")
  })

  test("a shell that joins a child's branch asks", async () => {
    const out = await run(event({ action: "shell", resources: ["git merge molly/w-1"] }), deps())
    expect(out.effect).toBe("ask")
    expect((await run(event({ action: "shell", resources: ["git status"] }), deps())).effect).toBe("allow")
  })

  test("a child may push its own branch, but not send it to another name", async () => {
    const own = deps({ branches: () => Effect.succeed({ all: ["molly/w-1"], own: ["molly/w-1"] }) })
    expect((await run(event({ action: "shell", resources: ["git push -u origin molly/w-1"] }), own)).effect).toBe("allow")
    expect((await run(event({ action: "shell", resources: ["git push origin molly/w-1:main"] }), own)).effect).toBe("ask")
    expect((await run(event({ action: "shell", resources: ["gh pr merge 3"] }), own)).effect).toBe("ask")
    // Another session pushing that branch is joining it into something.
    expect((await run(event({ action: "shell", resources: ["git push origin molly/w-1"] }), deps())).effect).toBe("ask")
  })

  test("a refusal that has run out is dropped from the store", async () => {
    const dropped: string[] = []
    const old = deps({
      refusal: () => Effect.succeed({ by: "ses_other", at: 0 }),
      now: Effect.succeed(Evaluate.REFUSAL_TTL + 10),
      forget: (_root, key) => Effect.sync(() => void dropped.push(key)),
    })
    expect((await run(event(), old)).effect).toBe("allow")
    expect(dropped).toHaveLength(1)
  })

  test("a store that fails does not let the call through: no family asks, no refusal answer denies", async () => {
    const broken = () => Effect.fail(new Error("storage is down"))
    const noFamily = await run(event(), deps({ root: broken }))
    expect(noFamily.effect).toBe("ask")
    expect(noFamily.message).toContain("could not be checked")
    const noRefusal = await run(event(), deps({ refusal: broken }))
    expect(noRefusal.effect).toBe("deny")
    expect(noRefusal.message).toContain("could not be checked")
    const noBranches = await run(event({ action: "shell", resources: ["ls"] }), deps({ branches: broken }))
    expect(noBranches.effect).toBe("ask")
  })

  test("a rule that already denies is left alone, and the checks are never looser than the rule", async () => {
    let read = false
    const out = await run(event({ effect: "deny" }), deps({ refusal: () => Effect.sync(() => ((read = true), undefined)) }))
    expect(out.effect).toBe("deny")
    expect(read).toBe(false)
    expect(Safety.refusalKey("edit", ["a.ts"])).toContain("edit")
  })
})

import { beforeEach, describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { dict as en } from "@/runtime/i18n/en"
import { createFakeSafety } from "@/quiet/fixture/settings-fake"
import {
  PERMISSION_HINT_KEYS,
  PERMISSION_LABEL_KEYS,
  PERMISSION_MODES,
  carryBypass,
  chooseBypass,
  hasChosenBypass,
  nextPermissionMode,
  permissionModeOf,
  resetBypass,
  type PermissionMode,
} from "./permission-mode"
import { createPermissionControl, createSessionPermissionMode } from "./permission"

beforeEach(resetBypass)

describe("nextPermissionMode", () => {
  test("walks Manual, Accept edits, Plan, Auto and back to Manual, passing Bypass permissions by", () => {
    expect(nextPermissionMode("manual", false)).toBe("acceptEdits")
    expect(nextPermissionMode("acceptEdits", false)).toBe("plan")
    expect(nextPermissionMode("plan", false)).toBe("auto")
    expect(nextPermissionMode("auto", false)).toBe("manual")
  })

  test("includes Bypass permissions once it was chosen, and leaves it for Manual", () => {
    expect(nextPermissionMode("plan", true)).toBe("auto")
    expect(nextPermissionMode("auto", true)).toBe("bypass")
    expect(nextPermissionMode("bypass", true)).toBe("manual")
  })

  test("a session found in Bypass permissions goes on to Manual either way", () => {
    expect(nextPermissionMode("bypass", false)).toBe("manual")
  })
})

describe("bypass flag", () => {
  test("is kept per session, and a draft's choice carries over to the session it starts", () => {
    expect(hasChosenBypass("ses_a")).toBe(false)
    chooseBypass("draft:one")
    carryBypass("draft:one", "ses_a")
    expect(hasChosenBypass("ses_a")).toBe(true)
    expect(hasChosenBypass("ses_b")).toBe(false)
    carryBypass("draft:none", "ses_b")
    expect(hasChosenBypass("ses_b")).toBe(false)
  })
})

describe("labels", () => {
  test("every mode has a label and a hint in the English catalog, in sentence case", () => {
    for (const mode of PERMISSION_MODES) {
      expect(en[PERMISSION_LABEL_KEYS[mode]]).toBeString()
      expect(en[PERMISSION_HINT_KEYS[mode]]).toBeString()
    }

    expect(PERMISSION_MODES.map((mode) => en[PERMISSION_LABEL_KEYS[mode]])).toEqual([
      "Manual",
      "Accept edits",
      "Plan",
      "Auto",
      "Bypass permissions",
    ])
    expect(en[PERMISSION_HINT_KEYS.plan]).toBe("Read only: the agent plans, you approve")
    expect(en[PERMISSION_HINT_KEYS.bypass]).toBe("No questions. The sandbox stays on")
  })
})

describe("permissionModeOf", () => {
  test("reads the mode of a sandbox status and nothing from no status", () => {
    expect(permissionModeOf({ permissionMode: "auto" })).toBe("auto")
    expect(permissionModeOf(undefined)).toBeUndefined()
  })
})

describe("createPermissionControl", () => {
  const control = (start: PermissionMode | undefined, key = "ses_x") => {
    const [mode, setMode] = createSignal(start)
    const writes: PermissionMode[] = []

    const built = createPermissionControl({
      key: () => key,
      current: mode,
      set: (next) => {
        writes.push(next)
        setMode(next)
      },
    })

    return { built, writes }
  }

  test("Shift+Tab cycles and skips Bypass permissions until the menu chose it", () => {
    createRoot((dispose) => {
      const { built, writes } = control("manual")

      for (let step = 0; step < 5; step++) built.cycle()
      expect(writes).toEqual(["acceptEdits", "plan", "auto", "manual", "acceptEdits"])
      dispose()
    })
  })

  test("choosing Bypass permissions from the menu sets it, and the walk leaves it for Manual and reaches it again after Auto", () => {
    createRoot((dispose) => {
      const { built, writes } = control("auto")

      built.select("bypass")

      for (let step = 0; step < 5; step++) built.cycle()
      expect(writes).toEqual(["bypass", "manual", "acceptEdits", "plan", "auto", "bypass"])
      dispose()
    })
  })

  test("cycling with no known mode writes nothing", () => {
    createRoot((dispose) => {
      const { built, writes } = control(undefined)

      built.cycle()
      expect(writes).toEqual([])
      dispose()
    })
  })
})

describe("Safety page state", () => {
  test("choosing a default mode and the advanced sandbox switch write their own settings and nothing else", () => {
    const fake = createFakeSafety()

    expect(fake.safety.sandbox.defaultMode).toBe("manual")
    expect(fake.safety.sandbox.sandboxOff).toBe(false)
    fake.actions.setDefaultMode("auto")
    fake.actions.setSandboxOff(true)
    expect(fake.safety.sandbox.defaultMode).toBe("auto")
    expect(fake.safety.sandbox.sandboxOff).toBe(true)
    expect(fake.safety.sandbox.mode).toBe("ask")
    expect(fake.writes).toEqual(["defaultMode:auto", "sandboxOff:true"])
  })
})

describe("createSessionPermissionMode", () => {
  type Answer = { permissionMode: PermissionMode }

  const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

  /** A sandbox RPC that answers `status` with Manual and holds every `setPermissionMode` until the test lets it go. */
  function fake() {
    const sent: PermissionMode[] = []
    const gates: PromiseWithResolvers<Answer>[] = []

    const rpc = {
      status: async (): Promise<Answer> => ({ permissionMode: "manual" }),
      setPermissionMode: (call: { sessionID: string; mode: PermissionMode }) => {
        const gate = Promise.withResolvers<Answer>()

        sent.push(call.mode)
        gates.push(gate)

        return gate.promise
      },
    }

    return { rpc: () => rpc, sent, gates }
  }

  test("quick changes go out one at a time in order, and the picker keeps the newest through the older answers", async () => {
    const { rpc, sent, gates } = fake()
    const errors: unknown[] = []

    await createRoot(async (dispose) => {
      const control = createSessionPermissionMode({ rpc, sessionID: "ses_q", directory: () => "/work", onError: (cause) => errors.push(cause) })

      await tick()
      expect(control.mode()).toBe("manual")

      control.set("acceptEdits")
      control.set("auto")
      await tick()
      expect(control.mode()).toBe("auto")
      expect(sent).toEqual(["acceptEdits"])

      gates[0]?.resolve({ permissionMode: "acceptEdits" })
      await tick()
      expect(control.mode()).toBe("auto")
      expect(sent).toEqual(["acceptEdits", "auto"])

      gates[1]?.resolve({ permissionMode: "auto" })
      await tick()
      expect(control.mode()).toBe("auto")
      expect(errors).toEqual([])
      dispose()
    })
  })

  test("a refused change goes back to what the server last said, and an older refusal leaves a newer choice alone", async () => {
    const { rpc, gates } = fake()
    const errors: unknown[] = []

    await createRoot(async (dispose) => {
      const control = createSessionPermissionMode({ rpc, sessionID: "ses_r", directory: () => "/work", onError: (cause) => errors.push(cause) })

      await tick()
      control.set("auto")
      await tick()
      gates[0]?.reject(new Error("refused"))
      await tick()
      expect(control.mode()).toBe("manual")
      expect(errors).toHaveLength(1)

      control.set("acceptEdits")
      control.set("auto")
      await tick()
      gates[1]?.reject(new Error("refused"))
      await tick()
      expect(control.mode()).toBe("auto")
      dispose()
    })
  })
})

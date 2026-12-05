import { describe, expect, test } from "bun:test"
import { createDriver, importDriver, presetsDriver, type ClaudeImportDeps } from "./driver"
import { fakeDeps, reviewer, scan } from "./fixture"
import type { Phase } from "./machine"

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const deps = (over: Partial<ClaudeImportDeps> = {}): ClaudeImportDeps => ({
  ...fakeDeps(),
  scan: async () => scan,
  apply: async (choices) => ({
    imported: choices.map((choice) => ({ key: choice.key, kind: "agent" as const, name: "x", action: choice.action, into: "Agents", notes: [] })),
    skipped: [],
  }),
  ...over,
})

describe("the driver", () => {
  test("it reads when asked to open, and the list arrives as an event", async () => {
    let calls = 0
    const seen: Phase[] = []
    const driver = importDriver(deps({ scan: async () => (calls++, scan) }), (state) => seen.push(state))

    driver.dispatch({ type: "open" })

    expect(calls).toBe(1)
    expect(driver.state().type).toBe("scanning")

    await settle()

    expect(driver.state().type).toBe("ready")
    expect(seen.map((state) => state.type)).toEqual(["scanning", "ready"])
  })

  test("a server that has not got the RPC is a failure with its message, not a hang", async () => {
    const driver = importDriver(deps({ scan: async () => Promise.reject(new Error("The server has no claude-import yet.")) }), () => {})

    driver.dispatch({ type: "open" })
    await settle()

    expect(driver.state()).toMatchObject({ type: "failed", reason: "The server has no claude-import yet." })
  })

  test("a call that throws before it returns a promise fails the same way", async () => {
    const driver = importDriver(
      deps({
        scan: () => {
          throw new Error("Settings is still loading.")
        },
      }),
      () => {},
    )

    driver.dispatch({ type: "open" })
    await settle()

    expect(driver.state()).toMatchObject({ type: "failed", reason: "Settings is still loading." })
  })

  test("ticks, apply, the report and the scan behind it", async () => {
    let scans = 0
    let sent: unknown

    const driver = importDriver(
      deps({
        scan: async () => (scans++, scan),
        apply: async (choices) => {
          sent = choices

          return { imported: [], skipped: [] }
        },
      }),
      () => {},
    )

    driver.dispatch({ type: "open" })
    await settle()
    driver.dispatch({ type: "toggle", item: reviewer })
    driver.dispatch({ type: "apply" })

    expect(driver.state().type).toBe("applying")

    await settle()

    expect(sent).toEqual([{ key: reviewer.key, hash: reviewer.hash, action: "import" }])
    expect(driver.state()).toMatchObject({ type: "report", scan })
    expect(scans).toBe(2)
  })

  test("closing while a scan is on its way drops the answer", async () => {
    const driver = importDriver(deps(), () => {})

    driver.dispatch({ type: "open" })
    driver.dispatch({ type: "close" })
    await settle()

    expect(driver.state().type).toBe("idle")
  })

  test("the state is replaced before the effects run, and an unchanged state is not announced", () => {
    const order: string[] = []

    const driver = createDriver<number, "go" | "noop", string>(
      0,
      (state, event) => (event === "go" ? { state: state + 1, effects: ["fx"] } : { state, effects: [] }),
      (effect) => order.push(`${effect}:${driver.state()}`),
      (state) => order.push(`change:${state}`),
    )

    driver.dispatch("noop")
    driver.dispatch("go")

    expect(order).toEqual(["change:1", "fx:1"])
  })
})

describe("the presets driver", () => {
  test("it reads the presets on load and imports the ticked ones", async () => {
    const imported: string[][] = []

    const driver = presetsDriver(
      {
        presets: async () => ({ presets: [{ key: "claude:work", name: "Work", cwd: "~/dev/a", additionalFolders: [], worktree: false, exists: true }], skipped: [] }),
        importPresets: async (keys) => (imported.push([...keys]), { imported: [], skipped: [] }),
      },
      () => {},
    )

    driver.dispatch({ type: "load" })
    await settle()

    const state = driver.state()

    expect(state.type).toBe("ready")

    if (state.type !== "ready") return

    driver.dispatch({ type: "toggle", preset: state.presets.presets[0]! })
    driver.dispatch({ type: "import" })
    await settle()

    expect(imported).toEqual([["claude:work"]])
    expect(driver.state().type).toBe("done")
  })
})

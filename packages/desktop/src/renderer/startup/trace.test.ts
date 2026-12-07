import { describe, expect, test } from "bun:test"
import { startStartupTrace } from "./trace"

describe("startStartupTrace", () => {
  test("does nothing unless the trace is on", () => {
    const lines: string[] = []

    expect(startStartupTrace(undefined, (line) => lines.push(line))).toBeUndefined()
    expect(startStartupTrace(false, (line) => lines.push(line))).toBeUndefined()
    expect(lines).toEqual([])
  })

  test("does nothing where there is no PerformanceObserver", () => {
    const original = globalThis.PerformanceObserver
    // @ts-expect-error simulating an environment without the API
    delete globalThis.PerformanceObserver

    try {
      expect(startStartupTrace(true, () => {})).toBeUndefined()
    } finally {
      globalThis.PerformanceObserver = original
    }
  })

  test("writes a line with the epoch time for each molly mark, including ones made before it started", async () => {
    const lines: string[] = []
    performance.mark("molly.test-early")
    performance.mark("other.test-ignored")
    const stop = startStartupTrace(true, (line) => lines.push(line))
    performance.mark("molly.test-late")
    await new Promise((done) => setTimeout(done, 50))
    stop?.()

    const early = lines.find((line) => line.startsWith("[startup] test-early "))
    const late = lines.find((line) => line.startsWith("[startup] test-late "))
    expect(early).toMatch(/^\[startup\] test-early \d{13}$/)
    expect(late).toMatch(/^\[startup\] test-late \d{13}$/)
    expect(lines.some((line) => line.includes("ignored"))).toBe(false)
    expect(Number(late!.split(" ")[2])).toBeGreaterThanOrEqual(Number(early!.split(" ")[2]))
    expect(Math.abs(Number(late!.split(" ")[2]) - Date.now())).toBeLessThan(5000)
  })
})

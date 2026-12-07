import { describe, expect, test } from "bun:test"
import { launchOf, median, parseMainLog, parseRendererLog, summarize } from "./startup-log"

const t0 = 1796389764600

const main = `[2026-12-04 16:09:25.409] [info]  (main) app starting {
  version: '0.3.0',
  marks: {
    entry: 1796389764751,
    ready: 1796389764908,
    window: 1796389765134,
    logging: 1796389765408
  }
}
[2026-12-04 16:09:25.464] [info]  (main) layers ready {
  marks: {
    entry: 1796389764751,
    ready: 1796389764908,
    layers: 1796389765464
  }
}
[2026-12-04 16:09:25.466] [info]  (main) main window visible {
  window: 'abc',
  shownAt: 1796389765127
}
[2026-12-04 16:09:25.468] [info]  (main) starting v2 background service
[2026-12-04 16:09:25.831] [info]  (main)       v2 CLI background service starting { reason: 'missing' }
[2026-12-04 16:09:27.607] [info]  (main)       v2 CLI background service ready {
`

describe("parseMainLog", () => {
  test("reads marks relative to the launch, the last report of a mark winning", () => {
    const stages = parseMainLog(main, t0)

    expect(stages["main.entry"]).toBe(151)
    expect(stages["main.ready"]).toBe(308)
    expect(stages["main.layers"]).toBe(864)
    expect(stages["main.shown"]).toBe(527)
    expect(stages["main.storage"]).toBeUndefined()
  })

  test("reads the service lines by their own time", () => {
    const stages = parseMainLog(main, new Date("2026-12-04T16:09:25.000").getTime())

    expect(stages["service.ensure"]).toBe(468)
    expect(stages["service.starting"]).toBe(831)
    expect(stages["service.ready"]).toBe(2607)
  })
})

describe("launchOf", () => {
  test("a log belongs to the launch that began just before its entry mark", () => {
    expect(launchOf(main, t0)).toBe(main)
    expect(launchOf(main, 1796389764751 + 5000)).toBeUndefined()
    expect(launchOf("no marks here", t0)).toBeUndefined()
  })

  test("two launches in one log folder: the one asked for, not the first", () => {
    const first = main.replace(/17963897/g, "17963887")
    const both = first + main

    expect(launchOf(both, t0)).toBe(main)
    expect(parseMainLog(launchOf(both, t0)!, t0)["main.shown"]).toBe(527)
    expect(launchOf(first, 1796388764751 - 100)).toBe(first)
  })
})

describe("parseRendererLog", () => {
  test("reads [startup] lines, the first of a name winning, and ignores other lines", () => {
    const text = [
      "[2026-12-04 16:09:27.707] [info]  [desktop-onboarding] first launch onboarding evaluated [object Object]",
      "[2026-12-04 16:09:27.800] [info]  [startup] renderer.entry 1796389764900",
      "[2026-12-04 16:09:27.900] [info]  [startup] home 1796389765200",
      "[2026-12-04 16:09:27.950] [info]  [startup] home 1796389769999",
      "[2026-12-04 16:09:20.000] [info]  [startup] splash 1796389700000",
      "[2026-12-04 16:09:24.000] [info]  [startup] plugin.team 1796389764000",
    ].join("\n")

    expect(parseRendererLog(text, t0)).toEqual({ "mark.renderer.entry": 300, "mark.home": 600 })
  })
})

describe("median", () => {
  test("takes the middle value, or the rounded mean of the two middle ones", () => {
    expect(median([5, 1, 3])).toBe(3)
    expect(median([1, 2, 3, 10])).toBe(3)
    expect(median([7])).toBe(7)
    expect(() => median([])).toThrow()
  })
})

describe("summarize", () => {
  test("prints a median per stage and mode, leaves empty stages out, and names runs that never reached home", () => {
    const runs = [
      { mode: "cold", n: 1, stages: { "main.entry": 100, home: 2000 } },
      { mode: "cold", n: 2, stages: { "main.entry": 140, home: 2400 } },
      { mode: "cold", n: 3, stages: { "main.entry": 120 } },
      { mode: "warm", n: 1, stages: { "main.entry": 90, home: 600 } },
    ]

    const table = summarize("x", runs, ["cold", "warm"])

    expect(table).toContain("| main.entry | 120 | 100-140 | 90 | 90-90 |")
    expect(table).toContain("| home | 2200 | 2000-2400 | 600 | 600-600 |")
    expect(table).not.toContain("main.layers")
    expect(table).toContain("1 run(s) never reached the home screen: cold-3")
  })
})

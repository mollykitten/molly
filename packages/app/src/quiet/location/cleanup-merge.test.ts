import { describe, expect, test } from "bun:test"
import { mergePlans } from "./cleanup"

describe("mergePlans", () => {
  const offer = (directory: string) => ({ projectID: "prj_1", directory, name: directory.split("/").pop() ?? directory })
  const kept = (directory: string) => ({ directory, name: directory.split("/").pop() ?? directory, reasons: [{ type: "unchecked" as const }] })

  test("a worktree two sessions made is listed once", () => {
    const plan = mergePlans([
      { offers: [offer("/wt/a"), offer("/wt/b")], kept: [] },
      { offers: [offer("/wt/a")], kept: [] },
    ])

    expect(plan.offers.map((item) => item.directory)).toEqual(["/wt/a", "/wt/b"])
    expect(plan.kept).toEqual([])
  })

  test("a worktree that any plan keeps stays, and is not also offered", () => {
    const plan = mergePlans([
      { offers: [offer("/wt/a")], kept: [] },
      { offers: [], kept: [kept("/wt/a")] },
    ])

    expect(plan.offers).toEqual([])
    expect(plan.kept.map((item) => item.directory)).toEqual(["/wt/a"])
  })

  test("nothing to offer or keep merges to an empty plan", () => {
    expect(mergePlans([])).toEqual({ offers: [], kept: [] })
    expect(mergePlans([{ offers: [], kept: [] }])).toEqual({ offers: [], kept: [] })
  })
})

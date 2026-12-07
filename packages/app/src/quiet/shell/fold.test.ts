import { describe, expect, test } from "bun:test"
import { ROOM, foldState } from "./fold"

describe("the sidebar's fold", () => {
  test("open while the window has room, a strip when it does not", () => {
    expect(foldState({ folded: false, width: 1440, beside: true }).folded).toBe(false)
    expect(foldState({ folded: false, width: ROOM.beside - 1, beside: true }).folded).toBe(true)
    expect(foldState({ folded: false, width: ROOM.beside - 1, beside: false }).folded).toBe(false)
    expect(foldState({ folded: false, width: ROOM.page - 1, beside: false }).folded).toBe(true)
  })

  test("folded by the person stays folded whatever the width", () => {
    expect(foldState({ folded: true, width: 2000, beside: false }).folded).toBe(true)
    expect(foldState({ folded: true, width: 600, beside: true }).folded).toBe(true)
  })
})

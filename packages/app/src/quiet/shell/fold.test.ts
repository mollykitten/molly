import { describe, expect, test } from "bun:test"
import { ROOM, foldState } from "./fold"

describe("the sidebar's fold", () => {
  test("open while the window has room, a strip when it does not", () => {
    expect(foldState({ folded: false, width: 1440, need: "beside" }).folded).toBe(false)
    expect(foldState({ folded: false, width: ROOM.beside - 1, need: "beside" }).folded).toBe(true)
    expect(foldState({ folded: false, width: ROOM.beside - 1, need: "page" }).folded).toBe(false)
    expect(foldState({ folded: false, width: ROOM.page - 1, need: "page" }).folded).toBe(true)
  })

  test("the board keeps its five columns in a row: a strip below the board's width", () => {
    expect(foldState({ folded: false, width: 1440, need: "board" }).folded).toBe(true)
    expect(foldState({ folded: false, width: ROOM.board, need: "board" }).folded).toBe(false)
  })

  test("folded by the person stays folded whatever the width", () => {
    expect(foldState({ folded: true, width: 2000, need: "page" }).folded).toBe(true)
    expect(foldState({ folded: true, width: 600, need: "beside" }).folded).toBe(true)
  })
})

describe("the width fold and the person's choice", () => {
  test("a narrow window with the inspector folds the sidebar, and closing the inspector gives back what the person chose", () => {
    const width = ROOM.beside - 200

    // Left open: folded beside the inspector, open again without it.
    expect(foldState({ folded: false, width, need: "beside" }).folded).toBe(true)
    expect(foldState({ folded: false, width, need: "page" }).folded).toBe(false)
    // Folded by hand: folded either way.
    expect(foldState({ folded: true, width, need: "beside" }).folded).toBe(true)
    expect(foldState({ folded: true, width, need: "page" }).folded).toBe(true)
  })
})

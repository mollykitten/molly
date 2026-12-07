import { describe, expect, test } from "bun:test"
import { parseProjectKey } from "./project-key"

describe("a project group's key", () => {
  test("is its server and its project id", () => {
    expect(parseProjectKey("http://127.0.0.1:4096\nprj_1")).toEqual({
      server: "http://127.0.0.1:4096",
      projectID: "prj_1",
    })
  })

  test("of another shape names no project", () => {
    for (const key of ["", "prj_1", "server\n", "\nprj_1", "section\nserver\nsec_1"])
      expect(parseProjectKey(key)).toBeUndefined()
  })
})

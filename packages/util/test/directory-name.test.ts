import { expect, test } from "bun:test"
import { directoryName } from "../src/global.js"

test("OPENCODE_DIR_NAME names the directory under the XDG roots", () => {
  expect(directoryName({})).toBe("opencode")
  expect(directoryName({ OPENCODE_DIR_NAME: "molly" })).toBe("molly")
  expect(directoryName({ OPENCODE_DIR_NAME: "my-app_2.0" })).toBe("my-app_2.0")
})

test("anything that is not a plain name falls back to opencode", () => {
  for (const value of ["", "../etc", "a/b", "a b", "..", ".", ".hidden", "-x", "/abs"])
    expect(directoryName({ OPENCODE_DIR_NAME: value }), value).toBe("opencode")
})

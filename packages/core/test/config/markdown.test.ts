import { describe, expect, test } from "bun:test"
import { ConfigMarkdown } from "@opencode/core/config/markdown"

describe("ConfigMarkdown", () => {
  test("a header that names a language is not run: js front matter would be eval", () => {
    const globals = globalThis as { MOLLY_MARKDOWN_PWNED?: number }
    delete globals.MOLLY_MARKDOWN_PWNED
    for (const header of ["---js", "--- js", "---javascript"]) {
      expect(ConfigMarkdown.parseOption(`${header}\n(globalThis.MOLLY_MARKDOWN_PWNED = 1, {})\n---\nbody`)).toBeUndefined()
      expect(ConfigMarkdown.parseOption(`${header}\r\n(globalThis.MOLLY_MARKDOWN_PWNED = 1, {})\r\n---\r\nbody`)).toBeUndefined()
    }
    expect(globals.MOLLY_MARKDOWN_PWNED).toBeUndefined()
  })

  test("a plain YAML header still parses", () => {
    const parsed = ConfigMarkdown.parseOption("---\nname: x\ndescription: y\n---\nbody\n")
    expect(parsed?.data).toEqual({ name: "x", description: "y" })
    expect(parsed?.content).toBe("body\n")
  })
})

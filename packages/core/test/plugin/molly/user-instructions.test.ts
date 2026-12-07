import { afterEach, describe, expect, test } from "bun:test"
import { InstructionDiscovery } from "@opencode/core/instruction-discovery"
import { MollyHome } from "@opencode/core/plugin/molly/home"

const own = () => ({ path: MollyHome.instructions(), content: "Run builds with Bash.\n" })
const project = { path: "/project/AGENTS.md", content: "Use tabs." }

describe("the user's own instructions", () => {
  afterEach(() => {
    delete process.env.OPENCODE_BRAND
  })

  test("in Molly they sit between tags, followed by the note on reading them; other files keep their form", () => {
    process.env.OPENCODE_BRAND = "molly"
    const text = InstructionDiscovery.render([own(), project])
    expect(text).toContain(
      `# The user's own instructions\n<user_instructions source="${MollyHome.instructions()}">\nRun builds with Bash.\n</user_instructions>`,
    )
    expect(text).toContain("`tools.shell`")
    expect(text).toContain("`session_start`")
    expect(text).toContain("The model you run on is the one the system information names")
    expect(text).toEndWith("Instructions from: /project/AGENTS.md\nUse tabs.")
  })

  test("outside the Molly app the file renders as upstream renders every file", () => {
    expect(InstructionDiscovery.render([own()])).toBe(
      `Instructions from: ${MollyHome.instructions()}\nRun builds with Bash.\n`,
    )
  })
})

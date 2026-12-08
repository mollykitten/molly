import { describe, expect, test } from "bun:test"
import { MollyPromptBlocks } from "@opencode/core/plugin/molly/prompt-blocks"
import { MollyPromptPlugin } from "@opencode/core/plugin/molly/prompt"

/**
 * The block list of Molly's base prompt (`prompt-blocks.ts`) against its two files: `base.md` (Molly's own text) and
 * `claude-code.md` (the blocks that read differently on Claude Code's preset). The whole assembled prompts are held by the
 * snapshots in `prompt-layers.test.ts`; the OpenRouter one is the text Molly's own base had before it was split.
 */

const { BLOCKS, files } = MollyPromptBlocks
const ids = (base: MollyPromptBlocks.Base) => MollyPromptBlocks.included({ base })

describe("Molly's prompt blocks", () => {
  test("every block has one id, and each file has exactly the blocks the list gives it, in the list's order", () => {
    expect(new Set(BLOCKS.map((item) => item.id)).size).toBe(BLOCKS.length)
    expect([...files.molly.keys()]).toEqual(BLOCKS.filter((item) => item.molly).map((item) => item.id))
    expect([...files.claudeCode.keys()]).toEqual(
      BLOCKS.filter((item) => item.claudeCode === "own").map((item) => item.id),
    )
    for (const [id, text] of [...files.molly, ...files.claudeCode]) expect(text.length, id).toBeGreaterThan(0)
  })

  // parse() keeps the last of two blocks with one id, drops text above the first marker, and reads a marker it does not
  // recognize as block text. Each of these would change the prompt without a word, so the files are checked as written.
  test("the markers in each file are the list's ids exactly, once each, with only a note above the first", () => {
    const expected = {
      molly: BLOCKS.filter((item) => item.molly).map((item) => item.id),
      claudeCode: BLOCKS.filter((item) => item.claudeCode === "own").map((item) => item.id),
    }
    for (const name of ["molly", "claudeCode"] as const) {
      const lines = MollyPromptBlocks.sources[name].split("\n")
      const markers = lines.flatMap((line) => /^<!-- block: ([a-z0-9-]+) -->$/.exec(line)?.[1] ?? [])
      expect(markers, name).toEqual(expected[name])
      // Anything that looks like a block marker is one, spelled exactly.
      const loose = lines.filter((line) => /block\s*:/i.test(line) && line.includes("<!--"))
      expect(loose.length, name).toBe(markers.length)
      // Above the first marker: one HTML comment for people, and nothing the prompt would lose.
      const first = lines.findIndex((line) => line.startsWith("<!-- block: "))
      const preamble = lines.slice(0, first).join("\n").trim()
      expect(preamble, name).toMatch(/^<!--[\s\S]*-->$/)
      expect(preamble.indexOf("-->"), name).toBe(preamble.length - 3)
    }
  })

  test("Molly's own base is every block of base.md, without the markers", () => {
    const molly = MollyPromptBlocks.assemble({ base: "molly" })
    expect(ids("molly")).toEqual(BLOCKS.filter((item) => item.molly).map((item) => item.id))
    expect(molly).toBe(MollyPromptPlugin.texts.base)
    expect(molly).toStartWith("# Who you are\n\nYou are Molly")
    expect(molly).not.toContain("<!--")
  })

  test("on the preset only the blocks it does not cover go in, in the same order", () => {
    const preset = MollyPromptBlocks.assemble({ base: "claude_code" })
    expect(ids("claude_code")).toEqual([
      "identity",
      "engine",
      "settings",
      "docs",
      "privacy",
      "chat-surface",
      "approvals",
      "app-messages",
      "tools-map",
      "planning",
      "git-route",
      "guards",
      "notes",
      "helpers",
      "closing",
    ])
    expect(preset).not.toContain("<!--")
    // The order is the list's, whatever base: the shared blocks keep their relative order.
    const order = (base: MollyPromptBlocks.Base) => ids(base).filter((id) => ids("molly").includes(id))
    const shared = order("claude_code")
    expect(order("molly").filter((id) => shared.includes(id))).toEqual(shared)
    // The same input gives the same text, so the prompt cache holds.
    expect(MollyPromptBlocks.assemble({ base: "claude_code" })).toBe(preset)
  })

  test("Molly's identity on the preset adds to the harness's own instead of denying it", () => {
    const identity = MollyPromptBlocks.text(BLOCKS.find((item) => item.id === "identity")!, { base: "claude_code" })!
    expect(identity).toContain("You work as Molly")
    expect(identity).toContain("kitten.software")
    expect(identity).not.toMatch(/not Claude|never .*Claude Code/i)
  })
})

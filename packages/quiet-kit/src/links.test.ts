import { describe, expect, test } from "bun:test"
import { linkRuns } from "./links"

describe("linkRuns", () => {
  test("a bare host with a path is a link to its https page; the sentence around it stays text", () => {
    expect(linkRuns("Add more at claude.ai/settings/usage and keep going.")).toEqual([
      { text: "Add more at " },
      { text: "claude.ai/settings/usage", href: "https://claude.ai/settings/usage" },
      { text: " and keep going." },
    ])
  })

  test("an address with its scheme keeps it, and the punctuation after it is not part of it", () => {
    expect(linkRuns("See (https://status.example.com/incidents/42).")).toEqual([
      { text: "See (" },
      { text: "https://status.example.com/incidents/42", href: "https://status.example.com/incidents/42" },
      { text: ")." },
    ])
  })

  test("a file name, a version or an email address is not a link", () => {
    expect(linkRuns("index.ts failed on v1.2.3, write to help@example.com/support")).toEqual([
      { text: "index.ts failed on v1.2.3, write to help@example.com/support" },
    ])
  })

  test("text with no address is one run", () => {
    expect(linkRuns("Rate limited")).toEqual([{ text: "Rate limited" }])
  })
})

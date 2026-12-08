import { describe, expect, test } from "bun:test"
import { feedNotesText } from "./feed-notes"

describe("feedNotesText", () => {
  test("turns GitHub's HTML notes into plain text", () => {
    expect(
      feedNotesText(
        "<h2>What&#39;s new</h2><ul><li>Faster <b>search</b></li><li>Fix &lt;tab&gt; &amp; &quot;quotes&quot;</li></ul>",
      ),
    ).toBe("What's new\n• Faster search\n• Fix <tab> & \"quotes\"")
  })

  test("decodes numeric entities", () => {
    expect(feedNotesText("&#8212; &#x2014; &#X41; &#9999999;")).toBe("— — A &#9999999;")
  })

  test("decodes an escaped entity once", () => {
    expect(feedNotesText("&amp;lt;")).toBe("&lt;")
  })

  test("joins the notes of several versions and skips empty ones", () => {
    expect(
      feedNotesText([
        { version: "2.0.0", note: "<p>Two</p>" },
        { version: "1.9.0", note: null },
        { version: "1.8.0", note: "Eight" },
      ]),
    ).toBe("2.0.0\nTwo\n\n1.8.0\nEight")
  })

  test("returns nothing when the feed has no notes", () => {
    expect(feedNotesText(null)).toBeUndefined()
    expect(feedNotesText(undefined)).toBeUndefined()
    expect(feedNotesText("<p> </p>")).toBeUndefined()
    expect(feedNotesText([])).toBeUndefined()
  })

  test("cuts long notes to 1500 characters with an ellipsis", () => {
    const text = feedNotesText("a".repeat(2000))

    expect(text).toBe(`${"a".repeat(1500)}…`)
  })
})

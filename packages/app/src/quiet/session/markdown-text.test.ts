import { describe, expect, test } from "bun:test"
import { withoutRemoteImages } from "./markdown-text"

describe("withoutRemoteImages", () => {
  test("text without an image comes back as it is", () => {
    const text = "## Done\n\nSee [the notes](https://example.com/n) and `code`.\n\n- one"

    expect(withoutRemoteImages(text)).toBe(text)
  })

  test("a markdown image becomes the link it would have loaded", () => {
    expect(withoutRemoteImages("Chart: ![sales](https://images.example/chart.png) above")).toBe(
      "Chart: [sales](https://images.example/chart.png) above",
    )
    expect(withoutRemoteImages("![](https://t.example/p.gif)")).toBe("[](https://t.example/p.gif)")
    expect(withoutRemoteImages("![a][ref]\n\n[ref]: https://t.example/p.gif")).toBe("[a][ref]\n\n[ref]: https://t.example/p.gif")
  })

  test("raw media tags are dropped, also when they span lines", () => {
    expect(withoutRemoteImages('a <img src="https://t.example/p.gif"> b')).toBe("a  b")
    expect(withoutRemoteImages('a <img\n  src="https://t.example/p.gif"\n  alt="x"> b')).toBe("a  b")
    expect(withoutRemoteImages('<video src="https://t.example/v.mp4"></video><audio src="x"></audio>')).toBe("")
    expect(withoutRemoteImages('<picture><source srcset="https://t.example/p.webp"><img src="x"></picture>')).toBe("")
  })

  test("code is left as written: fenced, unclosed, tilde and inline", () => {
    const fenced = "```md\n![x](https://t.example/p.gif)\n<img src=y>\n```"
    const unclosed = "Text\n\n```html\n<img src=\"https://t.example/p.gif\">"
    const tilde = "~~~\n![x](y)\n~~~"
    const inline = "Write `![x](y)` or ``<img src=y>`` for an image."

    expect(withoutRemoteImages(fenced)).toBe(fenced)
    expect(withoutRemoteImages(unclosed)).toBe(unclosed)
    expect(withoutRemoteImages(tilde)).toBe(tilde)
    expect(withoutRemoteImages(inline)).toBe(inline)
  })

  test("the text after a closed fence is cleaned again", () => {
    expect(withoutRemoteImages("```\n![a](b)\n```\n\n![c](https://t.example/p.gif)")).toBe(
      "```\n![a](b)\n```\n\n[c](https://t.example/p.gif)",
    )
  })

  test("an escaped bang stays, and an image cut off by the stream stays text", () => {
    expect(withoutRemoteImages("Wow\\![x](y)")).toBe("Wow\\![x](y)")
    expect(withoutRemoteImages("See ![chart](https://images.ex")).toBe("See [chart](https://images.ex")
    expect(withoutRemoteImages('<img src="https://t.example/p')).toBe("")
  })
})

import { describe, expect, test } from "bun:test"
import { contextOf, fold, keyOf, marksIn, nearest, sameContext, search, step, type Piece } from "./find-text"

const pieces = (...texts: string[]): Piece<string>[] => texts.map((text, index) => ({ text, node: `n${index}` }))

describe("fold and search", () => {
  test("finds a phrase without regard to case, never overlapping", () => {
    expect(search("The tunnel and the TUNNEL", fold("tunnel").text)).toEqual([
      [4, 10],
      [19, 25],
    ])
    expect(search("aaaa", "aa")).toEqual([
      [0, 2],
      [2, 4],
    ])
  })

  test("a final sigma and a plain one are the same letter, and a no-break space is a space, in the text and in the query", () => {
    // Lower-casing a whole word ends it with "ς"; the person types "σ".
    expect(search("ΟΔΟΣ και οδός", fold("οδοσ").text)).toEqual([[0, 4]])
    expect(search("οδος", fold("ΟΔΟΣ").text)).toEqual([[0, 4]])
    expect(search("a\u00a0b and a b", fold("a b").text)).toEqual([
      [0, 3],
      [8, 11],
    ])
    expect(search("a b", fold("a\u00a0b").text)).toEqual([[0, 3]])
    // The length does not change, so the offsets stay those of the original text.
    expect(fold("ΟΔΟΣ\u00a0x").text.length).toBe(6)
    expect(fold("ΟΔΟΣ\u00a0x").back).toBeUndefined()
  })

  test("a folded text that changes length keeps the sigma and space rules too", () => {
    const text = "İ ΟΔΟΣ\u00a0x"
    const found = search(text, fold("οδοσ x").text)

    expect(found.map(([from, to]) => text.slice(from, to))).toEqual(["ΟΔΟΣ\u00a0x"])
  })

  test("finds nothing for an empty needle or text", () => {
    expect(search("abc", "")).toEqual([])
    expect(search("", "a")).toEqual([])
  })

  test("a character that changes length when folded keeps the offsets in the original text", () => {
    // "İ" is one unit and folds to two ("i" and a combining dot): the match after it must not shift by one.
    const text = "İstanbul and Istanbul"
    expect(fold("İ").text.length).toBe(2)

    const found = search(text, fold("istanbul").text)
    // The first one starts after the dot that "İ" folds into: "i̇stanbul" does not contain "istanbul" at the start.
    expect(found.map(([from, to]) => text.slice(from, to))).toEqual(["Istanbul"])

    const dotted = search("x İ y", fold("i̇").text)
    expect(dotted.map(([from, to]) => "x İ y".slice(from, to))).toEqual(["İ"])

    // A match after a lengthened character is where the text says it is.
    expect(search("İİ end END", fold("end").text).map(([from, to]) => "İİ end END".slice(from, to))).toEqual(["end", "END"])
  })

  test("an end inside a folded character reaches the end of that character", () => {
    const found = search("aİb", fold("a").text + "i")

    expect(found).toEqual([[0, 2]])
  })

  test("the limit stops the search", () => {
    expect(search("a a a a", "a", 2)).toHaveLength(2)
  })
})

describe("marksIn", () => {
  test("a match inside one node", () => {
    expect(marksIn(pieces("hello world"), "world")).toEqual([
      { start: { node: "n0", offset: 6 }, end: { node: "n0", offset: 11 } },
    ])
  })

  test("a phrase through inline code and bold text spans the nodes", () => {
    // "wait for <code>close()</code> to <b>finish</b>"
    const block = pieces("wait for ", "close()", " to ", "finish")

    expect(marksIn(block, "for close() to fin")).toEqual([
      { start: { node: "n0", offset: 5 }, end: { node: "n3", offset: 3 } },
    ])
  })

  test("a match that ends on a seam ends in the node before it, one that starts on a seam starts in the node after", () => {
    const block = pieces("ab", "cd")

    expect(marksIn(block, "ab")).toEqual([{ start: { node: "n0", offset: 0 }, end: { node: "n0", offset: 2 } }])
    expect(marksIn(block, "cd")).toEqual([{ start: { node: "n1", offset: 0 }, end: { node: "n1", offset: 2 } }])
    expect(marksIn(block, "bc")).toEqual([{ start: { node: "n0", offset: 1 }, end: { node: "n1", offset: 1 } }])
  })

  test("empty nodes hold no match end", () => {
    const block = pieces("ab", "", "cd", "")

    expect(marksIn(block, "bc")).toEqual([{ start: { node: "n0", offset: 1 }, end: { node: "n2", offset: 1 } }])
  })

  test("blocks are not joined: a phrase across two blocks is not found", () => {
    expect(marksIn(pieces("the end"), "end start")).toEqual([])
    expect(marksIn(pieces("start of"), "end start")).toEqual([])
  })

  test("several matches through many nodes", () => {
    const block = pieces("a", "b", "a", "b", "ab")
    const found = marksIn(block, "ab")

    expect(found).toHaveLength(3)
    expect(found[1]).toEqual({ start: { node: "n2", offset: 0 }, end: { node: "n3", offset: 1 } })
  })

  test("a folded character in the middle keeps later offsets in the right node", () => {
    const block = pieces("İ", "xy")

    expect(marksIn(block, "xy")).toEqual([{ start: { node: "n1", offset: 0 }, end: { node: "n1", offset: 2 } }])
  })

  test("no needle, no pieces: no match", () => {
    expect(marksIn(pieces("abc"), "")).toEqual([])
    expect(marksIn([], "a")).toEqual([])
  })
})

describe("nearest", () => {
  // Matches at 100 px steps from the top of the conversation, each 20 px tall.
  const band = (index: number) => ({ top: index * 100, bottom: index * 100 + 20 })

  test("the first match in the view", () => {
    expect(nearest(10, band, { top: 250, bottom: 650 })).toBe(3)
  })

  test("with none in the view, the nearest above, else the first below", () => {
    // Between match 3 (300..320) and match 4 (400..420).
    expect(nearest(10, band, { top: 330, bottom: 390 })).toBe(3)
    // Above the first match, there is none above: the first.
    expect(nearest(10, band, { top: -500, bottom: -300 })).toBe(0)
    // Below the last: the last, which is above the view.
    expect(nearest(10, band, { top: 5000, bottom: 5400 })).toBe(9)
  })

  test("a match that is cut by the top edge of the view counts as in view", () => {
    expect(nearest(10, band, { top: 310, bottom: 390 })).toBe(3)
  })

  test("a match that only touches the bottom edge is not in view", () => {
    expect(nearest(10, band, { top: 0, bottom: 100 })).toBe(0)
    expect(nearest(10, band, { top: 120, bottom: 400 })).toBe(2)
  })

  test("asks for few edges", () => {
    let asked = 0

    nearest(
      100_000,
      (index) => {
        asked += 1

        return band(index)
      },
      { top: 4_000_000, bottom: 4_000_500 },
    )
    expect(asked).toBeLessThan(40)
  })

  test("no matches", () => {
    expect(nearest(0, band, { top: 0, bottom: 100 })).toBe(-1)
  })
})

describe("step", () => {
  test("goes down and up, round the ends", () => {
    expect(step(0, 3, 1)).toBe(1)
    expect(step(2, 3, 1)).toBe(0)
    expect(step(0, 3, -1)).toBe(2)
    expect(step(1, 3, -1)).toBe(0)
  })

  test("without a current match the first or the last", () => {
    expect(step(-1, 3, 1)).toBe(0)
    expect(step(-1, 3, -1)).toBe(2)
    expect(step(0, 0, 1)).toBe(-1)
  })
})

describe("keyOf", () => {
  test("names a turn and a place in it, and a repeated turn id", () => {
    expect(keyOf("msg_1", 2)).toBe("msg_1#2")
    expect(keyOf("tail", 0, 1)).toBe("tail#0~1")
  })
})

describe("finding a match again by what surrounds it", () => {
  test("the context is the text around the match in its nodes, cut at a size", () => {
    expect(contextOf("abcdefgh", 3, "abcdefgh", 5, 2)).toBe("bc\u0000fg")
    expect(contextOf("ab", 1, "ab", 1, 24)).toBe("a\u0000b")
  })

  test("of several matches with the same context, the one at the same distance from the end", () => {
    const contexts = ["a", "b", "a", "a", "c", "a"]

    expect(sameContext(contexts, "a", 0)).toBe(5)
    expect(sameContext(contexts, "a", 3)).toBe(2)
    expect(sameContext(contexts, "a", 2)).toBe(3)
    expect(sameContext(contexts, "z", 0)).toBe(-1)
    expect(sameContext([], "a", 0)).toBe(-1)
  })
})

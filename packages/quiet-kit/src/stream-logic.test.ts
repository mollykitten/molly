import { describe, expect, test } from "bun:test"
import { REVEAL, revealEnd, revealIdle, startReveal, stepReveal, type Reveal } from "./stream-logic"

const FRAME = 1000 / 60

/** Steps the reveal frame by frame for `ms` with the same text; returns every state on the way. */
function run(state: Reveal, text: string, ms: number) {
  const states: Reveal[] = []
  let current = state

  for (let time = 0; time < ms; time += FRAME) {
    current = stepReveal(current, text, FRAME)
    states.push(current)
  }

  return states
}

/** The time in milliseconds until the reveal shows `length` characters. */
function timeTo(states: Reveal[], length: number) {
  const index = states.findIndex((state) => state.shown >= length)

  return index < 0 ? Infinity : (index + 1) * FRAME
}

const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index % 10}`).join(" ") + " "

describe("stepReveal pace", () => {
  test("a burst is not shown at once but in many steps", () => {
    const text = words(100)
    const states = run(startReveal(""), text, 2000)

    expect(states[0].shown).toBeLessThan(text.length / 10)
    expect(new Set(states.map((state) => state.shown)).size).toBeGreaterThan(20)
  })

  for (const size of [600, 5000, 30000]) {
    test(`a single burst of ${size} characters is worked off within maxLag`, () => {
      const text = words(Math.ceil(size / 6)).slice(0, size)
      const states = run(startReveal(""), text, 3000)
      const lastWord = text.lastIndexOf(" ") + 1

      expect(timeTo(states, lastWord)).toBeLessThanOrEqual(REVEAL.maxLag)
    })
  }

  test("bursts every 400 ms: the tail stays within maxLag of what arrived", () => {
    const full = words(2000)
    let state = startReveal("")
    let received = 0
    const arrivals: { at: number; length: number }[] = []
    let worst = 0

    for (let time = 0; time < 30_000; time += FRAME) {
      if (time >= arrivals.length * 400 && received < full.length) {
        received = Math.min(full.length, received + 300)
        arrivals.push({ at: time, length: received })
      }

      state = stepReveal(state, full.slice(0, received), FRAME)

      // The oldest arrival not yet shown up to its last whole word: how long it has waited.
      for (const arrival of arrivals) {
        const lastWord = full.lastIndexOf(" ", arrival.length - 1) + 1

        if (state.shown < lastWord) {
          worst = Math.max(worst, time - arrival.at)
          break
        }
      }
    }

    expect(worst).toBeLessThanOrEqual(REVEAL.maxLag)
    expect(state.shown).toBe(full.length)
  })

  for (const size of [600, 3000, 10000]) {
    test(`a burst of ${size} characters followed by a delta every frame is still worked off within maxLag`, () => {
      const full = words(4000)
      const lastWord = full.lastIndexOf(" ", size - 1) + 1
      let state = startReveal("")
      let received = size
      let time = 0

      while (state.shown < lastWord && time < 5000) {
        state = stepReveal(state, full.slice(0, received), FRAME)
        received += 2
        time += FRAME
      }

      expect(time).toBeLessThanOrEqual(REVEAL.maxLag)
    })
  }

  test("a few words at the slowest pace still come in quickly", () => {
    const states = run(startReveal("Hello"), "Hello there friend ", 1000)

    expect(timeTo(states, "Hello there friend ".length)).toBeLessThan(300)
  })

  test("the shown part never shrinks while the text only grows", () => {
    const full = words(300)
    let state = startReveal("")
    let last = 0

    for (let length = 0; length <= full.length; length += 7) {
      state = stepReveal(state, full.slice(0, length), FRAME)
      expect(state.shown).toBeGreaterThanOrEqual(last)
      last = state.shown
    }
  })
})

describe("stepReveal ends", () => {
  test("the turn's end shows everything in the same step", () => {
    const text = words(500) + "and the last wor"
    const state = stepReveal(stepReveal(startReveal(""), text, FRAME), text, FRAME, false)

    expect(state.shown).toBe(text.length)
    expect(revealIdle(state)).toBe(true)
  })

  test("a rewrite falls back to what the two texts share", () => {
    const old = "The answer is forty two, and that is final. "
    const shown = { ...startReveal(old) }
    const next = stepReveal(shown, "The answer is seven. ", FRAME)

    expect(next.shown).toBeLessThanOrEqual("The answer is ".length)
    expect(next.text.slice(0, next.shown)).toBe("The answer is seven. ".slice(0, next.shown))
  })

  test("after the text got shorter, what is written next comes in at the reveal's pace, not at once", () => {
    const old = "The core closes first. Then the tunnel restarts on the new network. "
    const shorter = "The core closes first. "
    // Mid-reveal: the reveal's position has got well past what the shorter text keeps.
    let state: Reveal = { text: old, shown: shorter.length, position: 60, rate: 200, target: 200, still: 0 }

    state = stepReveal(state, shorter, FRAME)
    const longer = shorter + "After that the app reconnects and the queue drains, one message at a time. "
    const before = state.shown

    state = stepReveal(state, longer, FRAME)
    // One frame shows at most a frame's worth of the new text (rate 200 is ~3 characters, one short word at most).
    expect(state.shown - before).toBeLessThan(8)
    expect(timeTo(run(state, longer, 1500), longer.length)).toBeLessThanOrEqual(REVEAL.maxLag + FRAME * 2)
  })

  test("CJK without spaces goes by characters, mixed with spaced words it stays whole per word", () => {
    const cjk = "网络切换时旧的核心仍然打开新的核心已经启动所以隧道崩溃了必须先关闭旧核心再启动新核心这样就不会崩溃"

    for (let index = 1; index < cjk.length; index++) {
      const end = revealEnd(cjk, index, true)

      expect(end).toBeLessThanOrEqual(index)
      expect(index - end).toBeLessThan(2)
    }

    const mixed = "The 核心 closes, then 隧道 restarts on Wi-Fi "

    for (let index = 1; index < mixed.length; index++) {
      const end = revealEnd(mixed, index, true)

      // A cut is next to a space (or at the start): never inside "核心", "隧道" or "Wi-Fi".
      expect(end === 0 || /\s/.test(mixed[end - 1]!) || /\s/.test(mixed[end] ?? " ")).toBe(true)
    }
  })

  test("the last word waits for its end, then shows once the text has been still for a moment", () => {
    const text = "It waits for the old core first."
    const states = run(startReveal("It waits for the old "), text, 1000)
    const early = states.filter((state) => state.still < REVEAL.settle)

    expect(Math.max(...early.map((state) => state.shown))).toBe("It waits for the old core ".length)
    expect(states.at(-1)?.shown).toBe(text.length)
    expect(revealIdle(states.at(-1)!)).toBe(true)
  })

  test("idle only once nothing would change", () => {
    const text = "Half a wor"
    let state = stepReveal(startReveal(""), text, FRAME)

    while (state.position < text.length) state = stepReveal(state, text, FRAME)

    expect(state.shown).toBeLessThan(text.length)
    expect(revealIdle(state)).toBe(false)

    state = stepReveal(state, text, REVEAL.settle)
    expect(revealIdle(state)).toBe(true)
  })
})

describe("revealEnd", () => {
  test("never inside a word", () => {
    const text = "Reading the tunnel code now"

    for (let index = 0; index <= text.length; index++) {
      const end = revealEnd(text, index, true)

      expect(end === 0 || end === text.length || /\s/.test(text[end]) || /\s/.test(text[end - 1])).toBe(true)
      expect(end).toBeLessThanOrEqual(index)
    }
  })

  test("a long word goes by characters, without a jump", () => {
    const long = "x".repeat(80)
    const text = `see ${long} here`
    const ends = Array.from({ length: text.length + 1 }, (_, index) => revealEnd(text, index, true))

    for (let index = 1; index < ends.length; index++) expect(ends[index] - ends[index - 1]).toBeLessThanOrEqual(5)
  })

  test("text with no spaces goes by characters", () => {
    const text = "это".repeat(30)

    expect(revealEnd(text, 50, true)).toBe(50)
  })

  test("never splits an emoji or a surrogate pair", () => {
    const text = "Cats " + "🐈‍⬛".repeat(20) + "👍🏽".repeat(10)

    for (let index = 0; index <= text.length; index++) {
      const end = revealEnd(text, index, true)
      const shown = text.slice(0, end)

      expect(shown.length === 0 || !/[\ud800-\udbff]$/.test(shown)).toBe(true)
      expect(/‍$/.test(shown)).toBe(false)
    }
  })

  test("a code fence's opening line comes whole or not at all", () => {
    const text = "Here:\n```typescript\nconst a = 1\n"
    const start = "Here:\n".length

    for (let index = start + 1; index < start + "```typescript\n".length; index++) {
      const end = revealEnd(text, index, true)
      expect(end === start || end === start + "```typescript\n".length).toBe(true)
    }
  })

  test("an unfinished fence line at the end is held, even once the tail has settled", () => {
    const text = "Here:\n```da"

    expect(revealEnd(text, text.length, true)).toBe("Here:\n".length)
    expect(revealEnd(text, text.length, false)).toBe("Here:\n".length)
  })

  test("an unfinished table row at the end waits while the tail is live, and shows once it has settled", () => {
    const text = "| file | change |\n|---|---|\n| src/a.ts | chan"

    expect(revealEnd(text, text.length, true)).toBe("| file | change |\n|---|---|\n".length)
    expect(revealEnd(text, text.length, false)).toBe(text.length)
  })

  test("a table's head waits for its divider", () => {
    const head = "Files:\n| file | change |\n"

    expect(revealEnd(head, head.length, true)).toBe("Files:\n".length)
    expect(revealEnd(head + "|--", head.length + 3, true)).toBe("Files:\n".length)
    // Not for longer than the tail stays live: a head with nothing under it for `settle` shows.
    expect(revealEnd(head, head.length, false)).toBe(head.length)

    const table = head + "|---|---|\n| a | b |\n"

    expect(revealEnd(table, head.length - 2, true)).toBe(head.length + "|---|---|\n".length)
  })

  test("a table without bars at the line's ends: the head waits for its divider, a row comes whole", () => {
    const head = "Files:\nfile | change\n"

    for (const divider of ["-", "---", "--- |", "--- | --"]) {
      const text = head + divider

      expect(revealEnd(text, text.length, true)).toBe("Files:\n".length)
    }

    const table = head + "--- | ---\nsrc/a.ts | waits\n"

    expect(revealEnd(table, head.length - 3, true)).toBe(head.length + "--- | ---\n".length)
    expect(revealEnd(table + "src/b.ts | chan", table.length + 12, true)).toBe(table.length)
  })

  test("prose with a bar in it waits for its line or for the tail to settle, and shows once the next line shows it is no table", () => {
    const text = "Use a || b here and go on "

    expect(revealEnd(text, 10, true)).toBe(0)
    expect(revealEnd(text, 10, false)).toBe(10)
    expect(revealEnd(text + "\nNext line ", text.length + 5, true)).toBe(text.length + 5)
  })

  test("a pipe at the end of the text waits no longer than the tail stays live", () => {
    const text = "First run it.\nThen try cmd | grep err"

    expect(revealEnd(text, text.length, true)).toBe("First run it.\n".length)
    expect(revealEnd(text, text.length, false)).toBe(text.length)

    // Through the reveal: the text stops there, and the line shows `settle` later at the latest.
    let state = startReveal("")
    state = stepReveal(state, text, 16)
    for (let time = 0; time < REVEAL.maxLag + REVEAL.settle + 64; time += 16) state = stepReveal(state, text, 16)
    expect(state.text.slice(0, state.shown)).toBe(text)
  })

  test("a pipe in a code block is no table: it shows as it comes", () => {
    const text = "Run:\n```sh\ncat log.txt | grep error | sort\n"

    // A finished line with bars at the end of the text would wait for a divider outside a code block.
    expect(revealEnd(text, text.length, true)).toBe(text.length)
    expect(revealEnd(text + "cat b | wc", text.length + 6, true)).toBe(text.length + 6)
  })

  test("an unfinished fence line without a newline waits even after the tail settled, through the reveal too", () => {
    const text = "Here is the fix:\n```"

    let state = startReveal("")
    state = stepReveal(state, text, 16)
    for (let time = 0; time < 3000; time += 16) state = stepReveal(state, text, 16)
    expect(state.text.slice(0, state.shown)).toBe("Here is the fix:\n")
  })

  test("a fence indented four or more spaces inside a list comes whole", () => {
    const text = "1. Step one:\n\n    ```typescript\n    const a = 1\n"

    for (let index = "1. Step one:\n\n".length + 1; index < "1. Step one:\n\n    ```typescript\n".length; index++) {
      expect(revealEnd(text, index, true)).toBe("1. Step one:\n\n    ```typescript\n".length)
    }
  })

  test("an unfinished head without a bar at its start waits for its line while live", () => {
    const text = "Files:\nfile | cha"

    expect(revealEnd(text, text.length, true)).toBe("Files:\n".length)
  })

  test("a cluster longer than a few characters is never split", () => {
    const zalgo = "e" + "\u0301".repeat(25)
    const text = "x".repeat(40) + zalgo + "y".repeat(10)

    for (let index = 41; index < 41 + zalgo.length; index++) expect([40, 40 + zalgo.length]).toContain(revealEnd(text, index, true))
  })

  test("a line that starts with a bar but has no divider under it shows whole", () => {
    const text = "| not a table\nJust text after it "

    expect(revealEnd(text, 5, true)).toBe("| not a table\n".length)
  })

  test("not live, the whole text may show", () => {
    expect(revealEnd("Done here", 9, false)).toBe(9)
    expect(revealEnd("Done here", 9, true)).toBe(5)
  })
})

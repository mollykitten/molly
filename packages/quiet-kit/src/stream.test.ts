import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { createSmoothText } from "./stream"

// The view's loop with frames played by hand: each frame's time is a little earlier than the moment it was asked for, as a
// display's frames are (the time a frame started, not when its callback runs).

let frames: FrameRequestCallback[] = []
let clock = 1000
const original = { request: globalThis.requestAnimationFrame, cancel: globalThis.cancelAnimationFrame, now: performance.now }

beforeEach(() => {
  frames = []
  clock = 1000
  globalThis.requestAnimationFrame = (callback) => frames.push(callback)
  globalThis.cancelAnimationFrame = () => {}
  performance.now = () => clock
})

afterEach(() => {
  globalThis.requestAnimationFrame = original.request
  globalThis.cancelAnimationFrame = original.cancel
  performance.now = original.now
})

/** Plays frames 16 ms apart, each stamped a few milliseconds before the clock, until none is asked for or `ms` ran out. */
function play(ms: number) {
  for (let time = 0; time < ms && frames.length > 0; time += 16) {
    const now = frames
    frames = []
    for (const frame of now) frame(clock - 5)
    clock += 16
  }
}

/** Mounts the hook in its own root, as a block of the transcript does; the effects have run when it returns. */
function mount(initial: string, motion?: "reduce") {
  if (motion) document.documentElement.dataset.motion = motion

  return createRoot((dispose) => {
    const [text, setText] = createSignal(initial)
    const [live, setLive] = createSignal(true)
    const shown = createSmoothText(text, live)

    return { shown, setText, setLive, dispose }
  })
}

afterEach(() => {
  delete document.documentElement.dataset.motion
})

describe("createSmoothText", () => {
  test("the text a block has when it mounts shows at once", () => {
    const block = mount("Already here. ")

    expect(block.shown()).toBe("Already here. ")
    block.dispose()
  })

  test("text that comes in after an idle moment is revealed, although the first frame is stamped before it was asked for", () => {
    const block = mount("Fixed. The controller ")

    play(1000)
    expect(frames).toHaveLength(0)

    // The next delta: the loop starts again and runs until the text is shown, its last word once the text has been still.
    block.setText("Fixed. The controller waits for the old core first.")
    play(2000)

    expect(block.shown()).toBe("Fixed. The controller waits for the old core first.")
    expect(frames).toHaveLength(0)
    block.dispose()
  })

  test("a burst is shown in steps, and the turn's end shows the rest in the same update", () => {
    const block = mount("")
    const burst = "word ".repeat(400)

    block.setText(burst)
    play(100)

    expect(block.shown().length).toBeGreaterThan(0)
    expect(block.shown().length).toBeLessThan(burst.length)

    block.setLive(false)
    expect(block.shown()).toBe(burst)
    block.dispose()
  })

  test("under the app's reduced motion a burst shows at once", () => {
    const block = mount("", "reduce")

    block.setText("word ".repeat(400))
    expect(block.shown()).toBe("word ".repeat(400))
    block.dispose()
  })
})

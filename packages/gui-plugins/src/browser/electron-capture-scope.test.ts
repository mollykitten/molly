import { expect, test } from "bun:test"
import path from "node:path"
import { runElectronFixture } from "./electron-run"

type Pixel = readonly [number, number, number]

// A picture of the window taken through the debugger (what Playwright or any CDP client gets with `Page.captureScreenshot`)
// holds the shell page only (so does the window's own `capturePage`). The browser pane's page is a WebContentsView of its own, a second debugging target, and is not
// in the shell's picture: the box it covers comes out empty. That is how "the browser panel was blank in a CDP screenshot"
// went: the panel was not blank, the picture was of the wrong target. To look at the page of the pane, take the picture of
// its own target (`/json/list` shows it as a page with the pane's address), or look at the window on the screen.
//
// This runs the same arrangement the desktop builds (embeds.ts) in the pinned Electron. The pane's own picture must show
// the page, and the shell's must not; if an Electron upgrade starts to composite views into the shell's picture, this
// fails, and the note in docs/molly/browser-pane-capture.md is out of date.
test(
  "a debugger picture of the window leaves out the browser pane's page, which is a second target with a picture of its own",
  async () => {
    const result: { targets: { type: string; shell: boolean; panel: boolean }[]; shellDebugger: Pixel; shellApi: Pixel; panelDebugger: Pixel } = JSON.parse(
      await runElectronFixture({ fixture: path.join(import.meta.dir, "electron-capture-scope.fixture.ts") }),
    )

    // The orange of the pane's page, in either channel order.
    const orange = (pixel: Pixel) => [pixel, [pixel[2], pixel[1], pixel[0]]].some(([r = 0, g = 0, b = 0]) => r > 200 && g > 50 && g < 140 && b < 80)

    // Two page targets: the shell and the pane's page.
    expect(result.targets.filter((target) => target.type === "page").length).toBe(2)
    expect(result.targets.some((target) => target.shell)).toBe(true)
    expect(result.targets.some((target) => target.panel)).toBe(true)

    // The pane's page is drawn, and its own target pictures it.
    expect(orange(result.panelDebugger)).toBe(true)

    // The shell's pictures, through the debugger and through the window's own capture, have the empty box where the view sits.
    expect(orange(result.shellDebugger)).toBe(false)
    expect(orange(result.shellApi)).toBe(false)
  },
  // Starting Electron takes seconds on a loaded runner.
  60_000,
)

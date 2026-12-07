# The browser pane in a CDP screenshot

**Finding: the pane is not blank. A CDP screenshot of the app window cannot contain it.** A picture taken with `Page.captureScreenshot` (Playwright's `page.screenshot()`, any CDP client) on the window's renderer shows an empty box where the pane's page is. The page is there, on screen. It is a second debugging target, and the picture has to be taken from that target.

## Why

The pane's page is not part of the renderer's DOM. The desktop puts it in a `WebContentsView` laid over the box the renderer draws for it (`packages/desktop/src/main/plugin/embeds.ts`), with its own web contents, its own process and its own compositor surface. The renderer only reports where its box is (`BridgeLayout`), and the main process moves the view there. A renderer picture holds what the renderer draws: the tab strip, the address field, the empty box.

## What was seen (2026-12-07, Molly Beta from `molly-base` in an isolated home, started with `script/molly-smoke-launch.sh`)

A session with a browser tab on a local page (a solid orange page):

| Picture | What it shows |
| --- | --- |
| `Page.captureScreenshot` on the window's renderer (`oc://renderer/index.html`) | the tab strip and the address field with the address; the area below them is empty |
| `GET /json/list` while the tab is open | two page targets: `oc://renderer/index.html` and the page's own address |
| `Page.captureScreenshot` on the page's own target | the whole orange page |
| layout | the box in the renderer is 762 px wide and the page target's viewport is 762 x 657, `visibilityState: visible`, focused: the view lies exactly on the box |

This was not compared with a capture of the window by the system (macOS screen capture needs a permission this run did not have); the sizes, the visibility and the focus are the evidence that the page is on screen.

## How to look at the pane in a test or a check

- Take the picture from the page's target, not from the window's: with Playwright over CDP, `browser.contexts().flatMap((c) => c.pages())` lists both, and the pane's page is the one with the page's address. `page.screenshot()` on it gives the page.
- To see the whole window as a person sees it, capture it with the system (`screencapture -l <window id>` or a computer-use window capture). That needs the screen recording permission.
- Do not read an empty box in a renderer picture as a bug. It is a bug when the page target's picture is empty, when the page target is missing from `/json/list` while a tab is open, or when its viewport is zero.

## What pins it

`packages/gui-plugins/src/browser/electron-capture-scope.test.ts` runs the same arrangement in the pinned Electron: a shell page with an empty box and a `WebContentsView` with an orange page over it. The shell's debugger picture and the window's `capturePage()` have the box empty, the page target's picture is orange, and `/json/list` has both targets. If an Electron upgrade starts to composite views into the shell's picture, the test fails, and this note is out of date.

`webContents.capturePage()` of the view itself needs a window with a visible surface. A fully transparent window shown without focus gives the debugger pictures; the view's own capture failed there with "Current display surface not available for capture". The desktop's own use of it (`embeds.ts`, stills under overlays) happens in a real window.

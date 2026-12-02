/// <reference path="./markdown.d.ts" />
export * as Assets from "./assets.js"

import type { Assets as HostAssets, ViewerAssets } from "../canvas/plugin/instance.js"
import template from "../canvas/viewer/template.html" with { type: "text" }
import css from "../canvas/viewer/viewer.css" with { type: "text" }
import frame from "../canvas/viewer/frame.js" with { type: "text" }
import support from "../canvas/src/support.js" with { type: "text" }
import core from "../canvas/viewer/core.js" with { type: "text" }
import frames from "../canvas/viewer/frames.js" with { type: "text" }
import notes from "../canvas/viewer/notes.js" with { type: "text" }
import store from "../canvas/viewer/store.js" with { type: "text" }
import inspector from "../canvas/viewer/inspector.js" with { type: "text" }
import comments from "../canvas/viewer/comments.js" with { type: "text" }
import sidebar from "../canvas/viewer/sidebar.js" with { type: "text" }
import viewer from "../canvas/viewer/viewer.js" with { type: "text" }
import demoMain from "../canvas/fixtures/spring-menu/Main.dc.html" with { type: "text" }
import demoNight from "../canvas/fixtures/spring-menu/Option-B.dc.html" with { type: "text" }
import demoIndex from "../canvas/fixtures/spring-menu/canvas.json" with { type: "text" }
import demoTokens from "../canvas/fixtures/spring-menu/tokens.json" with { type: "text" }

/**
 * `@types/bun` types an `*.html` import as an `HTMLBundle` and TypeScript types a `.json` import as its parsed value; with
 * `type: "text"` every one of these is the file's text.
 */
// SAFETY: the import attribute `type: "text"` makes the runtime value the file's text, whatever the ambient type says.
const text = (value: unknown) => value as string

/**
 * The viewer's files and the demo board as texts, embedded like `SKILL.md`: a compiled binary has neither folder.
 * Embedding is checked against the files on disk by `assets.test.ts`, so an edit to the viewer cannot drift from them.
 */
export const viewerAssets: ViewerAssets = {
  template: text(template),
  css: text(css),
  support: text(support),
  frame: text(frame),
  modules: {
    "core.js": text(core),
    "frames.js": text(frames),
    "notes.js": text(notes),
    "store.js": text(store),
    "inspector.js": text(inspector),
    "comments.js": text(comments),
    "sidebar.js": text(sidebar),
    "viewer.js": text(viewer),
  },
}

/** The demo board's one binary file (a 64 px grain texture, 70 bytes), embedded as base64. `assets.test.ts` compares it with the file. */
const GRAIN = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

/** The demo board's files. */
export const demo = (): NonNullable<HostAssets["demo"]> => ({
  "Main.dc.html": text(demoMain),
  "Option-B.dc.html": text(demoNight),
  "canvas.json": text(demoIndex),
  "tokens.json": text(demoTokens),
  "grain.png": { base64: GRAIN },
})

export const all = (): HostAssets => ({ viewer: viewerAssets, demo: demo() })

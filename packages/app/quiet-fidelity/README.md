# Quiet fidelity

Measures the app against the Quiet mockups ("Molly: UI directions" canvas, screens 03, 06, 07, 09) instead of by eye.

- `mockups/`: the artboards' sources and the live-background engine, as published on the canvas.
- `.cache/support.js` (not committed): the canvas runtime the artboards load as `./support.js`. Read it from the canvas
  artifact (`artifact-type/dc-runtime.js` of the Design type) and save it there.
- `boxes.mjs`: the key boxes per screen. `mock` is the selector in the artboard; the app tags the same element with
  `data-quiet="<key>"`.
- `capture-mockups.mjs`: renders every artboard in Chrome (reduced motion, seeded `Math.random`, both themes) and writes
  `reference/<screen>.<theme>.json`. The window is 1440 wide; 06, 07 and 09 are taller than 900 and scroll as
  documents, so their window is as tall as the document (1080, 1105, 997). The app is measured in the same window.
- `images.mjs`: side-by-side and diff-overlay images.

Run with Node and Playwright's `chromium` using the installed Google Chrome (`channel: "chrome"`); no browser download.

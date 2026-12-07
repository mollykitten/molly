# Design export

Molly Design saves a canvas as PNG, PDF, a standalone HTML file or a ZIP of all three. The person exports from **Share** in
the Design panel; the agent looks at its own work with the `design_export` tool. Both render in the desktop app, so the
web app has no export: Share stays off there and says why.

Code: the render documents in `packages/plugin-design/canvas/src/export.js` (with the static viewer of
`canvas/scripts/build-viewer.mjs`), the tool, the job queue and the RPC in `packages/plugin-design/src/` (`export.ts`,
`index.ts`, `rpc.ts`), the renderer and the save in `packages/gui-plugins/src/design/` (`render.ts`, `files.ts`, `zip.ts`,
`main.ts`, the Ipc in `contract.ts`), the popover in `design/quiet/view.tsx` and its model in `design/map.ts`.

## Formats

| Format | What is saved |
| --- | --- |
| PNG | The artboard on the stage, or a folder with a PNG of each artboard. Scale 1× or 2×, and a transparent background where the artboard paints none. |
| PDF | One file with a page per artboard. A screen artboard is one page of its own size. A printed artboard (`"paper": "a4"` or `"letter"` in `canvas.json`) is a page of that paper; with `"print": "flow"` its text runs over as many pages as it needs. |
| HTML | The canvas viewer in one file, every artboard and every local asset inside it as `data:` URIs. It opens from disk with no Molly and no server. |
| ZIP | A folder named after the canvas with a PNG of each artboard (at the chosen scale), the PDF and the HTML file. |

The save dialog proposes the artboard's name for one PNG or PDF and the canvas title for the rest, in the folder of the
last export (Downloads the first time). Names drop path characters and trailing dots, and a Windows device name (`CON`,
`NUL`, `COM1`...) gets a `_`. When you type a name without the extension, Molly adds it and creates that file but never
replaces one already there: the dialog asked about the name you typed. For a folder of PNGs the dialog proposes a name
not yet taken (`Spring Menu 2`), and a folder you pick that already exists keeps its files: the new ones come in as
`Main 2.png`, `Main 3.png` and so on. Molly checks the name before it renders,
so a name it cannot use (a file where the folder should go, a file it may not replace) stops the export at once with
"Something named … is already there". "This one" is the selected artboard, or the first
while none is selected, as the panel's header shows. An artboard may show runtime errors while it renders; Molly still writes the
file, and the toast names the first error.

### What needs the network

The HTML file and the renders load **Google Fonts** (`fonts.googleapis.com`, `fonts.gstatic.com`) when an artboard links
them, the only hosts the canvas allows. Offline, the HTML file opens and the system fonts stand in for those. Everything
else an artboard uses (images, `tokens.json`, its scripts) is inside the file. The canvas checks flag a `<link>` or
`<script>` to any other host, and the render's content security policy blocks it.

## How a render works

The server builds one document per artboard (`renderDocument`): the artboard, the canvas runtime (`support.js`) inline,
its local assets as `data:` URIs, a strict CSP (`default-src 'none'`, scripts inline only, styles and fonts from the two
Google Fonts hosts, images from `data:` and `blob:`, no `connect-src`, no frames, no forms) and a small script that mounts
the artboard and reports when it is ready.

The desktop's main process loads that document into a hidden window:

- `sandbox`, `contextIsolation`, no Node integration, no preload, `webSecurity` on, dialogs off.
- A private in-memory session (`molly-design-render`). The document is served from memory at
  `https://molly-design.invalid/<id>` by the session's own protocol handler; the two font hosts are fetched for it; any
  other request, and anything that is not `https`, `data:`, `blob:` or `about:blank`, is cancelled. The window never sees
  the Molly server, its port or its credentials.
- Permissions, downloads, new windows and navigation are refused.
- Before the capture the page waits for `document.fonts.ready` and its images to decode (8 s at most), then two frames
  and the fonts once more (a first layout can ask for a face nobody requested yet); finite animations jump to their end, infinite ones pause, the caret hides, and `prefers-reduced-motion` is on.
- PNG: `Page.captureScreenshot` at the artboard's size with the scale as device pixels (lowered for an artboard that
  would pass 16 384 device pixels on a side). PDF: `printToPDF` with the page size above, no margins, backgrounds on; the
  pages of several artboards are merged with `pdf-lib`.

Main renders one artboard at a time and destroys each window when its render ends. One render has 50 s in all: a page
that never settles (a loop in its script, a font host that never answers) has its renderer ended and its window
destroyed, the export fails, and the next one runs. Animations driven by `requestAnimationFrame` or timers keep running
and are captured wherever they are.

## The agent: `design_export`

```
design_export({ board?: "Main" | "Main.dc.html" | "<title>", format?: "png" | "pdf", scale?: 0.25..4, transparent?: boolean, path?: string })
```

- `board` names an artboard by file, file without `.dc.html`, or title; nothing named is the first in canvas order.
- The file goes to `.molly/design/.state/exports/<Artboard>.<png|pdf>` (git-ignored with the rest of `.state/`), or to
  `path`, taken against the project; the extension follows the format.
- Before anything renders the tool asks the permission system: `read` on the canvas, then `edit` on the output file, and
  `external_directory` first when the file is outside the project. The Design agent may edit under `.molly/design/`, so its
  default path needs no prompt.
- A PNG of at most 5 MB and 8000 px on a side comes back to the model as a picture with the answer; the tool saves a
  larger one and describes it in words.

The server cannot draw, so the tool goes through a desktop window: the plugin emits the `render` event with a request id,
the first window that calls `job` for it takes the job (any other gets null), renders it in main and answers with
`rendered`. A file over 32 MB of base64 (about 24 MB) is answered with an error that asks for a smaller scale. If no
window takes the job within 10 s the tool answers that it needs the Molly desktop app; a taken job that
does not finish in 90 s is an error too. Only a window that shows a session of the same server listens for these events.
A cancelled tool call ends its job.

## Tests

```bash
cd packages/plugin-design && bun run test   # documents, CSP, the queue, options, the tool against a fake window
cd packages/gui-plugins && bun test src/design   # file names, the ZIP, the popover model, and a real render in Electron
```

`render.test.ts` renders the spring-menu fixture to PNG and PDF in Electron and checks the sizes, the transparent corner
and the PDF page sizes. `DESIGN_RENDER_KEEP=<dir>` keeps the files it wrote.

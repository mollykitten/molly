# Quiet fidelity

Measures the app against the Quiet mockups ("Molly: UI directions" canvas, screens 03, 06 to 11 and 14 to 16, numbered as in `docs/molly/ux-map.md`: 11 is Design mode, 14 Automations and inbox) instead
of by eye.

## What is here

- `mockups/`: the artboards' sources and the live-background engine, as published on the canvas.
- `.cache/support.js` (not committed): the canvas runtime the artboards load as `./support.js`. Save the Design
  artifact type's `artifact-type/dc-runtime.js` there.
- `boxes.mjs`: the key boxes per screen. `mock` is the selector in the artboard; the app tags the same element with
  `data-quiet="<key>"`.
- `capture-mockups.mjs`: renders every artboard in Chrome (reduced motion, seeded `Math.random`, both themes) and writes
  `reference/<screen>.<theme>.json`. The window is 1440 wide; 06, 07, 09, 10 and 16 are taller than 900 and scroll as
  documents, so their window is as tall as the document (1083, 1105, 997, 1040; 2093 for 16, whose content outgrows its
  `min-height`; 15 and 14 are 960). The app is measured in the same window.
- `compare.mjs`: the app side. Opens the Lab states of `src/quiet/shell.lab.tsx` and
  `src/quiet/memory.lab.tsx` and `gui-plugins/src/ambient/appearance.lab.tsx` (the real components on the mockups' sample content), measures every
  key box and fails when one is more than 4px off the artboard in x, y, width or height. Writes the delta table
  (`out/deltas.md`), side-by-side images and diff overlays (`out/compare/`).
  Settings 09, 15 and 16 are drawn before the kit's grid (#51), so they are measured by their column and blocks (`grid` in
  `boxes.mjs`): a box from its block's edge, its y as the gap to the thing above it. On these and on 03, 06, 07, 08, 10 and
  11, whose artboards are not edited either, what the kit or a later PR changed is listed per key in `kit` (reason and the value
  the kit's tokens give, a `{ min, max }` range or a `{ like }` probe of the kit; nothing is left uncompared) and `kitText`; a
  listed key that matches its artboard fails, and what the page is made of (`structure.mjs`:
  headings, tables cell by cell, groups, actions, switches, fields, the text word by word, per root named in `structure`) must
  equal the artboard's after the `kitText` changes. Both lists go when the artboards are redrawn.
  Cleanup after that redraw: the kit took some of the artboards' own measures as tokens off its spacing scale, so that 07, 10 and
  11 hold without editing them. They live in `quiet-kit/src/tokens.css` (and `design.css` for the workbench's widths) and are
  candidates to fold back into the scale (`--qk-s-*`) once the redrawn artboards use it: `--qk-aside-*`, `--qk-workbench-*`,
  `--qk-comment-gap`, `--qk-record-*` and `--qk-foot-*`.
- `overlay-keys.mjs`, `select-keys.mjs`: the keyboard of Select, Menu, popovers, Confirm and the BasePicker, driven in the Lab.
- `behavior.mjs`: behavior of the components in a real browser (summaries toggle, approval answers, inspector, the
  Safety page's controls on a stateful fake, the Memory screen on a learner that lives in the page:
  `quiet-memory--live`; the kit's filters, `FootLine`, and the sidebar's sections kept apart from the page's `Section`).
- `layout-grid.mjs`: the grid of the transcript, the sidebar and the popovers on the Lab stories, both themes (one left edge, one
  flow gap between a reply's blocks, one row height, one inner edge in a popover). Settings has its own, `real-settings-grid.mjs`.
- `text-actions.mjs`: every text action (`LinkButton`) on the Lab stories that draw them, both themes, carries a mark besides
  its color: a muted one and one inside a sentence are underlined at rest, a standalone one differs in color and underlines on
  hover (WCAG 1.4.1).
- `real.mjs`: the real route tree in the running desktop app (Electron over CDP): the Quiet shell replaces upstream's
  chrome, the sizes that do not depend on content match, a stale stored theme starts on Quiet, and Settings under Quiet
  (navigation, Safety and Bench on the server's data, Escape). `SEEDED=1` when the app runs on a seeded `MOLLY_HOME`.
- `real-design.mjs`: Design mode in the real app (a **beta-channel** build: a packaged `latest` build opens no debugging port),
  with the scripted model of `packages/plugin-design/script/demo-model.ts`: choosing the Design agent opens the panel, a
  comment on the canvas becomes a chip, sending it gets the agent's reply in the thread; screenshots in both schemes and the
  sizes that do not depend on content against screen 11.
- `real-review.mjs`: the Changes tab and the terminal in the running desktop app, on the real server and without a model: a git
  project and a session of it, an edit on disk, the working tree's diff in the tab, reverting one change and then the file
  (checked on disk), and a command typed in a real terminal that writes a file into the session's folder. `SHOTS=<dir>`
  also writes screenshots. The mock-server specs `e2e/regression/quiet-changes.spec.ts` and `quiet-terminal.spec.ts` cover
  the same screens with the agent's own diffs (`session.diff`) and `quiet-review-shots.spec.ts` takes the screenshots in both themes.
- `real-onboarding.mjs`: the first-run setup and the import from Claude Code on the real app and server, with a made-up home (`HOME=<iso>/home`, the script writes a Claude Code setup there, never the real `~/.claude`): six steps, two agents, a skill and a server imported, the secret in `servers.json` and nowhere on screen, Settings listing them, "Run setup again". Start the app as the header of the script says (with `OPENCODE_BRAND=molly`, as the packaged app has it). A fresh `MOLLY_HOME` opens the setup over the app, so the other `real-*.mjs` checks either skip it (`real.mjs` does) or run on a home with `onboarding.json` = `{"version":1,"done":true}`.
- `real-subsessions.mjs`: sub-sessions in the real app, end to end, with the scripted model of `packages/plugin-team/script/subsessions-demo-model.ts` (an isolated home, the same app start as for `real.mjs`): the user asks for a worker, the sidebar nests it under the brain, it answers, the brain gets the report as a note and goes on, and the note opens the sub-session; screenshots in both schemes.
- `real-permission-modes.mjs`: the permission modes in the real app, on the home that `script/molly-modes-smoke.ts` leaves behind (a session with the lines Auto wrote): the picker, Shift+Tab, the header badge, Bypass in the warning tone, the mode file the server wrote, Settings → Safety (Default mode) and Models (Auto reviewer), screenshots in both schemes (`OUT=<dir>`). Start the app on that home with `service-local.json` (`{"port": N}`) in its config directory and a debugging port no other session's app holds.
- `shots.mjs`: full-page pictures of one Lab state in both themes (`node quiet-fidelity/shots.mjs quiet-settings-models--models`). No artboard exists for Settings, Models, so it is checked by `behavior.mjs` and by eye, not measured; its blocks carry `data-quiet` keys for when a mockup exists.
- `images.mjs`, `dump.mjs`, `prepare.mjs`: image helpers, an element-tree dump for tuning CSS, deterministic pages.

## Running

Chrome is used through `channel: "chrome"`; no browser download.

```bash
export PATH=~/.local/share/bun-1.4.4/node_modules/.bin:$PATH
bun run --cwd packages/lab dev --port 6417 --strictPort &       # the Lab
cd packages/app
node quiet-fidelity/capture-mockups.mjs                          # reference boxes, when the mockups change
LAB_URL=http://127.0.0.1:6417 bun run test:quiet                 # compare, behavior, notices, overlay-keys, select-keys
```

The real-app check needs the desktop app with isolated directories and a debugging port:

```bash
ISO=$(mktemp -d); mkdir -p $ISO/{config,data,state,cache,userdata}
XDG_CONFIG_HOME=$ISO/config XDG_DATA_HOME=$ISO/data XDG_STATE_HOME=$ISO/state XDG_CACHE_HOME=$ISO/cache \
OPENCODE_CONFIG_DIR=$ISO/config/opencode OPENCODE_DISABLE_AUTOUPDATE=1 OPENCODE_DESKTOP_USER_DATA=$ISO/userdata \
OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT=19333 OPENCODE_DESKTOP_ISOLATED_SERVER=0 bun run dev:desktop &
CDP=http://127.0.0.1:19333 node quiet-fidelity/real.mjs
```

That is the dev app: it runs under the real `HOME`, so it uses the real keychain entry and needs no mock keychain. To drive a
**packaged** build instead (a debug-channel one, since the `latest` channel has no debugging port), never start it by hand
under a fake home: macOS then shows "Keychain Not Found ... 'Molly Key'" on the real screen. Use the launcher, which
isolates the home, passes `--use-mock-keychain` and stops the app and its service on exit:

```bash
OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT=19333 script/molly-smoke-launch.sh ~/dev/molly-smoke --app /path/to/Molly.app &
CDP=http://127.0.0.1:19333 node quiet-fidelity/real.mjs
```

Stop the app and the Lab afterwards; the dev app's background service outlives its window (the launcher stops its own).

// Key boxes per screen. `mock` is the selector in the artboard; the app tags the same element with
// `data-quiet="<key>"`. Add a key here and in the app together, and the suite measures it.
//
// The one sidebar: every screen of the app has it (decided after the artboards were drawn), while 03 draws Projects and
// Recent, 07, 10, 11 and 14 a rail of icons, and 09, 15 and 16 no app sidebar at all. On those screens the navigation's
// boxes are not measured (the sidebar has its own checks: `e2e/regression/quiet-one-sidebar.spec.ts` and the kit's Lab), and
// `page` says how the rest is measured from the page area instead of the window (compare.mjs, `fromMain`): `window` for a box
// anchored to the window (the top bar, an aside on the right, a button on the right of the page), `center` for a box centred
// in `main`, `fill` for one that spans it, `after` and `rest` for a box in a panel beside `main` (design mode), `{ col, of }`
// for a column of a grid that spans it; any other box is measured from `main`'s left edge.
//
// Left out, as it cannot be compared after that: 06's active session row (the one sidebar lists Inbox, Automations and
// Memory above the sessions, which the artboard does not draw, so the row sits three rows lower). The board (08) folds the
// sidebar to its strip at the artboard's width (its five columns need 1560px beside the open sidebar), so it is measured
// from `main` too.
const bar = { topbar: "window", headerTitle: "window", headerStatus: "window", inspectorToggle: "window" }
const modes = (mode, keys) => Object.fromEntries(keys.map((key) => [key, mode]))
const centred = (keys) => modes("center", keys)
const spans = (keys) => modes("fill", keys)
const anchored = (keys) => modes("window", keys)
// What `kit` entries are measured against (compare.mjs, `judge`): the kit's own sizes for a few composite things.
// A kit Segmented with these labels, drawn by the kit (`{ like }`).
const segmented = (labels) => `<div class="qk-segmented">${labels.map((l) => `<button type="button">${l}</button>`).join("")}</div>`
// The live turn's summary: the trigger of a kit Collapse of the bare variant, with these words.
const summary = (words) =>
  `<div class="qk-collapse" data-variant="bare"><button type="button" data-probe class="qk-collapse-trigger"><span class="qk-collapse-chevron"><svg width="12" height="12"></svg></span><span class="qk-collapse-label">${words}</span></button></div>`
// A kit Section's head: a line of body text and --qk-s-1 under it.
const sectionHead = "var(--qk-text-body) * var(--qk-leading-body) + var(--qk-s-1)"
// A kit Table: its head (a caption line and --qk-s-2) and its rows. A roomy row has 9 above and below (kit.css, no token).
const tableHead = "var(--qk-text-caption) * var(--qk-leading-body) + var(--qk-s-2)"
const textRow = "var(--qk-text-small) * var(--qk-leading-body) + 2 * var(--qk-s-2)"
const roomyRow = "var(--qk-text-small) * var(--qk-leading-body) + 2 * 9px"
const controlRow = "var(--qk-control-sm) + 2 * 9px"
const tableH = (rows, row) => `calc(${tableHead} + ${rows} * (${row}))`
// Rows of small text with a mono run in them sit up to 2px taller (the run's baseline raises the line box, measured 1.6).
const tableRange = (rows) => ({ min: tableH(rows, textRow), max: `calc(${tableH(rows, textRow)} + ${rows} * 2px)` })

export const screens = {
  home: {
    file: "Quiet.dc.html",
    title: "03 home",
    structure: { main: ["main", "main"] },
    // Remove `kit` and `kitText` after the artboard 03 is redrawn (compare.mjs fails an entry the artboard already matches, so the
    // list cannot outlive the redraw). One key per line: what the kit or a later PR changed, and the value the kit's tokens give
    // for the quantity compare.mjs measures (`artboard`: the artboard's own value, `artboard-value` without its unit, another
    // box as `x(key)`, `bottom(key)`, ...), a `{ min, max }` range or a `{ like }` probe of the kit (see compare.mjs, `judge`).
    kit: {
      topbar: { h: "var(--qk-topbar)", reason: "#116: one top bar height on every screen, so the sidebar under it starts at one y on Home and in a session (the artboard 03 draws a compact bar of 40, 06 one of 48)" },
      main: { y: "var(--qk-topbar)", h: "calc(artboard - (var(--qk-topbar) - var(--qk-topbar-compact)))", reason: "#116: under the taller top bar (see topbar)" },
      mascot: { w: "calc(38 * 6.6px)", h: "calc(23 * 13px)", reason: "#51: the kit's Mascot, one block of 38 x 23 cells of 6.6 x 13 (mascot.css, the cat's own metrics; the artboard trims each row's trailing space and the blank last row); #116: its y is the artboard's again under the taller top bar (main is 8 shorter, the page is centred in it)" },
      heading: { y: "calc(artboard + 13px / 2)", reason: "#51: under the Mascot, which is 13 taller (see mascot)" },
      composer: { y: "calc(artboard + 13px / 2)", reason: "#51: under the Mascot, which is 13 taller (see mascot)" },
      textarea: { y: "calc(artboard + 13px / 2)", reason: "#51: under the Mascot, which is 13 taller (see mascot)" },
      send: { y: "calc(artboard + 13px / 2)", reason: "#51: under the Mascot, which is 13 taller (see mascot)" },
      quickActions: { y: "calc(artboard + 13px / 2)", w: "calc(artboard + 2 * (var(--qk-s-3) - 10px))", reason: "#51: under the Mascot (see mascot); the three actions --qk-s-3 apart (the artboard 10)" },
      statusLine: { y: "calc(artboard + 13px / 2)", w: "calc(artboard-value / 11.5 * var(--qk-text-mono))", reason: "#51: under the Mascot (see mascot); the kit's mono size, --qk-text-mono (the artboard 11.5)" },
    },
    kitText: [
      { field: "main.actions", mock: ["Attach a file", "acme-kit ▾", "build ▾", "opus 5.5 ▾", "Send", "↻ Continue: Android tunnel", "Review MR !212", "Triage Acme app tickets"], app: ["Add images and files", "opencode main ▾", "Build", "DeepSeek V4 Pro", "Send", "↻ Continue: Android tunnel", "Review MR !212", "Triage Acme app tickets"], reason: "#88: one place chip, the project and its worktree (the artboard's project chip); the real composer (#10): its attach button is \"Add images and files\", its agent picker shows the agent's name, the model is the Lab runtime's" },
      { mock: "acme-kit ▾ build ▾ opus 5.5 ▾", app: "opencode main ▾ build DeepSeek V4 Pro", reason: "#88 and #10: the place chip and the real composer (see main.actions)" },
    ],
    page: { ...bar, ...centred(["mascot", "heading", "composer", "textarea", "send", "quickActions", "statusLine"]) },
    boxes: {
      topbar: ".qt > header",
      main: "main",
      mascot: "main > pre",
      heading: "main > h1",
      composer: "main > div:nth-child(3)",
      textarea: "main textarea",
      send: 'main button[aria-label="Send"]',
      quickActions: "main > div:nth-child(4)",
      statusLine: "main > div:nth-child(5)",
    },
  },
  session: {
    file: "QuietSession.dc.html",
    title: "06 session",
    structure: { main: ["main", "main"] },
    // Remove `kit` and `kitText` after the artboard 06 is redrawn (compare.mjs fails an entry the artboard already matches, so the
    // list cannot outlive the redraw). One key per line: what the kit or a later PR changed, and the value the kit's tokens give
    // for the quantity compare.mjs measures (`artboard`: the artboard's own value, `artboard-value` without its unit, another
    // box as `x(key)`, `bottom(key)`, ...), a `{ min, max }` range or a `{ like }` probe of the kit (see compare.mjs, `judge`).
    kit: {
      headerTitle: { w: "calc(x(headerStatus) - var(--qk-s-3) - x(headerTitle))", reason: "Kanban in the sidebar: Kanban is a place of the sidebar, so the session's top bar has no Chat/Kanban switch (the artboard's 126.6 and the bar's --qk-s-3 after it); the title takes its room up to the status, --qk-s-3 apart" },
      headerStatus: { x: "calc(x(inspectorToggle) - var(--qk-s-3) - w(headerStatus))", reason: "Kanban in the sidebar: Kanban is a place of the sidebar, so the status ends --qk-s-3 before the inspector's button, where Chat/Kanban stood (see headerTitle)" },
      column: { h: "calc(artboard + var(--qk-s-6))", reason: "#92 and #114: the last reply keeps --qk-s-6 below it, the room its pinned row (the copy button, the turn's numbers) hangs in --qk-s-2 under its text (transcript.css, .qk-reply[data-pinned])" },
      toolSummary: { w: { like: summary("Done in 9 s · read 1 file · 2 searches · 1 edit") }, h: "var(--qk-step-row)", reason: "#84: the live turn's summary, the kit's Collapse trigger on a --qk-step-row line that says how long the turn took and what it did (the artboard: a 32 button, \"4 actions · 9 s\")" },
    },
    kitText: [
      { field: "main.actions", mock: ["4 actions · 9 s", "Allow once", "Always for flutter test", "Deny", "build ▾", "opus 5.5 ▾", "Send"], app: ["Copy message", "Done in 9 s · read 1 file · 2 searches · 1 edit", "Allow once", "Always for flutter test", "Deny", "Copy message", "Add images and files", "Build", "DeepSeek V4 Pro", "Send"], reason: "#92: the bubble and the reply each have a Copy message button; #84: the live turn's summary says how long it took and what it did; the real composer (#10): its attach button is \"Add images and files\", its agent picker shows the agent's name, the model is the Lab runtime's" },
      { mock: "4 actions · 9 s acme ticket #4821 · 38 log lines read lib/vpn/tunnel_controller.dart find onConnectivityChanged · 3 places edit tunnel_controller.dart +6 −2", app: "Done in 9 s · read 1 file · 2 searches · 1 edit Calling acme-app ticket #4821 38 lines Reading lib/vpn/tunnel_controller.dart Searching “onConnectivityChanged” in lib 3 Editing lib/vpn/tunnel_controller.dart +6 −2", reason: "#84: the summary, and each step as a verb and its target (quiet.live.verb.*) with its count. The artboard's first step names its tool \"acme\", the server, not the project acme-app: the artboard gives a tool name a 44 wide column, which \"acme-app\" overflows and breaks at its hyphen" },
      { mock: "build ▾ opus 5.5 ▾", app: "build DeepSeek V4 Pro", reason: "#10: the real composer (see main.actions)" },
    ],
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      headerStatus: "header > div:nth-child(3)",
      inspectorToggle: "header button[aria-label]",
      sidebar: "nav",
      newSession: "nav > button",
      main: "main",
      column: "main > div:nth-child(1)",
      userBubble: "main > div:nth-child(1) > div:nth-child(1)",
      assistant: "main > div:nth-child(1) > div:nth-child(2)",
      toolGroup: "main > div:nth-child(1) > div:nth-child(2) > div:nth-child(2)",
      toolSummary: "main button[aria-expanded]",
      diffCard: "main > div:nth-child(1) > div:nth-child(2) > div:nth-child(3)",
      approval: "main article",
      approvalActions: "main article > div:last-child",
      composerWrap: "main > div:nth-child(2)",
      composer: "main > div:nth-child(2) > div",
      send: 'main button[aria-label="Send"]',
    },
  },
  inspector: {
    file: "QuietInspector.dc.html",
    title: "07 focus + inspector",
    structure: { main: ["main", "main"], inspector: ["aside", "inspector"] },
    // Remove `kit` and `kitText` after the artboard 07 is redrawn (compare.mjs fails an entry the artboard already matches, so the
    // list cannot outlive the redraw). One key per line: what the kit or a later PR changed, and the value the kit's tokens give
    // for the quantity compare.mjs measures (`artboard`: the artboard's own value, `artboard-value` without its unit, another
    // box as `x(key)`, `bottom(key)`, ...), a `{ min, max }` range or a `{ like }` probe of the kit (see compare.mjs, `judge`).
    kit: {
      headerTitle: { w: "calc(x(headerStatus) - var(--qk-s-3) - x(headerTitle))", reason: "Kanban in the sidebar: Kanban is a place of the sidebar, so the session's top bar has no Chat/Kanban switch (the artboard's 126.6 and the bar's --qk-s-3 after it); the title takes its room up to the status, --qk-s-3 apart" },
      headerStatus: { x: "calc(x(inspectorToggle) - var(--qk-s-3) - w(headerStatus))", reason: "Kanban in the sidebar: Kanban is a place of the sidebar, so the status ends --qk-s-3 before the inspector's button, where Chat/Kanban stood (see headerTitle)" },
      column: { h: "calc(artboard - 32px + var(--qk-step-row) + var(--qk-s-6))", reason: "#84: the live turn's summary row is --qk-step-row tall (the artboard's 32, see toolSummary); #92 and #114: the last reply keeps --qk-s-6 below it for its row (the copy button, the turn's numbers), which hangs --qk-s-2 under its text" },
      toolSummary: { x: "calc(x(column) + w(toolSummary) / 2 - x(main) - w(main) / 2)", w: { like: summary("Read 1 file · 2 searches · 1 edit") }, h: "var(--qk-step-row)", reason: "#84: the live turn's summary, the kit's Collapse trigger on a --qk-step-row line that counts what the turn did (the artboard: a 32 button with the turn's title); it starts at the column's left edge (x is its centre) and is as wide as the kit draws its words" },
    },
    kitText: [
      { field: "main.actions", mock: ["Found the cause and fixed the controller · 4 actions", "build ▾", "opus 5.5 ▾", "Send"], app: ["Copy message", "Read 1 file · 2 searches · 1 edit", "Copy message", "Add images and files", "Build", "DeepSeek V4 Pro", "Send"], reason: "#92: the bubble and the reply each have a Copy message button; #84: the live turn's summary counts what it did; the real composer (#10): its attach button is \"Add images and files\", its agent picker shows the agent's name, the model is the Lab runtime's" },
      { mock: "Found the cause and fixed the controller · 4 actions", app: "Read 1 file · 2 searches · 1 edit", reason: "#84: the live turn's summary counts what it did" },
      { mock: "Waiting for your reply Reply", app: "Waiting for your reply 41 s · ↓ 1.8k 1.8k tokens written Reply", reason: "#114: the finished turn's numbers sit under its reply, beside the copy button, instead of over the composer; a screen reader reads the tokens as words" },
      { mock: "build ▾ opus 5.5 ▾", app: "build DeepSeek V4 Pro", reason: "#10: the real composer (see main.actions)" },
    ],
    page: {
      ...bar,
      ...centred(["column", "userBubble", "toolSummary", "composerWrap", "composer", "send"]),
      ...anchored(["inspector", "waiting", "changes", "checks", "plan", "team", "learned", "meter"]),
    },
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      headerStatus: "header > div:nth-child(3)",
      inspectorToggle: "header button[aria-label]",
      main: "main",
      column: "main > div:nth-child(1)",
      userBubble: "main > div:nth-child(1) > div:nth-child(1)",
      toolSummary: "main button[aria-expanded]",
      composerWrap: "main > div:nth-child(2)",
      composer: "main > div:nth-child(2) > div",
      send: 'main button[aria-label="Send"]',
      inspector: "aside",
      waiting: "aside > section:nth-child(1)",
      changes: "aside > section:nth-child(2)",
      checks: "aside > section:nth-child(3)",
      plan: "aside > section:nth-child(4)",
      team: "aside > section:nth-child(5)",
      learned: "aside > section:nth-child(6)",
      meter: "aside > section:nth-child(7)",
    },
  },
  design: {
    file: "QuietDesign.dc.html",
    title: "11 design mode",
    structure: { main: ["main", "main"], panel: ['section[aria-label="Design panel"]', "designPanel"] },
    // Remove `kit` and `kitText` after the artboard 11 is redrawn (compare.mjs fails an entry the artboard already matches, so the
    // list cannot outlive the redraw). One key per line: what the kit or a later PR changed, and the value the kit's tokens give
    // for the quantity compare.mjs measures (`artboard`: the artboard's own value, `artboard-value` without its unit, another
    // box as `x(key)`, `bottom(key)`, ...), a `{ min, max }` range or a `{ like }` probe of the kit (see compare.mjs, `judge`).
    kit: {
      headerTitle: { w: "calc(x(headerStatus) - var(--qk-s-3) - x(headerTitle))", reason: "Kanban in the sidebar: Kanban is a place of the sidebar, so the session's top bar has no Chat/Kanban switch (the artboard's 126.6 and the bar's --qk-s-3 after it); the title takes its room up to the status, --qk-s-3 apart" },
      headerStatus: { x: "calc(x(inspectorToggle) - var(--qk-s-3) - w(headerStatus))", reason: "Kanban in the sidebar: Kanban is a place of the sidebar, so the status ends --qk-s-3 before the inspector's button, where Chat/Kanban stood (see headerTitle)" },
      column: { h: "calc(artboard + var(--qk-s-6))", reason: "#92 and #114: the last reply keeps --qk-s-6 below it, the room its pinned row (the copy button, the turn's numbers) hangs in --qk-s-2 under its text (transcript.css, .qk-reply[data-pinned])" },
      userBubble: { x: "calc(artboard + var(--qk-control-sm) + var(--qk-s-1))", w: "calc(artboard - var(--qk-control-sm) - var(--qk-s-1))", reason: "#92: the bubble's copy button (--qk-control-sm) sits beside it, --qk-s-1 apart, and the design column is too narrow for both, so the bubble starts that much later and is that much narrower" },
      designTweaks: { h: "calc(artboard + var(--qk-control-md) - 24px + 2 * (var(--qk-control-sm) - 2px))", reason: "#51: the kit's Swatch, a --qk-control-md target (the artboard's 24 swatch), and two kit Sliders, --qk-control-sm tall (the artboard's 2 track)" },
      designComments: { y: "calc(artboard + var(--qk-control-md) - 24px + 2 * (var(--qk-control-sm) - 2px))", reason: "#51: under the taller Tweaks (see designTweaks)" },
      designCommentsTitle: { y: "calc(artboard + var(--qk-control-md) - 24px + 2 * (var(--qk-control-sm) - 2px))", reason: "#51: under the taller Tweaks (see designTweaks)" },
      designComment1: { y: "calc(artboard + var(--qk-control-md) - 24px + 2 * (var(--qk-control-sm) - 2px))", reason: "#51: under the taller Tweaks (see designTweaks)" },
      designSend: { y: "calc(artboard + var(--qk-control-md) - 24px + 2 * (var(--qk-control-sm) - 2px))", w: "calc(artboard + 2 * (var(--qk-s-4) - 12px))", reason: "#51: under the taller Tweaks (see designTweaks); the kit's primary Button has --qk-s-4 at its sides (the artboard 12)" },
    },
    kitText: [
      { field: "main.actions", mock: ["×", "build ▾", "opus 5.5 ▾", "Send"], app: ["Copy message", "Copy message", "Remove attachment", "Add images and files", "Design", "DeepSeek V4 Pro", "Send"], reason: "#92: the bubble and the reply each have a Copy message button; #17: the design agent in the real composer, whose attachment has a named remove button; the real composer (#10): its attach button is \"Add images and files\", its agent picker shows the agent's name, the model is the Lab runtime's" },
      { mock: "when you are ready. Board:", app: "when you are ready. 23 s · ↓ 1.0k 1.0k tokens written Board:", reason: "#114: the finished turn's numbers sit under its reply, beside the copy button, instead of over the composer; a screen reader reads the tokens as words" },
      { mock: "Board: Hero, h1 × Reply", app: "Board: Hero, h1 Reply", reason: "#17: the attachment's remove button is an icon (named in main.actions)" },
      { mock: "build ▾ opus 5.5 ▾", app: "design DeepSeek V4 Pro", reason: "#17 and #10: the design agent in the real composer (see main.actions)" },
      { field: "panel.groups", mock: [], app: [{ name: "Accent", options: ["#9FE3C1", "#F2B8A0", "#B9C4FF", "#F4E3A1"] }], reason: "#51: the kit's Swatch is a group of named options (the artboard draws plain swatches)" },
      { field: "panel.fields", mock: [], app: ["input:range", "input:range"], reason: "#51: the kit's Slider is a range input (the artboard draws a track)" },
    ],
    page: {
      ...bar,
      // `main` is the conversation; the panel is beside it, to the window's right edge.
      ...modes("rest", ["designPanel", "designHeader", "designBody", "designStage"]),
      ...modes("after", ["designTitle", "designBoard"]),
      ...anchored(["designSide", "designTweaks", "designTweaksTitle", "designComments", "designCommentsTitle", "designComment1", "designSend"]),
    },
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      headerStatus: "header > div:nth-child(3)",
      inspectorToggle: "header button[aria-label]",
      main: "main",
      column: "main > div:nth-child(1)",
      userBubble: "main > div:nth-child(1) > div:nth-child(1)",
      composerWrap: "main > div:nth-child(2)",
      composer: "main > div:nth-child(2) > div",
      attachment: "main > div:nth-child(2) > div > div:nth-child(1)",
      send: 'main button[aria-label="Send"]',
      designPanel: 'section[aria-label="Design panel"]',
      designHeader: 'section[aria-label="Design panel"] > div:nth-child(1)',
      designTitle: 'section[aria-label="Design panel"] > div:nth-child(1) > span:nth-child(1)',
      designBoard: 'section[aria-label="Design panel"] > div:nth-child(1) > button:nth-of-type(1)',
      designBody: 'section[aria-label="Design panel"] > div:nth-child(2)',
      designStage: 'section[aria-label="Design panel"] > div:nth-child(2) > div:nth-child(1)',
      designSide: 'section[aria-label="Design panel"] > div:nth-child(2) > div:nth-child(2)',
      designTweaks: 'section[aria-label="Design panel"] > div:nth-child(2) > div:nth-child(2) > section:nth-child(1)',
      designTweaksTitle: 'section[aria-label="Design panel"] > div:nth-child(2) > div:nth-child(2) > section:nth-child(1) > h2',
      designComments: 'section[aria-label="Design panel"] > div:nth-child(2) > div:nth-child(2) > section:nth-child(2)',
      // the heading line (title and the count beside it), the element the app's `headQuiet` marks
      designCommentsTitle: 'section[aria-label="Design panel"] > div:nth-child(2) > div:nth-child(2) > section:nth-child(2) > div:nth-child(1)',
      designComment1: 'section[aria-label="Design panel"] > div:nth-child(2) > div:nth-child(2) > section:nth-child(2) > div:nth-child(2)',
      designSend: 'section[aria-label="Design panel"] > div:nth-child(2) > div:nth-child(2) > section:nth-child(2) > div:nth-child(2) button',
    },
  },
  appearance: {
    file: "QuietAppearance.dc.html",
    title: "09 appearance",
    page: { ...bar, ...centred(["previewCard"]) },
    // The kit's Settings grid (#51), which this artboard does not draw yet: see `kit` below and compare.mjs.
    grid: {
      column: ["leftColumn", "previewSection"],
      // the app's page head (`intro`) is above both; the artboard draws the head inside the left column
      blocks: [["leftColumn", "intro"], ["previewSection", "intro"]],
      in: {
        themeSection: "leftColumn",
        themeSegment: "themeSection",
        backgroundSection: "leftColumn",
        accentSection: "leftColumn",
        levelsSection: "leftColumn",
        resetRow: "leftColumn",
        previewBox: "previewSection",
        previewCard: "previewBox",
      },
    },
    // Remove `kit` and `kitText` after the artboards 09, 15 and 16 are redrawn (compare.mjs fails an entry the artboard already
    // matches, so the list cannot outlive the redraw). One key per line: what the kit or a later PR changed, and the value the
    // kit's tokens give (`artboard`: the artboard's own value, for a change of one part; another box as `bottom(key)`, ...), a
    // `{ min, max }` range or a `{ like }` probe of the kit (see compare.mjs, `judge`).
    kit: {
      column: { w: "min(100% - 2 * var(--qk-page-x), var(--qk-column))", reason: "#51: one column, 924 at most, 32 at the page's sides" },
      leftColumn: { y: "var(--qk-section-gap)", h: "bottom(levelsSection)", reason: "#51: the page head spans the column; the controls start a section step under it, without the head, and end with the levels section" },
      themeSection: { y: "0px", h: `calc(${sectionHead} + 6px + 30px + 2 * 3px + 6px + 2 * var(--qk-text-small) * var(--qk-leading-snug))`, reason: "#51: the head left the column, so Theme starts it; a kit Section: its head, the Section gap (6 in kit.css), the kit Segmented (30 and 3 around in kit.css) and two lines of small text" },
      themeSegment: { w: { like: segmented(["Dark", "Light", "Match system"]) }, h: { like: segmented(["Dark", "Light", "Match system"]) }, reason: "#51: the kit's Segmented with these labels (30 per option and 3 around in kit.css, --qk-s-3 at each label's sides; the artboard 38, 14 and 14)" },
      backgroundSection: { h: `calc(${sectionHead} + 6px + 30px + 2 * 3px + 6px + 2 * var(--qk-text-small) * var(--qk-leading-snug))`, reason: "#51: a kit Section like Theme (see themeSection)" },
      accentSection: { h: "calc(artboard - 44px + var(--qk-control-md))", reason: "#51: the kit's Swatch, --qk-control-md (the artboard's 44)" },
      levelsSection: { h: "bottom(resetRow)", reason: "#51: the kit's Slider (--qk-control-sm) and the reset line, which ends the section (see resetRow)" },
      resetRow: { y: "6px", h: "calc(var(--qk-s-3) + var(--qk-control-md))", reason: "#51: the last line of the levels section (Section gap, 6 in kit.css, no token), its top step and a kit Button" },
      previewSection: { y: "var(--qk-section-gap)", w: "calc(100% - var(--qk-panel-sm) - var(--qk-s-7))", h: "calc(bottom(previewBox) + var(--qk-s-3) + 2 * var(--qk-text-small) * var(--qk-leading-snug))", reason: "#51: beside the 340 controls, 48 apart, under the page head; the stage (previewBox), --qk-s-3 and the two lines of its note" },
      previewBox: { h: "var(--qk-stage)", reason: "#51: the preview is the kit's stage" },
    },
    kitText: [
      { mock: { name: "Background", options: ["Cats", "Whales", "No creatures"] }, app: { name: "Background", options: ["Off", "Cats", "Whales", "No creatures"] }, reason: "#1: the live background can be turned off" },
      { mock: "light. Background Cats", app: "light. Background Off Cats", reason: "#1: the live background can be turned off" },
      { mock: "Field brightness 18%", app: "Field brightness 0.11", reason: "#1: field brightness reads as its value" },
      { mock: "Dark theme, cats, mint", app: "Background off, mint accent", reason: "#1: the defaults the reset goes back to" },
      { mock: "acme-kit ▾", app: "project ▾", reason: "#1: the preview's composer shows a placeholder project" },
    ],
    boxes: {
      topbar: ".qt > header",
      main: "main",
      leftColumn: "main > div:nth-child(1)",
      themeSection: "main > div:nth-child(1) > section:nth-of-type(1)",
      themeSegment: "main > div:nth-child(1) > section:nth-of-type(1) > div",
      backgroundSection: "main > div:nth-child(1) > section:nth-of-type(2)",
      accentSection: "main > div:nth-child(1) > section:nth-of-type(3)",
      levelsSection: "main > div:nth-child(1) > section:nth-of-type(4)",
      resetRow: "main > div:nth-child(1) > div:last-child",
      previewSection: "main > section",
      previewBox: "main > section > div:nth-child(2)",
      previewCard: "main > section > div:nth-child(2) > div > div:nth-child(2)",
    },
  },
  // 16 and 15 share a nav and a top bar that differ from 09's, so their boxes start from the same selectors. The window
  // is as tall as the artboard's document (2093 and 960), like the other tall screens.
  safety: {
    file: "QuietSafety.dc.html",
    title: "16 safety",
    page: { ...bar },
    // The kit's Settings grid (#51), which this artboard does not draw yet: see `kit` below and compare.mjs.
    grid: {
      column: ["intro", "intro"],
      blocks: ["intro", "sandboxSection", "rulesSection", "checksSection"],
      in: {
        modeRow: "sandboxSection",
        modeSegment: "sandboxSection",
        networkSwitch: "sandboxSection",
        sandboxNotice: "sandboxSection",
        agentTable: "sandboxSection",
        decisionsHead: "rulesSection",
        decisionsTable: "rulesSection",
        decisionsFooter: "rulesSection",
        checksSegment: "checksSection",
        verifyHead: "checksSection",
        verifyTable: "checksSection",
        verifyActions: "checksSection",
        verifyNote: "checksSection",
      },
    },
    // Remove `kit` and `kitText` after the artboards 09, 15 and 16 are redrawn (compare.mjs fails an entry the artboard already
    // matches, so the list cannot outlive the redraw). One key per line: what the kit or a later PR changed, and the value the
    // kit's tokens give (`artboard`: the artboard's own value, for a change of one part; another box as `bottom(key)`, ...), a
    // `{ min, max }` range or a `{ like }` probe of the kit (see compare.mjs, `judge`).
    kit: {
      column: { w: "min(100% - 2 * var(--qk-page-x), var(--qk-column))", reason: "#51: one column, 924 at most, 32 at the page's sides" },
      sandboxSection: { h: "bottom(agentTable)", reason: "#51: kit rows, notice and table; the section ends with its table" },
      modeRow: { y: "var(--qk-s-3)", h: "calc(artboard - 12px + 2 * var(--qk-row-pad))", reason: "#51: a Section's lines 12 apart (the artboard 6); a Row has --qk-row-pad above and below (the artboard 8 and 4)" },
      modeSegment: { w: { like: segmented(["Manual", "Accept edits", "Plan", "Auto", "Bypass permissions"]) }, reason: "#47: five permission modes instead of Off / Ask / On, in the kit's Segmented (see themeSegment)" },
      sandboxNotice: { y: "var(--qk-s-3)", h: "calc(2 * var(--qk-leading-snug) * var(--qk-text-small))", reason: "#51 and #77: 12 above; the notice adds the formatter sentence and takes two lines of small text" },
      agentTable: { w: "100%", h: tableH(3, controlRow), reason: "#51: a kit Table fills its section; its head and three roomy rows that hold a kit Button (--qk-control-sm)" },
      rulesSection: { h: "bottom(decisionsFooter)", reason: "#51: kit rows, head and table; the section ends with its footer line" },
      decisionsHead: { y: "var(--qk-s-3)", h: "calc(var(--qk-control-sm) + var(--qk-s-1))", reason: "#51: 12 above; the filters are kit Chips beside the title, the head's 4 below" },
      decisionsTable: { y: "var(--qk-s-3)", w: "var(--qk-measure-wide)", h: tableRange(6), reason: "#51: 12 above; a wide kit Table, its head and six rows of small text" },
      decisionsFooter: { y: "var(--qk-s-3)", h: "calc(var(--qk-leading-snug) * var(--qk-text-small))", reason: "#51: 12 above; one line of the kit's small text" },
      checksSection: { h: "bottom(verifyNote)", reason: "#51: kit rows, head, table and buttons; the section ends with its note" },
      checksSegment: { w: { like: segmented(["Executors", "Always", "Off"]) }, reason: "#51: the kit's Segmented (see themeSegment)" },
      verifyHead: { y: "var(--qk-s-3)", reason: "#51: a Section's lines 12 apart (the artboard 6)" },
      verifyTable: { y: "var(--qk-s-3)", h: tableRange(3), reason: "#51: 12 above; a kit Table, its head and three rows of small text" },
      verifyActions: { y: "var(--qk-s-3)", h: "var(--qk-control-lg)", reason: "#51: 12 above; kit Buttons without the artboard's 12 on top" },
      verifyNote: { y: "var(--qk-s-3)", h: "calc(var(--qk-leading-snug) * var(--qk-text-small))", reason: "#51: 12 above; one line of the kit's small text" },
    },
    kitText: [
      { mock: { name: "Sandbox mode", options: ["Off", "Ask", "On"] }, app: { name: "Default permission mode", options: ["Manual", "Accept edits", "Plan", "Auto", "Bypass permissions"] }, reason: "#47: five permission modes instead of the sandbox's Off / Ask / On" },
      { mock: "Mode Ask: you can allow one command outside the sandbox. On: anything that would ask is denied, for agents with nobody to answer. Off Ask On", app: "Default mode The permission mode a new session starts in. The sandbox stays on in every mode. Manual Accept edits Plan Auto Bypass permissions", reason: "#47: five permission modes instead of the sandbox's Off / Ask / On" },
      { mock: "The rules below still apply there.", app: "The rules below still apply there. Automatic formatting does not work there: a formatter runs only inside the sandbox.", reason: "#77: the formatter runs under the sandbox" },
      { mock: "git push --force origin fix/tunnel-netswitch", app: "git push --force origin fix/netswitch", reason: "#107: the fixtures name this branch fix/netswitch everywhere, as the board's waiting card does to keep its branch line on one line (08); the artboard still says fix/tunnel-netswitch (the decisions table's cell)" },
      { mock: "git push -u origin fix/tunnel-netswitch", app: "git push -u origin fix/netswitch", reason: "#107: the fixtures name this branch fix/netswitch everywhere, as the board's waiting card does to keep its branch line on one line (08); the artboard still says fix/tunnel-netswitch (the decisions table's cell)" },
      { mock: "git-force-push git push --force origin fix/tunnel-netswitch", app: "git-force-push git push --force origin fix/netswitch", reason: "#107: the fixtures name this branch fix/netswitch everywhere, as the board's waiting card does to keep its branch line on one line (08); the artboard still says fix/tunnel-netswitch (the page's text)" },
      { mock: "sandbox-escape git push -u origin fix/tunnel-netswitch", app: "sandbox-escape git push -u origin fix/netswitch", reason: "#107: the fixtures name this branch fix/netswitch everywhere, as the board's waiting card does to keep its branch line on one line (08); the artboard still says fix/tunnel-netswitch (the page's text)" },
    ],
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      main: "main",
      intro: "main > div:nth-child(1)",
      sandboxSection: "main > section:nth-of-type(1)",
      modeRow: "main > section:nth-of-type(1) > div:nth-child(2)",
      // The artboard draws the sandbox's Off / Ask / On; #47 made it the five permission modes ("Default mode"), so the
      // artboard's group stands for the app's.
      modeSegment: 'main [role="group"][aria-label="Sandbox mode"]',
      networkSwitch: "#sf-net",
      sandboxNotice: "main > section:nth-of-type(1) > div:nth-child(7)",
      agentTable: "main > section:nth-of-type(1) table",
      rulesSection: "main > section:nth-of-type(2)",
      decisionsHead: "main > section:nth-of-type(2) > div:nth-child(4)",
      decisionsTable: "main > section:nth-of-type(2) table",
      decisionsFooter: "main > section:nth-of-type(2) > div:last-child",
      checksSection: "main > section:nth-of-type(3)",
      checksSegment: 'main [role="group"][aria-label="Checks mode"]',
      verifyHead: "main > section:nth-of-type(3) > div:nth-child(5)",
      verifyTable: "main > section:nth-of-type(3) table",
      verifyActions: "main > section:nth-of-type(3) > div:nth-child(7)",
      verifyNote: "main > section:nth-of-type(3) > div:last-child",
    },
  },
  bench: {
    file: "QuietBench.dc.html",
    title: "15 bench",
    page: { ...bar },
    // The kit's Settings grid (#51), which this artboard does not draw yet: see `kit` below and compare.mjs.
    grid: {
      column: ["intro", "intro"],
      blocks: ["intro", "runsSection", "compareSection"],
      in: {
        newRun: "intro",
        runsTable: "runsSection",
        compareHead: "compareSection",
        compareTable: "compareSection",
        compareFooter: "compareSection",
      },
    },
    // Remove `kit` and `kitText` after the artboards 09, 15 and 16 are redrawn (compare.mjs fails an entry the artboard already
    // matches, so the list cannot outlive the redraw). One key per line: what the kit or a later PR changed, and the value the
    // kit's tokens give (`artboard`: the artboard's own value, for a change of one part; another box as `bottom(key)`, ...), a
    // `{ min, max }` range or a `{ like }` probe of the kit (see compare.mjs, `judge`).
    kit: {
      column: { w: "min(100% - 2 * var(--qk-page-x), var(--qk-column))", reason: "#51: one column, 924 at most, 32 at the page's sides" },
      runsSection: { y: "var(--qk-section-gap)", h: "bottom(runsTable)", reason: "#51: blocks a section step apart (the artboard 30); the section ends with its table" },
      runsTable: { h: tableH(5, controlRow), reason: "#51: a kit Table, its head and five roomy rows that hold a kit Button (--qk-control-sm)" },
      compareSection: { y: "var(--qk-section-gap)", h: "bottom(compareFooter)", reason: "#51: blocks a section step apart (the artboard 30); the section ends with its footer line" },
      compareTable: { y: "6px", h: tableH(8, roomyRow), reason: "#51: a Section's default gap (6 in kit.css, no token; the artboard 12); a kit Table, its head and eight roomy rows of small text" },
      compareFooter: { y: "6px", reason: "#51: a Section's default gap (6 in kit.css, no token; the artboard 12)" },
    },
    kitText: [
      { mock: "Open a task to read both transcripts and the check log.", app: "Totals cover only the tasks both runs have.", reason: "#14: the note under the comparison says what its totals cover" },
    ],
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      main: "main",
      intro: "main > div:nth-child(1)",
      newRun: "main > div:nth-child(1) > div:last-child > button:last-child",
      runsSection: "main > section:nth-of-type(1)",
      runsTable: "main > section:nth-of-type(1) table",
      compareSection: "main > section:nth-of-type(2)",
      compareHead: "main > section:nth-of-type(2) > div:nth-child(1)",
      compareTable: "main > section:nth-of-type(2) table",
      compareFooter: "main > section:nth-of-type(2) > div:last-child",
    },
  },
  memory: {
    file: "QuietMemory.dc.html",
    title: "10 memory",
    structure: { main: ["main", "main"], history: ["aside", "history"] },
    // Remove `kit` and `kitText` after the artboard 10 is redrawn (compare.mjs fails an entry the artboard already matches, so the
    // list cannot outlive the redraw). One key per line: what the kit or a later PR changed, and the value the kit's tokens give
    // for the quantity compare.mjs measures (`artboard`: the artboard's own value, `artboard-value` without its unit, another
    // box as `x(key)`, `bottom(key)`, ...), a `{ min, max }` range or a `{ like }` probe of the kit (see compare.mjs, `judge`).
    kit: {
      card2: { h: "h(card1)", reason: "#89: the sidebar stays open beside Memory (238; the artboard's rail is 60), so the cards are narrower; the second card is as tall as the first, in one row of the grid (the artboard's is shorter)" },
      skillText: { w: "calc(right(main) - x(skillUsage) + var(--qk-record-gap-x))", reason: "#51: ends --qk-record-gap-x before the wider usage (see skillUsage); w is its right inset" },
      skillUsage: { x: "calc(x(skillLinks) - var(--qk-record-gap-x) - w(skillUsage))", w: "calc(artboard-value / 11.5 * var(--qk-text-mono))", reason: "#51: the kit's mono size, --qk-text-mono (the artboard 11.5); it ends --qk-record-gap-x before the links" },
    },
    page: {
      ...bar,
      ...spans(["heading", "waiting", "waitingHead", "skills", "skillsHead", "skillText", "settings"]),
      ...spans(["skillRow1", "skillRow2", "skillRow3", "skillRow4", "skillRow5"]),
      card1: { col: 0, of: 2 },
      card2: { col: 1, of: 2 },
      cardActions: { col: 0, of: 2 },
      ...anchored(["segment", "filters", "skillUsage", "skillLinks", "history", "historySection", "historyHead", "historyFoot"]),
      ...anchored(["historyRow1", "historyRow2", "historyRow3", "historyRow4", "historyRow5"]),
    },
    // The artboard's root has min-height 1040 and its content fits, so the document is 1040 tall and the window is
    // 1440 x 1040 (capture-mockups.mjs takes the document height; the app is measured in the same window).
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      headerStatus: "header > span",
      main: "main",
      heading: "main > div:nth-child(1)",
      title: "main > div:nth-child(1) > div:nth-child(1)",
      summary: "main h1 + div",
      segment: 'main [role="group"]',
      waiting: "main > section:nth-of-type(1)",
      waitingHead: "main > section:nth-of-type(1) > div:nth-child(1)",
      card1: "main > section:nth-of-type(1) article:nth-of-type(1)",
      card2: "main > section:nth-of-type(1) article:nth-of-type(2)",
      cardActions: "main article:nth-of-type(1) > div:last-child",
      skills: "main > section:nth-of-type(2)",
      skillsHead: "main > section:nth-of-type(2) > div:nth-child(1)",
      filters: "main > section:nth-of-type(2) > div:nth-child(1) > div",
      skillRow1: "main > section:nth-of-type(2) > div:nth-child(2)",
      skillRow2: "main > section:nth-of-type(2) > div:nth-child(3)",
      skillRow3: "main > section:nth-of-type(2) > div:nth-child(4)",
      skillRow4: "main > section:nth-of-type(2) > div:nth-child(5)",
      skillRow5: "main > section:nth-of-type(2) > div:nth-child(6)",
      skillText: "main > section:nth-of-type(2) > div:nth-child(2) > div:nth-child(1)",
      skillUsage: "main > section:nth-of-type(2) > div:nth-child(2) > div:nth-child(2)",
      skillLinks: "main > section:nth-of-type(2) > div:nth-child(2) > div:nth-child(3)",
      settings: "main > section:nth-of-type(3)",
      history: "aside",
      historySection: "aside > section",
      historyHead: "aside > section > div:nth-child(1)",
      historyRow1: "aside > section > div:nth-child(2)",
      historyRow2: "aside > section > div:nth-child(3)",
      historyRow3: "aside > section > div:nth-child(4)",
      historyRow4: "aside > section > div:nth-child(5)",
      historyRow5: "aside > section > div:nth-child(6)",
      historyFoot: "aside > section > div:nth-child(7)",
    },
  },
}

// 08: the columns come from `sc-for`, so the keys are generated. Cards per column in the artboard: 3, 3, 2, 1, 2.
const boardCards = [3, 3, 2, 1, 2]
const boardBoxes = {
  topbar: ".qt > header",
  intro: ".qt > section",
  projects: 'nav[aria-label="Projects"]',
  newTask: ".qt > section button",
  columns: ".qt > div",
  quickAdd: ".qt > div > section:nth-child(1) > div:nth-child(2)",
}
boardCards.forEach((cards, column) => {
  const col = `.qt > div > section:nth-child(${column + 1})`
  boardBoxes[`col${column}`] = col
  boardBoxes[`col${column}Head`] = `${col} > div:nth-child(1)`
  for (let row = 0; row < cards; row++) boardBoxes[`card${column}${row}`] = `${col} > article:nth-of-type(${row + 1})`
})
const boardPage = { ...bar, ...spans(["intro", "columns"]), ...anchored(["projects", "newTask"]) }
for (const key of Object.keys(boardBoxes)) {
  const column = key.match(/^(?:col|card)(\d)/)
  if (column) boardPage[key] = { col: Number(column[1]), of: boardCards.length }
}
boardPage.quickAdd = { col: 0, of: boardCards.length }
// The two waiting cards carry the primary action of the approval card.
boardBoxes.card20Actions = ".qt > div > section:nth-child(3) > article:nth-of-type(1) > div:last-child"
boardBoxes.card21Actions = ".qt > div > section:nth-child(3) > article:nth-of-type(2) > div:last-child"
boardPage.card20Actions = boardPage.card21Actions = { col: 2, of: boardCards.length }

screens.board = {
  file: "QuietKanban.dc.html",
  title: "08 kanban",
  structure: { intro: [".qt > section", "intro"], columns: [".qt > div", "columns"] },
  // Remove `kit` and `kitText` after the artboard 08 is redrawn (compare.mjs fails an entry the artboard already matches, so the
  // list cannot outlive the redraw). One key per line: what the kit or a later PR changed, and the value the kit's tokens give
  // for the quantity compare.mjs measures (`artboard`: the artboard's own value, `artboard-value` without its unit, another
  // box as `x(key)`, `bottom(key)`, ...), a `{ min, max }` range or a `{ like }` probe of the kit (see compare.mjs, `judge`).
  kit: {
    card30: { h: "calc(artboard + 1.4 * var(--qk-text-body))", reason: "#89: the folded sidebar's strip (68) narrows the five columns, so this card's title takes a second line (--qk-text-body at the card title's 1.4, shell.css)" },
  },
  kitText: [
    { field: "intro.headings", mock: ["Board"], app: ["Kanban"], reason: "Kanban in the sidebar: Kanban is a place of the sidebar, and the page has the place's name (quiet.nav.kanban)" },
    { mock: "Board 3 working", app: "Kanban 3 working", reason: "Kanban in the sidebar: the page has the place's name (see intro.headings)" },
  ],
  // The artboard sets Geist; the app uses the Quiet type system, so the artboard is rendered with Inter and JetBrains Mono.
  boxes: boardBoxes,
  // The artboard has no app sidebar and no `main`: its page area is the window under the top bar.
  mockMain: { x: 0, y: 48, w: 1440, h: 852 },
  page: boardPage,
}

const automationBoxes = {
  topbar: ".qt > header",
  headerTitle: "header > div:nth-child(2)",
  newAutomation: "header > button",
  main: "main",
  heading: "main > div:nth-child(1)",
  list: "main > section:nth-child(2)",
  runs: "main > section:nth-child(3)",
  runColumns: "main > section:nth-child(3) > div:nth-child(2)",
  inbox: "aside",
  inboxHead: "aside > div:nth-child(1)",
  inboxFoot: "aside > div:last-child",
}
for (let row = 0; row < 5; row++) automationBoxes[`row${row}`] = `main > section:nth-child(2) > div:nth-child(${row + 1})`
for (let col = 0; col < 3; col++) {
  automationBoxes[`runCol${col}`] = `main > section:nth-child(3) > div:nth-child(2) > section:nth-child(${col + 1})`
  automationBoxes[`runCard${col}0`] = `main > section:nth-child(3) > div:nth-child(2) > section:nth-child(${col + 1}) > article`
}
for (let item = 0; item < 3; item++) automationBoxes[`item${item}`] = `aside > div:nth-child(${item + 2})`
const automationPage = {
  ...bar,
  ...spans(["heading", "list", "runs", "runColumns", "row0", "row1", "row2", "row3", "row4"]),
  ...anchored(["newAutomation", "inbox", "inboxHead", "inboxFoot", "item0", "item1", "item2"]),
}
for (let col = 0; col < 3; col++) automationPage[`runCol${col}`] = automationPage[`runCard${col}0`] = { col, of: 3 }

screens.automations = {
  file: "QuietAutomations.dc.html",
  title: "14 automations and inbox",
  page: automationPage,
  boxes: automationBoxes,
}

export const themes = ["dark", "light"]
export const viewport = { width: 1440, height: 900 }

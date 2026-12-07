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
const bar = { topbar: "window", headerTitle: "window", headerStatus: "window", segment: "window", inspectorToggle: "window" }
const modes = (mode, keys) => Object.fromEntries(keys.map((key) => [key, mode]))
const centred = (keys) => modes("center", keys)
const spans = (keys) => modes("fill", keys)
const anchored = (keys) => modes("window", keys)
export const screens = {
  home: {
    file: "Quiet.dc.html",
    title: "03 home",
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
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      headerStatus: "header > div:nth-child(3)",
      segment: 'header [role="group"]',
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
    page: {
      ...bar,
      ...centred(["column", "userBubble", "toolSummary", "composerWrap", "composer", "send"]),
      ...anchored(["inspector", "waiting", "changes", "checks", "plan", "team", "learned", "meter"]),
    },
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      headerStatus: "header > div:nth-child(3)",
      segment: 'header [role="group"]',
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
      segment: 'header [role="group"]',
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
    page: { ...bar, ...spans(["previewSection", "previewBox"]), ...centred(["previewCard"]) },
    boxes: {
      topbar: ".qt > header",
      main: "main",
      leftColumn: "main > div:nth-child(2) > div:nth-child(1)",
      themeSection: "main > div:nth-child(2) > div:nth-child(1) > section:nth-of-type(1)",
      themeSegment: 'main > div:nth-child(2) > div:nth-child(1) > section:nth-of-type(1) > [role="group"]',
      backgroundSection: "main > div:nth-child(2) > div:nth-child(1) > section:nth-of-type(2)",
      accentSection: "main > div:nth-child(2) > div:nth-child(1) > section:nth-of-type(3)",
      levelsSection: "main > div:nth-child(2) > div:nth-child(1) > section:nth-of-type(4)",
      // #51: the reset line is the last line of the levels section
      resetRow: "main > div:nth-child(2) > div:nth-child(1) > section:nth-of-type(4) > div:last-child",
      previewSection: "main > div:nth-child(2) > section",
      previewBox: "main > div:nth-child(2) > section > div:nth-child(2)",
      previewCard: "main > div:nth-child(2) > section > div:nth-child(2) > div > div:nth-child(2)",
    },
  },
  // 16 and 15 share a nav and a top bar that differ from 09's, so their boxes start from the same selectors. The window
  // is as tall as the artboard's document (1500 and 960), like the other tall screens.
  safety: {
    file: "QuietSafety.dc.html",
    title: "16 safety",
    page: { ...bar },
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      main: "main",
      intro: "main > div:nth-child(1)",
      sandboxSection: "main > section:nth-of-type(1)",
      modeRow: "main > section:nth-of-type(1) > div:nth-child(2)",
      modeSegment: 'main [role="group"][aria-label="Default permission mode"]',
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
    page: {
      ...bar,
      ...anchored(["newRun"]),
      ...spans(["runsSection", "runsTable", "compareSection", "compareHead", "compareTable", "compareFooter"]),
    },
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
    page: {
      ...bar,
      ...spans(["heading", "waiting", "waitingHead", "skills", "skillsHead", "skillText", "settings"]),
      ...spans(["skillRow1", "skillRow2", "skillRow3", "skillRow4", "skillRow5"]),
      card1: { col: 0, of: 2 },
      card2: { col: 1, of: 2 },
      cardActions: { col: 0, of: 2 },
      ...anchored(["filters", "skillUsage", "skillLinks", "history", "historySection", "historyHead", "historyFoot"]),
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
  segment: 'header [role="group"]',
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
  // The artboard sets Geist; the app uses the Quiet type system, so the artboard is rendered with Inter and JetBrains Mono.
  boxes: boardBoxes,
  // The artboard has no `main`: its page area is the window under the top bar, beside the sidebar's 68px strip (#89).
  mockMain: { x: 68, y: 48, w: 1372, h: 852 },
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

// Key boxes per screen. `mock` is the selector in the artboard; the app tags the same element with
// `data-quiet="<key>"`. Add a key here and in the app together, and the suite measures it.
export const screens = {
  home: {
    file: "Quiet.dc.html",
    title: "03 home",
    boxes: {
      topbar: ".qt > header",
      sidebar: 'nav[aria-label="Projects and sessions"]',
      newSession: "nav > button",
      projects: "nav > div:nth-child(2)",
      recent: "nav > div:nth-child(3)",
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
      activeSession: 'nav a[aria-current="page"]',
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
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      headerStatus: "header > div:nth-child(3)",
      segment: 'header [role="group"]',
      inspectorToggle: "header button[aria-label]",
      rail: "nav",
      railNew: "nav > button:nth-child(1)",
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
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      headerStatus: "header > div:nth-child(3)",
      segment: 'header [role="group"]',
      inspectorToggle: "header button[aria-label]",
      rail: "nav",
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
      designCommentsTitle: 'section[aria-label="Design panel"] > div:nth-child(2) > div:nth-child(2) > section:nth-child(2) h2',
      designComment1: 'section[aria-label="Design panel"] > div:nth-child(2) > div:nth-child(2) > section:nth-child(2) > div:nth-child(2)',
      designSend: 'section[aria-label="Design panel"] > div:nth-child(2) > div:nth-child(2) > section:nth-child(2) > div:nth-child(2) button',
    },
  },
  appearance: {
    file: "QuietAppearance.dc.html",
    title: "09 appearance",
    boxes: {
      topbar: ".qt > header",
      settingsNav: "nav",
      navActive: 'nav a[aria-current="page"]',
      main: "main",
      leftColumn: "main > div:nth-child(1)",
      intro: "main > div:nth-child(1) > div:nth-child(1)",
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
  // is as tall as the artboard's document (1500 and 960), like the other tall screens.
  safety: {
    file: "QuietSafety.dc.html",
    title: "16 safety",
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      settingsNav: "nav",
      navActive: 'nav a[aria-current="page"]',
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
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      settingsNav: "nav",
      navActive: 'nav a[aria-current="page"]',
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
    // The artboard's root has min-height 1040 and its content fits, so the document is 1040 tall and the window is
    // 1440 x 1040 (capture-mockups.mjs takes the document height; the app is measured in the same window).
    boxes: {
      topbar: ".qt > header",
      headerTitle: "header > div:nth-child(2)",
      headerStatus: "header > span",
      rail: "nav",
      railNew: "nav > button:nth-child(1)",
      railMemory: 'nav > button[aria-current="page"]',
      railInbox: "nav > button:nth-child(4)",
      railAutomations: "nav > button:nth-child(5)",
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
// The two waiting cards carry the primary action of the approval card.
boardBoxes.card20Actions = ".qt > div > section:nth-child(3) > article:nth-of-type(1) > div:last-child"
boardBoxes.card21Actions = ".qt > div > section:nth-child(3) > article:nth-of-type(2) > div:last-child"

screens.board = {
  file: "QuietKanban.dc.html",
  title: "08 kanban",
  // The artboard sets Geist; the app uses the Quiet type system, so the artboard is rendered with Inter and JetBrains Mono.
  boxes: boardBoxes,
}

const automationBoxes = {
  topbar: ".qt > header",
  headerTitle: "header > div:nth-child(2)",
  newAutomation: "header > button",
  rail: "nav",
  railNew: "nav > button:nth-child(1)",
  railAutomations: 'nav button[aria-label="Automations"]',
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

screens.automations = {
  file: "QuietAutomations.dc.html",
  title: "14 automations and inbox",
  boxes: automationBoxes,
}

export const themes = ["dark", "light"]
export const viewport = { width: 1440, height: 900 }

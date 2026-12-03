# UI cleanup: upstream screens the Quiet shell replaced

Decision: molly's desktop UI is the Quiet shell. Every screen molly draws is molly's own, built 1:1 from the mockups.
There is no theme gate and no fallback to an upstream screen where a Quiet screen exists. This file is the inventory
the cleanup was done from; "kept" rows say why something upstream is still there.

Sources of the lists: the "Upstream UI these screens replace" sections of PRs #12, #14, #15 and #16 (#1, #10, #17, #19 and
#20 carry none, only their switch points), `docs/molly/board.md`, `docs/molly/quiet-ui-plan.md`, and an import-graph
pass (a file counts as dead when nothing in the repository reaches it from an app, desktop or package entry). The
fork boundary is respected: `packages/app`, `ui`, `desktop`, `gui-plugins` and `theme` are molly's. `core`, `server`,
`protocol`, `schema`, `plugin`, the providers and `plugin-team` were not touched.

## Switches that chose between Quiet and upstream

| Switch | Was | Now |
| --- | --- | --- |
| `quiet/active.ts` `useQuietActive()` (Quiet theme and a window wider than 767px) | gated `shell/shell.tsx`, `home/route.tsx`, `session/screen.tsx`, `new-session/view.tsx` | deleted; Quiet is the only path at every width and under every theme |
| `shell/shell.tsx` `quiet()` | theme test, then the route list | only the route list: home, draft, session, memory, automations and the three Settings pages molly draws |
| `session/screen.tsx` `sessionPanelContent` | Quiet panel or `upstreamPanelContent` (timeline, mobile tabs, search, quote) | the Quiet panel |
| `new-session/view.tsx` | `QuietNewSession` or `UpstreamNewSessionView` (wordmark, pin board, brick breaker, provider tip) | `QuietNewSession` |
| `home/route.tsx` | Quiet redirect or upstream home | the Quiet redirect, with upstream's home only as its first-start fallback (kept, below) |
| `gui-plugins/src/inspector/quiet/active.ts` `quietShellActive()` | inspector plugin chose `QuietInspector`, the `+N repos` chip and the Design panel by theme | deleted; always the Quiet versions |
| `quiet/quiet.css` | scoped to `html[data-theme="quiet"]` | `html:root`, which has the same specificity, so nothing moves under Quiet |
| `quiet/icon-style.ts` | restyled the icon sprite while `data-theme="quiet"` and put the originals back otherwise | always the Quiet stroke, no restore path |

## Delete

| Upstream screen or component | Quiet replacement | Why it goes |
| --- | --- | --- |
| Session conversation: `session/timeline/message-timeline.tsx` and the files only it used (`controller*`, `projection`, `virtualizer`, `virtual-items`, `cache*`, `cold-mount`, `reconnect-machine`, `selected-effect`, `observe-element-offset`, `header-actions-machine`, quote and search machines) | `quiet/session/*` | no longer mounted after the gate |
| Timeline Find bar (`timeline/search-bar.*`, `search-controller`, `search-machine`) and text quote (`timeline/quote*`, `composer/quote-position.ts`) | none (not drawn in the mockups); quote chips on the composer stay (`quote-highlight`, `quote-background`) | only the deleted timeline used them |
| `session/header/session-header.tsx`, the header drag strip in `session/screen.tsx` | `quiet/shell` top bar | the Quiet header never registered a gap, so the drag strip was already a no-op |
| Start screen wordmark, pin board and brick breaker (`new-session/wordmark*`, `pin-*`, `brick-breaker*`, `layout.ts`) | `new-session/quiet/*` | only `UpstreamNewSessionView` mounted them |
| Mobile views of the session (`runtime/plugin/mobile.tsx`, `MobilePanel`/`MobileViewTabs` in `session/screen.tsx`) | none: Quiet has one layout | only the upstream panel used them; the plugin SDK keeps its `mobile` field (`packages/plugin` is off limits) |
| Upstream automations screen: `automations/view.tsx`, `automations.css`, `code-block.tsx`, `UpstreamAutomationsScreen` | `quiet/automations/*` | no longer routed (PR #16) |
| Upstream inspector view: `InspectorView` in `gui-plugins/src/inspector/view.tsx`, its 200 lines of CSS in `inspector.css`, its Lab page | `inspector/quiet/*` | `QuietInspector` is the only inspector now |
| Tests, Lab pages, Playwright specs and fixtures of the above (`*.test.ts`, `*.lab.tsx`, `component-tests/`, `test-browser/`, `e2e/reproduction/timeline-suspense`, two Lab pages in `session-ui`) | the Lab states of `quiet/*.lab.tsx` | they test code that no longer exists |
| i18n keys and namespaces only these used | (see the i18n section) | unused strings |

## Kept, and why

| Upstream piece | Why it stays |
| --- | --- |
| `home/*` (`HomeView`, `ProjectLanding`, project onboarding) | no route reaches them any more (the first-run screen is `quiet/firstrun/`); `HomeCommandPalette` and the project browser are still used. See "Still upstream" |
| Upstream settings chrome and tabs: `settings/shell.tsx` (`UpstreamSettingsScreen`, `RootSettings`), `navigation.tsx`, search, `general`, `notifications`, `keybinds`, `providers`, `models`, `extensions`, `workspaces`, `servers`, `experimental`, `about` | no Quiet page yet; "More settings" and the pop-out window render them. `models` is the next screen (Settings → Models) |
| `settings/appearance/*` (`SettingsAppearance`, theme picker) | the pop-out settings window (`platform.settingsWindow`) still renders upstream's Appearance tab; the in-app Appearance is Quiet's |
| `shell/titlebar/*` and the vertical tabs sidebar, `Titlebar` itself | the hidden `Titlebar` owns the tab state and tab commands; the routes without a Quiet screen (other Settings tabs, `connect`, `components`) show it |
| Experimental Inbox layout: `shell/titlebar/inbox.tsx` (+ its Lab pages), `tabLayout: "inbox"` in `settings/model.tsx` and General → Interface | it is a stored setting wired through the settings schema, navigation seeds and the titlebar; removing it is a settings migration, not a screen swap. It only draws on non-Quiet routes. Candidate for the Settings rewrite. `inbox-model.ts` and its machines stay in any case: Quiet navigation and the board read sessions through `createSessionInbox` |
| `servers/connect/*`, `Wordmark` and `Splash` (`@opencode/ui`) | the connect screen and error screens still use them |
| Upstream themes (`ui/src/theme/themes/*.json`, the theme list) | PR #14 left the theme list, zoom and reduce-motion rows for the owner to decide. The code no longer depends on the theme. Open decision |
| `composer/*`, `composer/editor` fade rule | Quiet embeds the real composer; `quiet/composer.css` overrides the fade, and the upstream rule is the base of that override |
| `session/timeline/{interaction,follow,cursor,machine,model,turn-diffs,quote-highlight,quote-background,voice-delegation,...}` | the composer region and Quiet session still read them |
| `shell/titlebar/inbox-model.ts` family, `settings/{surface,route,row}.tsx` | used by Quiet navigation, the board and the kept settings |
| `Show agent` setting text ("defaults to Build agent") | wording, not a replaced screen; left for the copy pass |
| `session-ui/*` timeline renderer (`timeline-next/**`, `components/message-part*`, tool renderers) | outside the stated fork boundary (`session-ui` is not in the list of molly's own UI packages). Nothing in app, desktop or gui-plugins reaches it after this cleanup except its Lab pages; the list is at the end of this file as a ready follow-up |
| `plugin` SDK `mobile` and slot types, `packages/plugin-team` | off limits |

## Still upstream (and what became of it)

What a user of a shared DMG could still reach that upstream drew, found with `rg` over the routes, the error boundaries
and the empty states. Every row below now has a Quiet version, a Lab page in both themes (`quiet/notice.lab.tsx`) and a
check in the fidelity set (`quiet-fidelity/notices.mjs`: no sideways scroll at 1440 and at 420 wide, a title, a body and
a primary action, nothing past the window). Native Electron dialogs (the crash-recovery message box in
`desktop/src/main/windows/recovery.ts`, the background-service notice, the open-folder dialog) are the OS's own and stay.

| # | Screen or state | Where it was | Now |
| --- | --- | --- | --- |
| 1 | Renderer crash, startup failure, failed route | `app.tsx` `ErrorBoundary`, `session/route-error.tsx`, `new-session/route.tsx` → `shell/errors/error.tsx` `ErrorPage` (OpenCode logo, raw stack in a text field, Discord link, "Check for updates") | `ErrorPage` draws `QuietNotice`: one sentence, Restart (Reload on the web), **Copy details** (a report with tokens, keys, e-mail addresses and everything under the home folder but `~` removed, `quiet/notice/report.ts`), Export logs. The page no longer offers to report to Sentry or to update; the Report and Check for updates buttons are gone. Inside the shell it is `inline`; in place of the window it has its own Quiet background |
| 2 | First run with no project | `home/route.tsx` → `HomeOverview` / `ProjectLanding` / `EmptyProjects` | `QuietFirstRun` (`quiet/firstrun/`): **Open a folder** (the project picker) and **Clone a repo** (a form, then `git clone` in the desktop main process: `platform.cloneRepository`, `desktop/src/main/files/clone.ts`). `QuietHomeRedirect` opens the new project's first draft as soon as one exists |
| 3 | Server unreachable or incompatible, signed out, session not found | `session/server-unavailable-panel.tsx`, `session/route-error.tsx` in a raised upstream panel | `QuietNotice` with Retry, Open server settings, Close tab, Sign in |
| 4 | Server connect screen | `servers/connect/screen.tsx` (OpenCode wordmark, upstream inputs and buttons) | kept as a feature and restyled in Quiet: the cat, Quiet fields and buttons, no OpenCode branding. The desktop app always has its local server, so only a web build reaches it |
| 5 | No model connected | the client default was the first connected provider's first model, which is Zen's Big Pickle on a clean install; the provider tip | `providers/models/selection.tsx` skips the keyless OpenCode catalog when it picks a default (a stored OpenCode connection counts); the home shows a **Connect a model** card that opens Settings → Providers. Zen's free models stay selectable under an honest label ("OpenCode Zen · free, runs on opencode.ai"). With no selection the composer refuses to send (it needs an agent and a model), so the server's own default (`core/src/model.ts` `preferFree`, `big-pickle` first) is never asked from the UI; it is core and untouched |
| 6 | Window narrower than 768px | Quiet shell with a 220–264px sidebar | below 768px the wide navigation is a sheet from the top bar's menu button and the aside is a sheet from its button; the session's inspector (it did not open below 768px) is a sheet over the conversation. Checked at 420px in the Lab and on a real session in the web build. The session's mode segment and status are hidden there |
| 7 | Unknown route | `currentRoute` threw, so any bad address was a crash | `currentRoute` answers `home`, and a catch-all route shows "That page doesn't exist" with Go home |
| 8 | Plugin slot that crashed | `runtime/plugin/render.tsx`, `host.tsx` | draws nothing and reports to the host: no screen needed |
| 9 | Update and version screen | `ErrorPage` "Check for updates", `gui-plugins/src/updater/*`, the titlebar update ring | molly has no auto-updater: the crash page drops the button; the ring and the settings section only draw under the hidden titlebar or in the pop-out settings window |
| 10 | Other Settings tabs, `/components` Lab | `settings/*`, `lab/*` | not here: Settings is the "Settings → Models" session's, `/components` is dev and beta builds only |
| 11 | Startup splash | `desktop/src/renderer/startup/splash.tsx` | already molly's (mascot and wordmark) |

Not covered, and why:

- **Zen limit panels** (`session/composer/free-limit-panel.tsx`, `usage-exceeded-dialogs.tsx`) appear only after the user
  picks one of Zen's free models and hits its limit. With the default no longer Zen's, a user reaches them only by
  connecting OpenCode themselves.
- **A draft or Home on an unreachable server** has no panel of its own (a session route does); the Home shows Reconnect
  on the first-run screen only.
- **The first-run screen is a fallback in the desktop app.** On a first launch the desktop main process creates
  `~/Documents/Default Project` and opens a draft in it (`desktop/src/main/lifecycle/onboarding.ts`), so a new user lands
  on the Quiet home; the first-run screen shows when no project is left (removed, or the default could not be made).
  Clone needs the desktop app and the local server: with a remote server the folder picker lists the server's folders,
  so the button is not offered.
- **Narrow windows:** an inspector left open on a wide window opens as a sheet when the window narrows or starts narrow
  (its open state is stored per tab). A deep link with a broken server key (`/server/<bad>/session/x`) still throws in
  `requireServerKey` and lands on the crash page, not on "That page doesn't exist".
- **Default model:** a Zen key given only through the environment or a config file counts as the user's own once it
  gives paid models; a Zen catalog with only free models does not.
- **Dead after this change, left for the dead-code follow-up:** `home/projects/landing.tsx`, `HomeView` (`home/route.tsx`,
  used by its own Lab page), the machine's `report` and `updater` transitions in `shell/errors/machine.ts` (the page no
  longer sends those events).

## Upstream links and brand strings

Found with `rg -i 'opencode|discord|anomalyco'` over the app, desktop, ui and gui-plugins sources and the English
dictionaries. Code identifiers (`OpenCodeClient`, `OPENCODE_*`, the `opencode` command, `opencode.json`, themes'
`$schema`) and the Zen, Go and Console provider names are left. Other locales' dictionaries still say OpenCode (the app is
English-first; they were not touched).

| What | Where | Now |
| --- | --- | --- |
| Help menu: OpenCode Documentation, Support Forum (Discord) | `shell/commands/desktop-menu.ts` | removed; Share Feedback and Report a Bug open `github.com/mollykitten/molly/issues/new` |
| Home "Help" link (`opencode.ai/desktop-feedback`) | `home/projects/controller.tsx` | the same issues page |
| Native dialogs and macOS permission texts ("OpenCode uses your microphone…", "OpenCode failed to load", the background notice, the menu label) | `runtime/i18n/desktop-native.ts` (the builder reads it for `Info.plist`) | "Molly" |
| Window titles: settings window and session ("… · OpenCode") | `shell/shell.tsx`, `session/route.tsx` | "· Molly" |
| Notification icon fetched from `opencode.ai/favicon-96x96-v3.png` | `desktop/src/renderer/platform/notifications.ts`, `runtime/platform/web.ts` | no icon argument: the OS shows the app's own icon, and nothing is fetched |
| Agent-visible text "The OpenCode window is minimized" | `gui-plugins/src/browser/capture.ts` | "Molly" |
| App-name strings in dialogs, tips and voice ("so OpenCode can use them", "Eligible requests in OpenCode", "OpenCode:" …) | `runtime/i18n/en.ts` | "Molly" |
| Zen's free models (picker section, the "Free models provided by OpenCode" title) | `provider.connect.opencode.freeName`, `dialog.model.unpaid.freeModels.title` | "OpenCode Zen · free, runs on opencode.ai" |
| Connect-server page: wordmark, `server.connect.*` copy | `servers/connect/screen.tsx` | Quiet page with the cat; the strings say Molly (the `opencode pair` command stays) |

Left, and who owns it:

- **Settings copy** (`settings.general.row.*`, `settings.about.*`, `project.settings.*`, `settings.workspaces.empty.*`, the
  scrolling and keep-running rows) and `settings/about/about.tsx` (links to opencode.ai, anomalyco/opencode contributors,
  an author's GitHub and X pages): the Settings session's, and the message went to it. `settings.about.trademark` and
  `.copyright` may need to stay as attribution.
- **Provider and service copy** that is about OpenCode the service, not the app: `provider.connect.console.*`,
  `usage.*` (Go, Console), `dialog.provider.opencode*`, `command.provider.connect.description`; and the links
  `opencode.ai/go` and `opencode.ai/console` in `session/usage-exceeded-dialogs.tsx`, `session/composer/free-limit-panel.tsx`,
  `session/composer/go-limit-tray.tsx`, `providers/connect/dialog.tsx`.
- **Packaging identity** (`desktop/package.json` author `OpenCode` / `hello@opencode.ai` / homepage `opencode.ai`,
  `ai.opencode.desktop` app ids and `opencode-desktop-*` artifact names in `desktop/electron-builder.config.ts`): the
  release session's.
- **Theme list** name `OpenCode` (`ui/src/theme/context.tsx`): the themes session's.
- **Tips** with `utm_source=opencode-desktop` links to a Chrome store page and `anoma.ly` (`app/src/tips/model.ts`): see
  "Outbound to upstream".

## i18n

Dictionaries: `packages/app/src/runtime/i18n/*.ts`, `packages/ui/src/i18n/*.ts` (about 60 locales each) and the per-plugin
dictionaries under `packages/gui-plugins/src/*/i18n/`. A key was removed from every locale file of its dictionary
when nothing in the repository refers to it any more (neither as a literal nor under a template prefix).

## Known limits

- **Narrow windows.** The main window's minimum width is 420 (`desktop/src/main/windows/index.ts`). Below 768px the
  Quiet shell turns its wide navigation and its aside into sheets, and the session's inspector opens as a sheet. Checked
  at 420px (see "Still upstream", row 6). The Kanban board, Design mode and the Memory history were not opened at that
  width.
- **Other themes.** The Quiet screens carry their own palette (`.q-root`), but the shared parts inside them (the
  composer, dialogs, menus) read the active theme's tokens, and 48 themes are still selectable from the upstream
  Appearance tab (pop-out window, "More settings"). Under another theme the Quiet screens render, but no one has
  looked at them there. All `--v2-quiet-*` uses carry fallbacks, so nothing is unstyled. Pinning the theme to Quiet is
  the open decision below.
- **`quiet-fidelity/real.mjs`** was edited (Quiet expected under another theme) and not run: it needs a debug-channel
  app. The Lab harness (`compare`, `behavior`) was run.

## Not removed, for a decision

- **`session-ui` timeline renderer.** After this cleanup nothing in `app`, `desktop` or `gui-plugins` reaches these
  files; only `session-ui`'s own Lab pages and tests do. `session-ui` is outside the stated fork boundary, so they stay
  until you say they may go (their Lab pages, CSS and tests go with them):

<details><summary>36 files</summary>

- `components/message-nav.tsx`
- `components/message-part.tsx`
- `components/tool-count-label.tsx`
- `components/tool-count-summary.tsx`
- `components/tool-status-title-machine.ts`
- `components/tool-status-title.tsx`
- `message/relative-time.ts`
- `timeline-next/codemode.ts`
- `timeline-next/compaction.tsx`
- `timeline-next/errors.ts`
- `timeline-next/event-row.tsx`
- `timeline-next/events.ts`
- `timeline-next/index.ts`
- `timeline-next/nested-rail.ts`
- `timeline-next/projection.ts`
- `timeline-next/row.tsx`
- `timeline-next/rules.ts`
- `timeline-next/separator.tsx`
- `timeline-next/spacing.ts`
- `timeline-next/status-line.tsx`
- `timeline-next/status.ts`
- `timeline-next/tools/activity-label.ts`
- `timeline-next/tools/assistant-content.tsx`
- `timeline-next/tools/codemode-tools.tsx`
- `timeline-next/tools/context-group.tsx`
- `timeline-next/tools/error-card.tsx`
- `timeline-next/tools/explore.tsx`
- `timeline-next/tools/file-group.tsx`
- `timeline-next/tools/patch.tsx`
- `timeline-next/tools/script.tsx`
- `timeline-next/tools/shell.tsx`
- `timeline-next/tools/thought.tsx`
- `timeline-next/tools/tool-display.tsx`
- `timeline/group-label-fixtures.ts`
- `timeline/placement-fixtures.ts`
- `timeline/placement-reactivity.ts`

</details>

- **Playwright e2e and perf specs that read the old session DOM** and were not run here (no baseline, and the default
  theme has been Quiet since #10, so they were already off the shipped UI): `e2e/stability/*`,
  `e2e/regression/{session-timeline-*,timeline-history,session-summary,session-queue,session-panel-scrollbar,
  subagent-child-navigation,mobile-timeline-scroll,mobile-plugins,mobile-plugin-drawers,mobile-model-pickers,
  patch-sticky-header,shell-panel-spacing}.spec.ts`, `e2e/utils/{timeline,waits,workspace}.ts`,
  `component-tests/{timeline-detail,focus-ring}.spec.ts`, `perf/{navigation,tabs,send}.bench.ts`. Only the specs and
  benches whose selectors are gone from the code were deleted (`session-header`, `timeline-stream`, `timeline-geometry`,
  `timeline-cache`, `mobile-session`, `mobile-session-options`, `perf/timeline`, `perf/stream`).
- **The experimental Inbox layout and the theme list** (see "Kept").

## Result

Lines removed against `origin/molly-base` (`git diff --numstat`; the whole branch is 230 files, +233 / -26,564, the additions being this file and the edits that replaced removed code):

| package | removed | added | files | of which i18n | of which tests, Lab pages and specs |
| --- | --- | --- | --- | --- | --- |
| `packages/app` | 24,677 | 59 | 150 | 915 | 12,362 |
| `packages/gui-plugins` | 483 | 21 | 9 | 5 | 17 |
| `packages/session-ui` (three Lab pages that rendered the deleted timeline) | 1,332 | 0 | 3 | 0 | 1,332 |
| `packages/ui` | 67 | 0 | 64 | 63 | 0 |
| `packages/desktop`, `packages/theme` | 0 | 0 | 0 | 0 | 0 |

`bun.lock` loses two lines (`@tanstack/solid-virtual` from `app`, `@solid-primitives/media` from `gui-plugins`).

Checks, before the cleanup and after it (bun 1.4.4):

| check | before | after |
| --- | --- | --- |
| typecheck app, ui, desktop, gui-plugins | clean | clean |
| `app` `test:unit` | 3200 pass | 3084 pass (the 116 removed tests belonged to deleted code) |
| `app` `test:browser` | not run | 361 pass |
| `ui` tests | 697 pass | 697 pass |
| `desktop` tests | 606 pass | 606 pass |
| `gui-plugins` tests | 2185 pass, 1 fail (`browser/electron-crash.test.ts`, `killed` vs `crashed`) | the same 1 fail, 2185 pass |
| `quiet-fidelity` `compare` (1440 wide, both themes, 456 boxes, run in the Lab) | all within 4px, worst 2.0px | identical delta table, worst 2.0px |
| `quiet-fidelity` `behavior` | 58 ok | 58 ok |

The comparison run skipped the image step of `compare.mjs` (the mockup PNGs need the canvas runtime that is not
committed); the boxes it measures do not depend on it. `bun run lint:changed` reports problems only in files this
branch did not touch (`providers/claude-agent-details.ts`, `providers/connect/dialog.tsx`,
`settings/providers/providers.tsx`, `memory/quiet/controller.ts`).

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
| `home/*` (`HomeOverview`, `ProjectLanding`, project onboarding) | `QuietHomeRedirect` shows it while no project exists (a first start). Quiet has no onboarding screen yet |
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

## i18n

Dictionaries: `packages/app/src/runtime/i18n/*.ts`, `packages/ui/src/i18n/*.ts` (about 60 locales each) and the per-plugin
dictionaries under `packages/gui-plugins/src/*/i18n/`. A key was removed from every locale file of its dictionary
when nothing in the repository refers to it any more (neither as a literal nor under a template prefix).

## Known limits

- **Narrow windows.** The Quiet shell used to switch off below 768px. The main window's minimum width is 420
  (`desktop/src/main/windows/index.ts`), so a window between 420 and 767px now gets the Quiet shell, whose sidebar is
  220 to 264px wide. The inspector cannot open there (`sideVisible` still needs `isDesktop()`). Not drawn or checked.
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

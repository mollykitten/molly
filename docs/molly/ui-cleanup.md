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

## Settings is Quiet only

Settings has six pages, all Quiet's own: Appearance, Models, **Providers**, Safety, Developer (Bench) and **About**. "More
settings" and the route to upstream's settings shell (`UpstreamSettingsScreen`, its tab strip, search, `navigation.tsx`) are
deleted, with every page and machine only they used. A link that names a page Settings no longer has (`/settings?tab=…`, a
plugin page, a project's settings) opens Appearance. The pop-out settings window is off (`canPopOut` is false): it drew
upstream's shell.

| Page | What it does | What it does not |
| --- | --- | --- |
| Providers (`quiet/settings/providers*.ts*`) | lists the connected providers and their accounts (key, environment variable, Claude Agent with who pays), disconnects an account, connects a provider with an API key (plus the plain text fields its form asks for), signs in through a browser or a device code with the same methods in the same order as the connect dialog (OpenAI: Sign in with ChatGPT, the two legacy Codex methods, then the key; the dialog hides none of them), with a welcome after a ChatGPT plan sign-in, and connects Claude Agent with one press (the `claude-login` method; it still needs `claude auth login` first). The sign-in is driven by the dialog's own `providers/connect/machine.ts` | OpenCode Zen, Go and Console providers are never listed. Command sign-ins, and forms that ask for numbers, switches or several choices, are counted in a note and not offered. A provider that is already connected cannot be given a second way to connect here |
| About (`quiet/settings/about-page.tsx`, `settings/about/*`) | Molly's name, the version, "based on OpenCode" and the license notices | kept on purpose: the MIT and other license texts are owed to their authors |

Every way into a page that is gone was removed with it, so no control leads nowhere: the "Server settings" button of the
server notice, "Project settings" in the session header menu and "Edit" in the home project menu, "More settings…" in the
Sessions list's Customize menu, the command "Open settings in a new window", and a failed server reconnect no longer opens
Servers (the notice says what is wrong and offers a retry). The command palette lists the six Settings pages by name
instead of searching the rows of the old pages. A saved route or old link to a removed page (`/settings?tab=general`)
opens Appearance and corrects the address.

Gone with the upstream pages, and not rebuilt (this includes renaming and pairing servers and editing or removing projects from the UI;
removing a project is possible only by editing the config files for 0.2): Preferences (language, interface mode, the Inbox layout, reduce motion for
non-Quiet routes), Notifications, LSP, Projects and per-project
settings (name, icon, startup script), Worktrees, Pairing, Browser, Experimental, the title model and the
per-model visibility list, and the search over all of it. Stored values for them stay in the settings store.

Shortcuts, and Extensions (MCP servers, plugins, skills), came back as Quiet pages: see `docs/molly/extensions.md`.

Servers came back too (`quiet/settings/servers*.ts*`): this computer and every contributed or HTTP server with its state,
sign-in, retry and removal, and what a plugin adds (SSH's "Add" and row actions). With several servers, the per-server
pages (Models, Providers, Extensions and the others that read one server) choose it in their header
(`quiet/settings/per-server.tsx`). Renaming a server and pairing are still not offered.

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
| `settings/surface.tsx`, `route.ts`, `model.tsx` (the settings store), `settings/providers/{accounts,account-actions}.ts`, `settings/servers/*` data modules, `runtime/plugin/extension-plugins.tsx` | the settings *store* and the routes are used by the whole app, the connect dialog (`providers/connect/`) shares the account code, and `extension-plugins.tsx` is the list the plugin-host component test renders. None of them draws a settings screen any more |
| `shell/titlebar/*` and the vertical tabs sidebar, `Titlebar` itself | the hidden `Titlebar` owns the tab state and tab commands; the routes without a Quiet screen (other Settings tabs, `connect`, `components`) show it |
| Experimental Inbox layout: `shell/titlebar/inbox.tsx` (+ its Lab pages), `tabLayout: "inbox"` in `settings/model.tsx` and General → Interface | it is a stored setting wired through the settings schema, navigation seeds and the titlebar; removing it is a settings migration, not a screen swap. It only draws on non-Quiet routes. Candidate for the Settings rewrite. `inbox-model.ts` and its machines stay in any case: Quiet navigation and the board read sessions through `createSessionInbox` |
| `servers/connect/*`, `Wordmark` and `Splash` (`@opencode/ui`) | the connect screen and error screens still use them |
| Embedded `oc-2` theme (`ui/src/theme/themes/oc-2.json`) | the machine's embedded default: it paints until Quiet has loaded, the static stylesheet carries its tokens, and `desktop/src/main/windows/defaults.ts` reads its background. Hidden from every list: Quiet is the only theme anyone can pick. Plugins can still register a theme through the SDK |
| `composer/*`, `composer/editor` fade rule | Quiet embeds the real composer; `quiet/composer.css` overrides the fade, and the upstream rule is the base of that override |
| `session/timeline/{interaction,follow,cursor,machine,model,turn-diffs,quote-highlight,quote-background,voice-delegation,...}` | the composer region and Quiet session still read them |
| `shell/titlebar/inbox-model.ts` family, `settings/{surface,route,row}.tsx` | used by Quiet navigation, the board and the kept settings |
| `Show agent` setting text ("defaults to Build agent") | wording, not a replaced screen; left for the copy pass |
| `session-ui` `message-part.css` | the remaining tool renderers (`session-ui/src/tools`) and the BTW panel still use 137 of its selectors, so only the components went, not the stylesheet |
| `plugin` SDK `mobile` and slot types, `packages/plugin-team` | off limits |

## Still upstream (and what became of it)

What a user of a shared DMG could still reach that upstream drew, found with `rg` over the routes, the error boundaries
and the empty states. Every row below now has a Quiet version, a Lab page in both themes (`quiet/notice.lab.tsx`) and a
check in the fidelity set (`quiet-fidelity/notices.mjs`: no sideways scroll at 1440 and at 420 wide, a title, a body and
a primary action, nothing past the window, and no text drawn over other text). Native Electron dialogs (the crash-recovery message box in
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
| 9 | Update and version screen | `ErrorPage` "Check for updates", `gui-plugins/src/updater/*`, the titlebar update ring | the desktop app checks for updates on launch and every six hours (Settings → About → Updates turns it off; Check now checks by hand). An update that finished downloading asks for a restart in a native dialog, once per version per launch, since the titlebar ring stays under the hidden titlebar; the crash page still has no button, and the plugin's own settings section shows only in the pop-out settings window |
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

Also done, at the request of the release session (the Settings session confirmed it had left these keys alone):

- **About** is "Molly by kitten.software", the version (still copyable) and one line, "Based on OpenCode (MIT license)",
  which opens the third-party notices dialog; that dialog now starts with OpenCode's `LICENSE` verbatim
  (`settings/about/notices/opencode-license.txt`, copyright line kept). The wordmark animation, the credits, the
  trademark, tagline and copyright lines, the website link and the contributors fetch are gone, with their strings in
  every locale and their CSS.
- **Settings copy** that named OpenCode as the app (`settings.general.row.*`, the scrolling and keep-running rows,
  `settings.workspaces.empty.description`, `project.settings.*`) says Molly. The Help and feedback links in Settings and
  the titlebar open Molly's issue tracker; the "Add skills" links to opencode.ai docs are removed.

Left, and who owns it:

- **Appearance's "Learn more"** link (`settings/appearance/appearance.tsx:119`, `opencode.ai/docs/themes`) and the theme
  list name `OpenCode` (`ui/src/theme/context.tsx`): the themes session's.
- **Provider and service copy** that is about OpenCode the service, not the app: `provider.connect.console.*`,
  `usage.*` (Go, Console), `dialog.provider.opencode*`, `command.provider.connect.description`; and the links
  `opencode.ai/go` and `opencode.ai/console` in `session/usage-exceeded-dialogs.tsx`, `session/composer/free-limit-panel.tsx`,
  `session/composer/go-limit-tray.tsx`, `providers/connect/dialog.tsx`.
- **Packaging identity** (`desktop/package.json` author `OpenCode` / `hello@opencode.ai` / homepage `opencode.ai`,
  `ai.opencode.desktop` app ids and `opencode-desktop-*` artifact names in `desktop/electron-builder.config.ts`): the
  release session's.
- **Tips** with `utm_source=opencode-desktop` links to a Chrome store page and `anoma.ly` (`app/src/tips/model.ts`): see
  "Outbound to upstream".

## Outbound to upstream

What the desktop app or its local server sends to opencode.ai or other upstream services, or downloads from them. Found
by a read-only audit of the working tree (app, desktop, ui, gui-plugins, plugin, core, server, cli); **flagged, not
changed**, except the two rows marked "removed here" and what the "Privacy defaults" section below changed. Paths are
relative to `packages/`. The release session needs this before Molly is shared. What was not checked is at the end.

### Automatically, with no action from the user

| # | `file:line` | To | What goes | Off by |
| --- | --- | --- | --- | --- |
| A1 | `core/src/models-dev.ts:762,919,1052`, `cli/src/server-process.ts:117-121` | `https://models.opencode.ai/experimental/v2.0/api.json` (the default source; the 10 MB catalog in `core/src/models-dev/snapshot.txt` is read first) | GET with `User-Agent: opencode/<channel>/<version>/desktop`, `If-None-Match`; IP and version are visible. At start, then every 5 minutes | `OPENCODE_DISABLE_MODELS_FETCH=1`; Molly does not set it. `OPENCODE_MODELS_URL` / `OPENCODE_MODELS_PATH` move the source |
| A2 | `gui-plugins/src/updater/whats-new.tsx:8,60`, `updater/renderer.tsx:132-200` | `https://opencode.ai/changelog.json`, and the images and videos it names (any host) | a plain GET, once after the app's version changes (not on the first run) | the `general.releaseNotes` setting; no flag |
| A3 | `session-ui/src/components/markdown.tsx:658` | `https://www.google.com/s2/favicons?domain=<host>` (Google) | the host of every external link in a rendered message, and the IP | nothing |
| A4 | `core/src/session/model-request.ts:325-335`, `core/src/plugin/provider/attribution.ts:6-60` | the chosen provider's host; for Zen and Go `https://opencode.ai/inference/<vendor>/…` | `x-opencode-session-id`, `-parent-session-id`, `-project` (a hash of the origin remote), `-client`, `x-session-affinity`, `User-Agent: opencode/…`; for OpenRouter, Kilo, ZenMux, NVIDIA, Cerebras and LLMGateway also `HTTP-Referer: https://opencode.ai/` and `X-Title: opencode` | by the choice of provider only |
| A5 | `ui/src/data-display/project-avatar/project-avatar.tsx:71-83` | `https://opencode.ai/favicon.svg` | an image request, only for a clone of anomalyco/opencode itself | nothing; other projects do not trigger it |
| — | `desktop/src/renderer/platform/notifications.ts`, `app/src/runtime/platform/web.ts` | `https://opencode.ai/favicon-96x96-v3.png` as the notification icon | an image request per notification | **removed here**: no icon argument |

### On a user's action

| # | `file:line` | To | What goes | When, and off by |
| --- | --- | --- | --- | --- |
| B1 | `core/src/plugin/provider/opencode.ts:481-486`, `core/src/model.ts:100,232,344-350` | Zen and Go: `https://opencode.ai/inference/…` | the whole prompt, context and attachments, plus A4's headers. Without a key the `opencode` provider switches itself on with `apiKey: "public"` and its free models lead the list (`PREFERRED_FREE`, `big-pickle` first) | when a message is sent with such a model. The client no longer selects it (see row 5 above), but the server still offers it. `OPENCODE_DISABLE_FREE_MODELS=1` removes the free models and the public key; Molly does not set it |
| B2 | `core/src/plugin/provider/opencode.ts:117-150,255-290,393-440`, `core/src/console-access.ts:7` | `https://opencode.ai/console/auth/device/*`, `/api/v2/config`, `/instructions`, `/skills` | device login, the access token in `Authorization`, `x-org-id`; what comes back (config, instructions, skills of the workspace) is written to disk and reaches the agent's prompts | after "OpenCode Console" is connected in the providers dialog (`app/src/providers/connect/dialog.tsx:270,1044,1429`); then it polls. Do not connect it |
| B3 | `core/src/usage-limits.ts:44,107` | `https://opencode.ai/console/api/policies/current-budgets`, Go usage | the Console bearer token, the workspace id | when the limits panel opens with Console connected |
| B4 | `core/src/plugin/provider/opencode-artifacts.ts:185`, `opencode-watches.ts:691` | `opencode.ai/console/api/…` | artifact files and comments (this is the replacement for "share"); watches only behind the `console_watches` flag | when the agent publishes an artifact and Console allows it. There is no classic session share in `core/src` or `server/src` |
| B5 | `app/src/settings/about/contributors.ts:16`, `about.tsx:52-54` | `https://api.github.com/repos/anomalyco/opencode/contributors` | IP and user agent | **removed here**: About no longer fetches it |
| B6 | links, no data sent (the system browser opens): `app/src/settings/general/general.tsx:410`, `shell/titlebar/titlebar.tsx:961`, `settings/about/about.tsx`, `settings/appearance/appearance.tsx:119`, `settings/providers/extensions.tsx:387`, `settings/workspaces/project-extensions.tsx:512`, `settings/providers/console-extensions.ts:6`, `session/composer/free-limit-panel.tsx:13`, `session/composer/go-limit-tray.tsx:34`, `session/usage-exceeded-dialogs.tsx:19` | opencode.ai (`/docs`, `/console`, `/go`, `/desktop-feedback`), github.com/anomalyco/opencode | nothing | on a click. Replaced here: the Help menu, the Home help link, the Settings and titlebar feedback links, About, the "Add skills" links. Left: `appearance.tsx` (themes session) and the Go and Console links |
| B7 | `app/src/tips/model.ts:71,84` | the Chrome Web Store, `https://anoma.ly/hex/?utm_source=opencode-desktop&utm_campaign=tip-hex` | utm marks in the URL | on a click on a tip; the tip itself shows on a timer |
| B9 | `cli/src/commands/handlers/default.ts:76-95`, `cli/src/services/updater.ts:324,542-543,608-616` | `https://opencode.ai/update/api/<channel>/<artifact>/{npm,homebrew}`, `curl https://opencode.ai/v2/install` | the current version and channel. **Downloads and runs** a new CLI (a bash installer, `bun install --global --trust`) | every 10 minutes while the user keeps the TUI of an installed `opencode` open; not the desktop service. `OPENCODE_DISABLE_AUTOUPDATE=1`; Molly sets it only in its own processes (`desktop/src/shared/molly-identity.ts:59`) |
| B10 | `gui-plugins/src/ssh/molly-remote.ts`, `desktop/src/main/service/remote-cli-manifest.ts` | the Molly release on `github.com`, named by `remote-cli.json` in the app; the fallback uploads the archive over ssh | version and platform. **Downloads and runs on the remote machine** Molly's own CLI, after checking the sha256 the app ships (see `ssh.md`). Upstream's npm install is no longer reachable from SSH | when an SSH machine is added; no flag |
| B11 | `gui-plugins/src/wsl/remote-cli.ts:46`, `wsl/runtime.ts:51` | `curl … raw.githubusercontent.com/anomalyco/opencode/v2/install \| bash` inside WSL | **Downloads and runs**, no signature check. Windows only | when WSL is set up |
| B12 | `core/src/mcp/oauth.ts:37,622` | `https://opencode.ai/oauth/opencode/client.json` as the OAuth `client_id` | the URL goes to the user's MCP server, which fetches the document itself | on an OAuth sign-in to an MCP server |
| B13 | `core/src/push/list.ts:84`, `push/sender.ts:156-185` | `https://opencode-notify-relay.anomalyco.workers.dev`, `https://notify.dev.opencode.ai` | a sealed box with the session notification | only when a phone is paired and pushes are on; the defaults stay in the relay list even with `OPENCODE_EXPERIMENTAL_PUSH_RELAYS` |
| B14 | `core/src/ripgrep/binary.ts:132-150` | `github.com/BurntSushi/ripgrep/releases` (not upstream) | an asset request; **downloads and runs** `rg`, SHA-256 pinned | on the first grep if `rg` is not in PATH |
| B15 | `core/src/formatter/builtins.ts:85-113`, `util/src/npm.ts:483-527` | the npm registry | a package name; **downloads and runs** prettier, oxfmt or biome | when the project's `package.json` names one and a format runs (default on or off: not checked) |
| B16 | `core/src/plugin/module.ts:108-113`, `plugin/supervisor.ts:203`, `provider.ts:221` | the npm registry | **downloads and runs** npm plugins and provider packages | only what the user writes in config (`plugin`, `provider.npm`) |
| B17 | `core/src/skill/discovery.ts:78-170` | URLs in the config's `skills.urls` | GET of skill files (instructions, not code) | only if the user sets them |
| B18 | `gui-plugins/src/browser/profile/install.ts:23-50`, `extensions.ts:249-255` | Google and Microsoft extension stores | the extension id and the Chromium version. **Downloads and runs** a browser extension in the pane's profile | when an extension is installed in the browser pane |
| B19 | `gui-plugins/src/browser/github-pr.ts:139`, `address.ts:4,20` | `api.github.com/repos/<owner>/<repo>/pulls/<n>`, `google.com/search?q=` | the PR coordinates; the search typed in the address bar | when a GitHub PR opens in a tab; when a search is typed |
| B20 | `core/src/tool/plugin/webfetch.ts:58`, `core/src/plugin/websearch/*.ts`, `core/src/plugin/skill/opencode.md`, `report.md` | the URL the agent chose; `mcp.exa.ai`, `mcp.firecrawl.dev`, `search.parallel.ai`, `api.tavily.com`, `agent.tinyfish.ai`; `opencode.ai/docs`; `gh issue … --repo anomalyco/opencode` | the search query, a user agent naming `+https://opencode.ai`. The built-in `opencode` and `report` skills tell the agent to read upstream's docs; `report` files an issue only after the user agrees | when the agent calls the tool; whether web search asks first: not checked |

### Privacy defaults (the `privacy-defaults` branch)

What became of each row above, for the packaged app. One switch carries most of it: the app sets `OPENCODE_BRAND=molly`
(and `OPENCODE_DISABLE_FREE_MODELS=1`) for the server it starts, in `mollyServiceEnv`
(`desktop/src/shared/molly-identity.ts`). Without `OPENCODE_BRAND`, every changed core path behaves as upstream's, so an
installed OpenCode, an unpackaged dev run and `bun test` keep upstream's behavior unless a test sets it. The core edits
are marked `molly:` and live next to `core/src/plugin/molly/brand.ts`.

| Row | Status | What changed |
| --- | --- | --- |
| A1 | **kept, renamed** | The models catalog fetch stays. Its `User-Agent` is now `molly/<version>` (`App.useragent`, which every outgoing request shares). `models.opencode.ai` still sees the IP and the server's version, and the 5-minute poll. `OPENCODE_DISABLE_MODELS_FETCH=1` still turns it off; Molly does not set it, because the bundled snapshot is 10 MB stale. |
| A2 | **removed** | What's New no longer fetches `opencode.ai/changelog.json`. It reads `gui-plugins/src/updater/release-notes.json`, bundled at build time, in the same changelog format. The file is `[]` now, so the panel has nothing to show and does not open: it is effectively off until a release adds entries to the file by hand (no build step writes it). (`whats-new-notes.ts` holds the reading, `whats-new.tsx` only the dialog.) |
| A3 | **off** | `session-ui/src/components/markdown.tsx`: `remoteFavicons = false`. External links keep the local globe mark and no request goes to Google. Opt-in in Settings was not built: nothing asks for it yet. |
| A4 | **changed** | `core/src/plugin/molly/brand.ts` decides the headers. No `x-opencode-project`, ever. The session **headers** (`x-opencode-session-id`, `-parent-session-id`, `x-session-affinity`, `X-Session-Id`, `x-parent-session-id`, `x-opencode-session`, `x-opencode-client`) only go to Zen and Go (`opencode`, `opencode-go`); Fireworks gets `x-session-affinity` (it routes its prompt cache by it); the Claude Code provider reads `x-opencode-session-id` in-process; every other provider's request headers are only `User-Agent`. **Not changed:** the cache affinity the AI layer derives from the session id still travels where a provider's protocol uses it: as `prompt_cache_key` in the body (OpenAI and compatible APIs), `x-grok-conv-id` (xAI), `x-session-affinity` (Vercel's gateway). That is the caching the brief keeps; it carries the session's (or its root's) id, never the project. The allowlist is built from the commit titles that added the headers (#20744, #31511: "proxy cache routing affinity"), not from each provider's docs: Fireworks is the one known to read a header; any other provider that does would lose cache routing, not function. OpenRouter, Kilo, ZenMux, NVIDIA and LLMGateway get `HTTP-Referer: https://kitten.software/molly` and `X-Title: Molly`; NVIDIA's `X-BILLING-INVOKE-ORIGIN` is `Molly`, Cerebras's `X-Cerebras-3rd-Party-Integration` and LLMGateway's `X-Source` are `molly`. A call that belongs to no session (`generate`) sends its `x-opencode-session` only to the gateway. **Trace headers:** Effect's HTTP client adds `traceparent` and `b3` to a request made inside a span. While `OPENCODE_BRAND=molly` they are off for every model request (`effect/app-node-platform.ts`, `withoutTracePropagation`, the outermost layer of `requestExecutor`, so the client-certificate path is covered too) and for the shared `httpClient` node (`util/src/effect/app-node-platform.ts`: the models catalog, usage limits, provider model lists, well-known files, the push relay), per request. The spans stay, only the headers go. `core/test/effect/trace-propagation.test.ts` builds the real `requestExecutor` and `httpClient` nodes and reads the headers at the fetch. |
| A5 | unchanged | Only the avatar of a clone of `anomalyco/opencode` itself requests `opencode.ai/favicon.svg`. No other project triggers it, so it was left. |
| B1 | **off** | `OPENCODE_DISABLE_FREE_MODELS=1`: no free Zen models, no public key, no auto-enabled `opencode` provider. A user can still connect Zen with their own API key, and the row says "OpenCode Zen" (`provider.connect.opencode.name`, the integration name, the key field's label). |
| B2, B3, B4 | **off** | Under `OPENCODE_BRAND` the `opencode` integration has no "OpenCode account" (device sign-in) method, only the API key. A saved Zen API key used to make the same Console requests as a sign-in (config, instructions and skills, polled every 5 minutes; artifact publishing follows the config), so `load()` returns early under `OPENCODE_BRAND`: the key only authenticates model calls. Nothing else starts the Console flow, so no device login, access token, workspace config, instructions or skills, no budgets and no artifact publishing to `opencode.ai/console`. The code path stays (`plugin/provider/opencode.ts`), gated by `MollyBrand.active()`. The dialog follows the server's method list, so it shows the key step only. |
| B5 | removed earlier | |
| B6 | **partly** | The Appearance link is gone: that page was deleted earlier. The extension links (`console-extensions.ts`, `extensions.tsx`, `project-extensions.tsx`) went with the settings pages they sat on. Left: "Open Console" on the Zen key screen (the user chose Zen and needs a key from there), and the Go and free-limit panels (`free-limit-panel.tsx`, `go-limit-tray.tsx`, `usage-exceeded-dialogs.tsx`), reachable only after a Zen limit error. All are links, opened on a click. |
| B7 | **removed** | `app/src/tips/model.ts` has no tips: both upstream tips (Chrome Web Store, `anoma.ly`, with `utm_source=opencode-desktop`) are gone, and so is the probe for the Hex app. None of the two was about Molly. The `tips.browse.*` and `tips.hex.*` strings stay in the dictionaries, unused. |
| B9 | off | Unchanged: `OPENCODE_DISABLE_AUTOUPDATE=1` in Molly's processes. |
| B10 | **kept** | SSH is on (`gui-plugins/src/molly-gates.ts`, `sshRemote = true`). It installs Molly's own CLI from Molly's release into `~/.molly/remote/<version>` and verifies its sha256 before unpacking; see `ssh.md`. |
| B11 | **hidden** | The WSL built-in has no window entry and no main entry (`gui-plugins/src/molly-gates.ts`, `wslRemote = false`; its id stays reserved). It downloads and runs upstream's `opencode` CLI: Molly's version equals upstream's, so what ran there would not be a Molly build, and `curl … \| bash` has no signature check. Back on when Molly can install its own CLI there. |
| B12 | unchanged | The MCP OAuth `client_id` URL on `opencode.ai`. It matters only when a user signs in to an MCP server; deferred. |
| B13 | **off** | `PushList.relays` (the two upstream relays) are not allowed under `OPENCODE_BRAND`; only relays the owner adds (`experimental.push.relays`, `OPENCODE_EXPERIMENTAL_PUSH_RELAYS`) are. No phone can register by default. The desktop has no push screen: the phone registers through the API from its own app, which Molly does not have. With push gone, the "Pair device" plugin has nothing to pair, so it is hidden too (see B21). |
| B14–B20 | unchanged | |
| **B21** (new) | **hidden** | **Remote access.** The pairing plugin (`gui-plugins/src/pairing`) and `opencode service set remote true` open an end-to-end encrypted tunnel through OpenTunnel (`@opentunnel/client`, `cli/src/services/remote-tunnel.ts`): the service becomes reachable at `https://<random route>.<tunnel hostname>`. It needed the user to turn it on, but it is a third-party tunnel, and its copy says "scan with the OpenCode app". Found while checking B13; hidden like WSL (`molly-gates.ts`, `remoteAccess = false`), which also hides its "Keep screen active" switch. The CLI command `opencode service set remote true` still exists. |
| — | kept | **Copilot keeps the upstream client identity.** GitHub Copilot's sign-in and chat depend on the client identification, which could not be tested without paid calls, so `provider/github-copilot.ts` uses `App.upstreamUseragent` (`opencode/<channel>/<version>/<name>`) and its own editor headers exactly as before, and the session request carries that User-Agent for it (`MollyBrand.keepsUpstreamIdentity`). |
| — | left | Provider identity that is part of a sign-in or quota check, and could not be tested without paid calls or accounts: ChatGPT's `originator: "opencode"` and agent name `OpenCode` (`provider/openai.ts`, `chatgpt.ts`), xAI's `referrer: "opencode"` (`provider/xai.ts`), and the Google AI plan's `User-Agent: opencode/<semver>` (`provider/google-ai-plan.ts`, "Google attributes traffic by a plain <harness>/<semver>"). They still say OpenCode. Neither `molly/<version>` against Copilot, Zen, Console and the Google plan, nor the NVIDIA and Cerebras partner values (`Molly`, `molly`; unregistered with them) was exercised. The Claude Code provider's internal `x-opencode-claude-agent-*` headers never leave the process. |

The packaged app sets `OPENCODE_BRAND` only when packaged (`applyMollyServiceEnv`), so `bun run dev` shows upstream's behavior. The server is spawned detached with `{ ...process.env, ...}` (`client/src/service-contender.ts`), after `applyMollyServiceEnv()`, so it inherits both variables; a service that outlives the app keeps the environment it started with, so the settings are folded into the version it registers: the server registers `<CLI version>+brand-molly.disable-free-models-1` (`client/src/service-env.ts`, `cli/src/services/service-registration.ts`) and the app, and its start-up probe, expect the same (`desktop/src/main/service/cli-version.ts`). A service from an older build registers the plain version, does not match, and `Service.ensure` replaces it with the new environment on the next start. The suffix is stripped where the version names a staged CLI on disk. The version in `molly/<version>` is the server's, the same one the old string carried.

### Only in dev, beta, CI or the build

| # | `file:line` | What | Note |
| --- | --- | --- | --- |
| C1 | `desktop/src/renderer/startup/sentry.ts:8-13` | Sentry events to the DSN in `VITE_SENTRY_DSN` | no DSN in the repo: it reports only if one is set at build time. Breadcrumbs are off; on `prod` the global handlers are off too |
| C2 | `app/src/app.tsx:66,89-90` | `captureException` from the error boundary on `local`, `dev` and `beta` | the same DSN |
| C3 | `app/vite.config.ts:9-24` | Sentry source-map upload | only with `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` |
| C4 | `../.github/workflows/release.yml:365-367` (repo root) | `VITE_SENTRY_DSN: vars.WEB_SENTRY_DSN` into the desktop bundle | upstream's workflow: do not use it as it is |
| C5 | `desktop/script/build.ts:28-30`, `script/utils.ts:12-20,86-92` | `bun install @opencode/cli-<os>-<cpu>@dev` or `@beta` from npm: **upstream's CLI is embedded instead of Molly's** | when `OPENCODE_CHANNEL` is unset (default `dev`) and `packages/cli/dist` is missing. A `prod` build without `cli/dist` fails. Always build with `OPENCODE_CHANNEL=prod` and a built `cli/dist` |
| C6 | `gui-plugins/src/ssh/remote-cli.ts` (removed) | upstream's beta CLI on npm | gone: SSH installs the version in Molly's manifest |
| C7 | `desktop/script/copy-metainfo.ts:37-43` | anomalyco and opencode.ai URLs in the Linux metainfo | strings in a file, Linux only |
| C8 | `ai/script/recording-cost-report.ts:5` | `https://models.opencode.ai/api.json` | a developer script |

### Checked and clean

- **Electron auto-update**: `desktop/electron-builder.config.ts:207` sets `publish: null`, so no `app-update.yml` is written and `gui-plugins/src/updater/main.ts:34` never starts the updater; no `setFeedURL`. The web updater is for the PWA.
- **Crash reporter**: `desktop/src/main/native/logging.ts:262` `crashReporter.start({ uploadToServer: false })`; the debug archive goes to Downloads and nowhere else.
- **Telemetry**: no OpenTelemetry, PostHog, analytics or similar in core, server, cli, desktop, gui-plugins or plugin.
- **Session share**: nothing in `core/src` or `server/src` sends a session to opencode.ai; `share` and `enterprise.url` are config fields with no reader (`core/src/config/normalize.ts:228-229`). Publishing is B4.
- **Molly's own plugins** (`core/src/plugin/molly/*`, `plugin-team`, the pairing, team, memory, goal, review, inspector and design GUI plugins): no HTTP calls.
- **Content-Security-Policy**: none found in `desktop/src/main/windows/` or `desktop/src/renderer/index.html`, so the renderer limits no network itself.

### Not checked

Whether formatting is on by default (B15) and whether web search asks first (B20); which model Molly's routing picks on a fresh install (B1, `core/src/plugin/molly/routing.ts`); Google Fonts in the design preview's CSP (`plugin-design/canvas/viewer/frames.js:49-50`); downloads the build itself makes (electron-builder); URLs in the other locales' dictionaries; the TUI (`packages/tui` fetches tree-sitter queries from `raw.githubusercontent.com`) and `cli-rs`, needed only by an installed CLI; `packages/data` (the opencode.ai/data site, not in the app).

## i18n

Dictionaries: `packages/app/src/runtime/i18n/*.ts`, `packages/ui/src/i18n/*.ts` (about 60 locales each) and the per-plugin
dictionaries under `packages/gui-plugins/src/*/i18n/`. A key was removed from every locale file of its dictionary
when nothing in the repository refers to it any more (neither as a literal nor under a template prefix).

## Known limits

- **Narrow windows.** The main window's minimum width is 420 (`desktop/src/main/windows/index.ts`). Below 768px the
  Quiet shell turns its wide navigation and its aside into sheets, and the session's inspector opens as a sheet. Checked
  at 420px (see "Still upstream", row 6). The Kanban board, Design mode and the Memory history were not opened at that
  width.
- **Stored themes.** A theme chosen before the cleanup (any id but `quiet`) no longer exists, and the provider now starts on Quiet instead of the embedded `oc-2`. The `quiet-fidelity/real.mjs` check for that case was written and not run (it needs a debug-channel app).
- **`quiet-fidelity/real.mjs`** was edited and not run: it needs a debug-channel app. The Lab harness (`compare`, `behavior`) was run.

## Still upstream: Settings

Settings has no upstream screen left (see "Settings is Quiet only"). What remains of its code is data: the store, the
routes, and the account helpers the connect dialog uses.

| Upstream piece | How it is reached | Notes |
| --- | --- | --- |
| Experimental Inbox sidebar: `tabLayout: "inbox"` in `settings/model.tsx` | no page sets it now (Preferences is gone), so only a stored value reaches it | a stored setting kept in the schema |
| The connect dialog (`providers/connect/`) | the composer's "connect a model" paths and the model picker | a dialog, not a screen; it still lists Zen, "Recommended" and the Go plan as upstream wrote it. Providers (Settings) is the way in that never shows them |

## Not removed, for a decision

- **`session-ui` timeline renderer: done** in the sweep branch (36 files, the Lab pages, specs and stylesheets that went with them, 30 `ui` i18n keys).

- **Playwright e2e and perf specs that read the old session DOM** and were not run here (no baseline, and the default
  theme has been Quiet since #10, so they were already off the shipped UI): `e2e/stability/*`,
  `e2e/regression/{session-timeline-*,timeline-history,session-summary,session-queue,session-panel-scrollbar,
  subagent-child-navigation,mobile-timeline-scroll,mobile-plugins,mobile-plugin-drawers,mobile-model-pickers,
  patch-sticky-header,shell-panel-spacing}.spec.ts`, `e2e/utils/{timeline,waits,workspace}.ts`,
  `component-tests/{timeline-detail,focus-ring}.spec.ts`, `perf/{navigation,tabs,send}.bench.ts`. Only the specs and
  benches whose selectors are gone from the code were deleted (`session-header`, `timeline-stream`, `timeline-geometry`,
  `timeline-cache`, `mobile-session`, `mobile-session-options`, `perf/timeline`, `perf/stream`).
- **The experimental Inbox layout** (see "Kept").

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

## Sweep (follow-up branch)

Lines against `origin/molly-base` after #23 (`git diff --numstat`; 261 files, +82 / -23,895):

| package | removed | added | files |
| --- | --- | --- | --- |
| `packages/session-ui` | 16,817 | 0 | 71 |
| `packages/ui` | 5,070 | 48 | 116 |
| `packages/app` | 1,953 | 13 | 73 |
| `packages/desktop`, `packages/gui-plugins`, `packages/theme` | 0 | 0 | 0 |

What it removed: the 36 unreachable `session-ui` timeline files with their stylesheets, exports, tests, Lab pages and
component specs (`message-part.css` stays, see "Kept"); 46 bundled themes and the swatch module that only the theme
picker used; the theme picker and the colour-scheme row of upstream's Appearance page; 30 + 10 i18n keys in every
locale. `bun.lock` and no `package.json` changed: no dependency became unused.

Checks: typecheck of `app`, `ui`, `desktop`, `gui-plugins` and `session-ui` clean; root `bun run check` exit 0;
`app` 3,068 tests pass (was 3,084; the theme picker's machine test went), `ui` 647 (was 697: the swatch tests and the
timeline-renderer tests went, one test for the stored-theme rule came), `session-ui` 618, `desktop` 606, `gui-plugins`
2,185 with the same one known failure; `quiet-fidelity` compare in the Lab: delta table identical to the one before
#23, worst 2.0px; `behavior` 58 ok. No packaged build: the Lab frame forces Quiet, and what changed outside it is the
startup rule for a stale stored theme, which is unit-tested.

## Appearance (follow-up branch)

Fonts (UI, code, terminal), the zoom level and reduced motion moved into molly's Appearance
(`quiet/settings/interface.tsx`, under the ambient plugin's Quiet block, as rows of the Safety kind), writing the same
settings upstream's page wrote. Upstream's Appearance page (`settings/appearance/`) is gone, and so is its tab in the
pop-out settings window, which now opens Preferences for `appearance` as it does for Safety and Bench. The embedded
`oc-2` theme stays as the invisible fallback. The Lab state `quiet-appearance--appearance-with-interface` shows the
whole page; the fidelity state `quiet-appearance--appearance` is unchanged.

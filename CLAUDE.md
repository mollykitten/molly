# molly

molly is a desktop agent harness. It is a full fork of [OpenCode](https://github.com/anomalyco/opencode) (MIT, formerly `sst/opencode`): both the server and the desktop app. The repository is public (`mollykitten/molly`, default branch `molly-base`). It is a standalone repo, not a GitHub fork: it was private while it was set up, and a fork of a public repo cannot be private.

## Goals

1. Claude-like system prompts.
2. Self-learning.
3. Mixture of Agents mode: a "brain" agent plus roles `scout`, `researcher`, `implementer`, `verifier`, `code-reviewer` and an advisor backed by Kimi.
4. Later: a native UI in the "Тишина" ("Silence") style.

**English first.** Code, comments, commit messages, documentation, prompts and UI strings are all in English from day one. Russian arrives later through i18n, so never hardcode user-visible strings; follow the i18n rules in `packages/desktop/AGENTS.md`.

**Not rebranded yet.** Package names (`@opencode/*`), the `opencode` binary, app identifiers and URLs are still upstream's. Do not rename them until the rebranding step is planned; it would make every upstream merge painful.

**Package scope.** A package that exists in upstream keeps its `@opencode/*` name (imports stay conflict-free on a merge). A package that exists only in molly is named `@molly/*` and is `"private": true`: `@molly/quiet-kit`, `@molly/plugin-team`, `@molly/plugin-design`, `@molly/plugin-learn` (`packages/plugin-molly-learn`) and `@molly/plugin-sandbox` (`packages/plugins/molly-sandbox`). Only the package name changed, folders keep their names. Check "is it in upstream" with `git cat-file -e upstream/dev:packages/<dir>/package.json`, not by the name. Plugins are registered by their id (`molly.learn`, `molly.sandbox`, ...) in `packages/core/src/plugin/internal.ts`, never by package name.

## Repository layout (essentials)

Bun workspace monorepo (`packages/*`, `packages/plugins/*`, `packages/data/*`, `services/*`), TypeScript on [Effect](https://effect.website).

- `packages/schema`: shared wire and storage contracts
- `packages/core`: domain behavior and persistence (sessions, agents, tools, providers)
- `packages/protocol`: public HTTP API definitions (`HttpApi` groups, e.g. `groups/server.ts`)
- `packages/server`: HTTP server and runtime composition
- `packages/client`: generated TypeScript client (never edit by hand; run `bun run generate` in `packages/client` after changing Protocol or Server API)
- `packages/cli`: CLI entrypoint, service lifecycle, binary build (`script/build.ts`)
- `packages/tui`: terminal UI
- `packages/app`: shared web UI (Solid); `packages/ui`, `packages/session-ui`, `packages/theme`: UI building blocks
- `packages/desktop`: Electron desktop app
- `packages/plugin`, `packages/gui-plugins`: plugin API and built-in GUI plugins
- `packages/cli-rs`: Rust CLI work
- Dependency direction: Schema → Core and Protocol → Server. Client may depend on Schema and Protocol, never on Core or Server.

Upstream's own rules live in `AGENTS.md` (style guide, testing, session core, plugin loading) and in nearby per-package `AGENTS.md` files. They still apply to molly code unless this file says otherwise.

## Build, run, test

Verified on macOS arm64, 2026-12-02. Commands run from the repository root unless stated.

### Toolchain

- `package.json` pins `packageManager: bun@1.4.4`, and the CLI build and the husky `pre-push` hook **fail on any bun older than `^1.4.4`**. `bun install` itself works on 1.3.9 but rewrites `bun.lock`; don't commit that.
- Without touching the global bun, an isolated 1.4.4 works fine:
  `mkdir -p ~/.local/share/bun-1.4.4 && cd ~/.local/share/bun-1.4.4 && npm init -y && npm i bun@1.4.4`, then `export PATH=~/.local/share/bun-1.4.4/node_modules/.bin:$PATH`. (Or just `bun upgrade`, not tried.)
- Node is also needed (the desktop dev script spawns `node`).

### Install

```bash
bun install --frozen-lockfile   # leaves bun.lock untouched; also runs husky and fix-node-pty
```

### Server / CLI binary

```bash
cd packages/cli
bun run build --single --skip-install   # host-target binary, a few minutes
# -> packages/cli/dist/cli-darwin-arm64/bin/opencode
```

`--skip-install` matters: without it the build runs `bun install --os="*" --cpu="*" --libc="*" ...` and mutates `node_modules` for all platforms.

Run the built server:

```bash
packages/cli/dist/cli-darwin-arm64/bin/opencode serve --hostname 127.0.0.1 --port 14096
```

It prints `server listening on http://127.0.0.1:14096` and a one-time `server password ...` line. Auth is HTTP Basic with user `opencode` and that password:

```bash
curl -u "opencode:$PASSWORD" http://127.0.0.1:14096/api/info   # 200, JSON with version, pid, urls
```

Without credentials the same request returns 401 `UnauthorizedError`, which also proves the server is up. `GET /api/info` is defined in `packages/protocol/src/groups/server.ts`.

From source instead of the binary (documented upstream, not run here): `bun dev serve --port 4096` (also `bun dev [directory]` for the TUI).

### Desktop app (Electron)

```bash
bun run dev:desktop      # = bun --cwd packages/desktop dev -> script/dev.ts -> electron-vite dev
```

Verified: the first run downloads Electron, builds an "OpenCode Dev" app bundle under `packages/desktop/node_modules/.cache/opencode-dev/`, opens a window titled "OpenCode" (renderer at `http://localhost:5173`), and starts its own background service on port 3084 (`bun run --cwd packages/cli ... serve --service`). Closing the window or killing electron-vite does **not** stop that service; kill it separately.

Packaging (not run): `cd packages/desktop && bun run build && bun run pack`, see `packages/desktop/README.md` for `OPENCODE_CHANNEL`, `OPENCODE_VERSION`, `OPENCODE_TARGET`.

### Keep dev runs isolated from the installed OpenCode

The developer machine may have the real OpenCode installed (`/Applications/OpenCode.app`, config in `~/.config/opencode/`). Never touch either. Run development builds with private directories:

```bash
ISO=$(mktemp -d)
mkdir -p $ISO/{config,data,state,cache,userdata}
XDG_CONFIG_HOME=$ISO/config XDG_DATA_HOME=$ISO/data XDG_STATE_HOME=$ISO/state XDG_CACHE_HOME=$ISO/cache \
OPENCODE_CONFIG_DIR=$ISO/config/opencode OPENCODE_DISABLE_AUTOUPDATE=1 \
OPENCODE_DESKTOP_USER_DATA=$ISO/userdata OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT=19222 \
  bun run dev:desktop
```

`OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT` exposes CDP at `http://127.0.0.1:19222/json` (a cheap "did the window load" check). For the server alone, drop the `OPENCODE_DESKTOP_*` variables.

### Test and typecheck

Tests cannot run from the root (`bun run test` there exits 1 by design). Run from the package:

```bash
cd packages/schema
bun run test      # verified: 99 pass, 0 fail
bun typecheck     # verified: no type errors
```

Other packages follow the same pattern (`packages/core`, `packages/server` have their own `test` and `typecheck`). `packages/quiet-kit` has its own too (`bun run test`: the kit's logic, the guard and `discipline.test.ts`, which scans the screens of `app` and `gui-plugins`).

In `packages/core` always use `bun run test` (it runs `script/test.ts`), never a bare `bun test`. The script gives the tests an isolated home and sets `MOLLY_FLAG_DEFAULTS=0` and `MOLLY_JUDGE=off`, because upstream's tests assume release flag defaults and no judge calls. A bare `bun test` fails 30 tests (28 in `session-runner`, one each in `plugin/internal-flag` and `plugin/team`) that pass under the script. With `bun 1.4.4`: `bun run test` in `packages/core` is 8598 pass, 0 fail; `packages/gui-plugins` (`bun run test`) has one known failure on macOS 27 that also fails on upstream: `src/browser/electron-crash.test.ts` expects Electron's `render-process-gone` reason `crashed` for `forcefullyCrashRenderer()` and gets `killed`. Full lint plus typecheck from the root is `bun run check`, and GUI package changes also need `bun run lint:changed`.

### Pre-push hook

`.husky/pre-push` checks the bun version and then runs `bun run check` for the whole repo, so a push is slow. Make sure bun 1.4.4 is first on `PATH` when pushing.

## UI

Every Quiet ("Тишина") screen is built from the kit, the `@molly/quiet-kit` package (`packages/quiet-kit/`, sources in `src/`), and from nothing else: Settings, onboarding, the session transcript, the sidebar, the board, automations, the git chip, the place popover, notices, and the screens Quiet draws outside `packages/app/src/quiet/` (the plugin screens of `packages/gui-plugins`: inspector, Changes, Design, Memory and the ambient plugin; the startup splash; the server connect screen). The kit is its own package so that both `app` and `gui-plugins` can use it (`app` depends on `gui-plugins`, never the other way); it depends only on `@opencode/ui`, `effect` and `solid-js` and takes every string as a prop, so it must never import `@opencode/app` or `@opencode/gui-plugins`. Import components from `@molly/quiet-kit`, icons from `@molly/quiet-kit/icons`, tokens from `@molly/quiet-kit/tokens.css`.

- No raw `px` in `margin`, `padding`, `gap`, `font-size`, `border-radius`, `width` or `height`, no inline spacing styles, and no hand-made buttons, switches, inputs, selects, menus, popovers, notices or page columns on a screen. Use the kit's components and its tokens (`--qk-s-*`, `--qk-text-*`, `--qk-radius-*`, `--qk-control-*`).
- If the kit lacks a component or a variant, add it to the kit together with its Lab story (`packages/app/src/quiet/kit*.lab.tsx`; the Lab sees stories under `packages/{ui,session-ui,app,gui-plugins}/src`, not under `quiet-kit`), then use it. Never solve it on the screen.
- The same thing looks the same on every screen: one `Button`, one `Toggle`, one `Notice`, one `EmptyState`, one `Popover`, one page frame (`SettingsPage`, `Section`, `Row`). Molly the cat is the kit's `Mascot` and nothing else draws her.
- `packages/quiet-kit/src/discipline.test.ts` enforces this through `guard.ts` (PostCSS for CSS, a whole-file scan for TSX) for `packages/app/src/quiet/` and the `OUTSIDE` list (the plugin screens and the ambient plugin in `packages/gui-plugins`, startup splash, server connect screen, the Quiet home screen in `new-session/quiet`). Its `NOT_YET_MIGRATED` allowlist is empty; new code never goes there. A real exception is a `kit-allow: <reason>` comment (the reason is required) on the hit's own line or on comment-only lines directly above it; a comment trailing another line covers only that line's declaration, and it shows up in review. `fixture/` and `*.lab.tsx` are Lab scaffolding and are not checked.
- What the guard measures in CSS: `margin`, `padding`, `gap`, `font-size`, `font`, `line-height`, `letter-spacing`, `border-radius`, `inset`/`top`/`right`/`bottom`/`left`, `width`/`height` **and their `min-`/`max-` forms**, `flex-basis`, `grid-template-*`, `transform`/`translate`, `box-shadow`, `border-*-width`, `outline-width`/`-offset` (a hairline of 2px or less passes). The deliberate exceptions, not measured: the `border` and `outline` shorthands, `transition` and `animation`, `background-size`, `aspect-ratio`, `filter` and `backdrop-filter` blurs, and values in `%`, `vw`, `vh` or `ch` or without a unit (a unitless `line-height`, `fr`, `auto`). A measure the kit has no token for becomes a token (`--qk-measure-*`, `--qk-table-min`, `--qk-chip-max`, ...) in `packages/quiet-kit/src/tokens.css`, not a raw number on the screen.
- Markdown in a reply uses the kit's heading steps (`--qk-text-heading-1` 19, `-2` 17, `--qk-text-heading` 15): h1, h2 and h3 stay apart and larger than the body text.
- `packages/app/e2e/regression/quiet-settings-grid.spec.ts` measures the Settings grid (left edge, column, section rhythm, right edge of controls) in both themes; `quiet-fidelity/real-settings-grid.mjs` does the same on the real app, and `quiet-fidelity/layout-grid.mjs` measures the transcript (left edge, flow gap), the sidebar rows and the popovers on the Lab stories.

## Russian locale

The UI is fully available in Russian (Settings → Appearance → Language: System, English, Русский). Rules and glossary are in `docs/molly/i18n-ru.md`.

- A key added to `packages/app/src/runtime/i18n/en.ts` (or to the ui dictionary, or to one of Molly's own plugin catalogs) gets its Russian text in the same change, at the same position in `ru.ts`. Plurals need `.one`, `.few`, `.many` and `.other`.
- `packages/app/src/runtime/i18n/parity.test.ts` (app and ui dictionaries) and `packages/gui-plugins/src/ru-parity.test.ts` (every plugin with an `i18n/ru.ts`, found by a glob) run the same checks from `packages/ui/src/i18n/parity-checks.ts`: they fail on a missing or extra key, on different `{{placeholders}}`, on "OpenCode" where English says Molly, on Title Case, and on a Russian text that is still English and not on the test's allowlist (with a reason). Upstream's own plugin catalogs have gaps and are listed in `UPSTREAM_GAPS` of the plugin test; a new plugin passes every check.
- Other locales are upstream's and fall back to English for Molly's keys; do not touch them.

## Syncing with upstream

Remotes: `origin` = `git@github.com:mollykitten/molly.git`, `upstream` = `https://github.com/anomalyco/opencode`. The default branch is `dev`, like upstream.

```bash
git checkout dev
git fetch upstream && git merge upstream/dev    # dev only ever receives upstream merges plus molly's own commits via branches
git push origin dev
```

Then bring molly branches up to date, either `git checkout <branch> && git rebase dev` (unshared branches) or `git merge dev` (shared ones). Resolve conflicts in favor of keeping molly's changes small and isolated; prefer plugin/config extension points over editing upstream files, to keep merges cheap. Regenerate generated code (`packages/client`) after a merge that touches Protocol or Server.

`molly-base` is the first molly branch: it holds this file and is the base for further molly work.

## Commits, branches, PRs

- Conventional Commits, English: `type(scope): summary`. Types: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`. Scope is optional and is a single `[a-zA-Z0-9-]+` token (`core`, `tui`, `app`, `desktop`, `sdk`, `plugin`, ...), never comma-separated.
- Branch names: at most three words, hyphen-separated, no slashes or type prefixes (`session-recovery`, `fix-scroll-state`).
- Imperative, lowercase summary, no trailing period. Explain the why in the body when it isn't obvious.
- No `.changeset` files; this repo does not use Changesets.

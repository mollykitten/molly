# Building molly 0.1

How to build the molly desktop app as its own application, what makes it separate from an installed OpenCode.app, and what to check before handing it out. Verified on macOS arm64 with the bun 1.4.4 toolchain from `CLAUDE.md`.

## What the app is

| | molly | OpenCode.app |
| --- | --- | --- |
| Bundle id | `ai.molly.desktop` | `ai.opencode.desktop` |
| Product name | `Molly` | `OpenCode` |
| User data | `~/Library/Application Support/ai.molly.desktop` | `~/Library/Application Support/ai.opencode.desktop` |
| URL scheme | `molly://` | `opencode://` |
| Server data, config, cache, state | `~/.local/share/molly`, `~/.config/molly`, `~/.cache/molly`, `~/.local/state/molly` (under the user's own `XDG_*`) | `~/.local/share/opencode`, `~/.config/opencode`, ... |
| Managed service port | `47474` | `49374` |
| Update feed | none | `opencode.ai/update/...` |

The preview channels get a suffix the same way: `ai.molly.desktop.dev` and `.beta`, "Molly Dev" and "Molly Beta".

Not renamed, on purpose: package names (`@opencode/*`), the `opencode` binary inside the app, `OPENCODE_*` variables, the `oc://` renderer protocol (private to the app).

### Where the identity lives

One molly-owned file: [`packages/desktop/src/shared/molly-identity.ts`](../../packages/desktop/src/shared/molly-identity.ts). It has no imports, because both `electron-builder.config.ts` (run by Bun) and the Electron main process read it. It holds the bundle id, product name, scheme, the `autoUpdate: false` decision, the service port and the server's directory name (`directoryName: "molly"`, set for the server through `mollyServiceEnv`).

[`molly-isolation.ts`](../../packages/desktop/src/main/molly-isolation.ts) sets `OPENCODE_DIR_NAME=molly` (and `OPENCODE_DISABLE_AUTOUPDATE=1`) in `process.env` of a **packaged** app, once at start and again after the login-shell environment is merged. The server the app starts inherits it, and so do the client code in the main process and every other reader of the server's directories. Unpackaged dev runs keep `script/dev.ts` and `OPENCODE_DESKTOP_TEST_ROOT` as documented in `CLAUDE.md`.

### Own directory name, not an XDG override

The server resolves its directories as `<XDG root>/<name>`, with the name `opencode`. Molly changes the **name**, not the roots: `OPENCODE_DIR_NAME` is read by `directoryName()` in `packages/util/src/global.ts` and by `fallback()` in `packages/client/src/service-probe.ts` (the registration file), and only a plain name is accepted (`^[A-Za-z0-9][A-Za-z0-9._-]*$`, so `..` and `a/b` fall back to `opencode`). The `XDG_*` variables stay the user's own, which is what lets `gh`, git and other tools in Molly's shells find their real configuration. (The first version of this branch overrode `XDG_*` for the server instead; the children inherited the override and saw an empty config directory.)

The variable itself is inherited by children and is harmless there, except that an `opencode` started from a Molly shell uses Molly's data.

### The service port

The bundled server runs as a managed background service that outlives the window, on a fixed port per channel: `49374` for `latest`, which is what an installed OpenCode's service uses. Two services cannot share it, so without a port of its own Molly would not start while OpenCode's service is running (the first dry run hit exactly this: `Managed service port 49374 ... is already in use`). `molly-service-config.ts` therefore creates `~/.config/molly/service.json` (under `XDG_CONFIG_HOME` when set) with `{ "port": 47474 }` on first start, below the dynamic port range. It only creates the file; a file that exists is never changed. The file is `service.json` for the `latest`, `dev`, `beta` and `next` channels and `service-<channel>.json` for any other, so the seed only takes effect for those: **build with `OPENCODE_CHANNEL=latest`.**

Because the registration file (`service.json` under `~/.local/state/molly`) is Molly's own, the service never adopts or replaces OpenCode's.

### Upstream files touched

| File | Change |
| --- | --- |
| `packages/desktop/electron-builder.config.ts` (+ test) | app ids, product names, protocol from the identity file; `publish: null` and no feed per channel |
| `packages/desktop/script/pack.ts` | skips `app-update.yml` when there is no feed |
| `packages/desktop/src/main/identity.ts` (+ test) | names and ids come from the identity file |
| `packages/desktop/src/main/lifecycle/environment.ts` | `setAsDefaultProtocolClient("molly")`; `OPENCODE_DISABLE_AUTOUPDATE=1` for the bundled CLI; reapplies the server directories |
| `packages/desktop/src/main/lifecycle/configure.ts`, `service/background-service.ts` | call `applyMollyServiceEnv()` |
| `packages/desktop/src/main/lifecycle/launch-links.ts`, `src/shared/deep-links.ts` (+ test) | `molly://` |
| `packages/app/src/shell/deep-links/machine.ts` (+ test) | also parses `molly:` (still accepts `opencode:`) |
| `packages/core/src/plugin/internal.ts` | registers the prompt plugin and the sandbox (last in `post`), and adds the sandbox to `guarded` |
| `packages/core/src/plugin/supervisor.ts` | a guarded built-in keeps its ID against a plugin that reuses it, and the attempt is logged (+ tests) |
| `packages/core/src/automation/shell.ts` (+ test) | no longer resets the shell after the hooks, which ran every automation outside the sandbox |
| `packages/core/package.json`, `bun.lock` | the `@opencode/plugin-molly-sandbox` workspace dependency (one lockfile line) |
| `packages/util/src/global.ts` (+ test), `packages/client/src/service-probe.ts` (+ test) | `OPENCODE_DIR_NAME` |
| `packages/desktop/src/main/native/logging.ts`, `service/background-service.ts` | read the same name |
| `packages/schema/src/config/molly-flags.ts`, `docs/molly/flags.md` | reason for leaving `project_overlay` off, reworded |

New, molly-owned: `desktop/src/shared/molly-identity.ts`, `desktop/src/main/molly-isolation.ts`, `desktop/src/main/molly-service-config.ts` (+ test), `core/src/plugin/molly/prompt.ts` and `core/src/plugin/molly/prompts/*.md`.

### Auto-update

There is no feed: `publish: null` means electron-builder writes no `app-update.yml` and does not guess a provider from the repository. The desktop main process never imports `electron-updater`. The other update path is the bundled CLI's own check against upstream's release feed, which the app switches off with `OPENCODE_DISABLE_AUTOUPDATE=1` (`preferApplicationEnvironment`, and in the server environment from `mollyServiceEnv`). Molly updates by being rebuilt.

### Icon

`molly-quiet` generates the Molly icon (`packages/desktop/script/generate-icons.ts`, writes `icons/{dev,beta,prod}`), and the packaging already reads `resources/icons/*` copied from `icons/<channel>` by `script/copy-icons.ts`. So no hook is needed here: a build made after `molly-quiet` is merged has the Molly icon, one made before has OpenCode's. `electron-builder.config.ts` also keeps the Icon Composer package (`icons/prod/icon.icon`) for macOS 26, whose layer `molly-quiet` replaces.

## Prompts

`base.md`, `tools.md` and `compaction.md` are in `packages/core/src/plugin/molly/prompts/` and are compiled into the CLI binary. They were written from a behavior spec without the originals. The built-in plugin `molly.prompt` (`core/src/plugin/molly/prompt.ts`):

- replaces the first system part with `base.md` for every agent whose own config has **no `system`**: `molly`, `build`, `plan`, `general` and the team roles. It registers after the model optimizers (`opencode.prompt.*`), so it also replaces the GPT, Trinity and Anthropic additions;
- replaces the description of each tool that has a `## <tool>` section in `tools.md` (all eleven section names are real tool ids; the `Available subagents:` tail that the subagent tool adds is kept);
- replaces the compaction prompt with `compaction.md`;
- is switched off by `MOLLY_PROMPT=0` (checked on every request).

The team roles (`molly`, `scout`, `researcher`, `implementer`, `verifier`, `code-reviewer`, `advisor`) set `instructions`, not `system`. So `base.md` sits under **every** role, and the role text follows it. An agent from a user's config or an agent file that sets `system` keeps its own prompt. (A test asserts no team role sets `system`.)

Upstream's `explore` is the one stock agent that shipped its text as a `system`. The plugin `molly.prompt.explore` (registered after the config agent plugin) moves that text into `instructions` when it is still the stock text, so `explore` also gets `base.md` and keeps its read-only rules after it; a `system` the user set for `explore` is left alone. The hidden `title` and `summary` agents keep their own prompts on purpose: their output format is their whole job, and the compaction agent has `compaction.md`. `packages/core/test/plugin/molly/everywhere.test.ts` builds each agent's system parts the way a session does (`MOLLY_PROMPT_DUMP=<dir> bun test everywhere` writes them to files): `system[0]` is `base.md`, `system[1]` holds the role text, the harness rules appear once.

### Default agent

`molly` (the brain, shown as "Molly") is the default primary agent, and upstream's `build` is hidden from the selector, because Molly covers it. `plan` stays selectable. Both are set by the team plugin before the config agent plugin, so the user's config still decides: `default_agent: "plan"` (or any visible agent) picks another default, and `agents.build.hidden: false` together with `default_agent: "build"` brings Build back. A session that already runs `build` keeps it; only the listing hides it.

Texts differ from what was in `~/.config/opencode/instructions/molly/`:

- the sentence about writing games is gone from `base.md`;
- `base.md` lines 40, 67, 69, 112, 122 and 295 and `tools.md` line 21 were reworded by a clean `claude -p --model claude-opus-5-5` process (neutral system prompt, no tools, no project context; input is the one line and "rewrite this guidance in different words, same meaning"). In `tools.md` line 21 the last sentence is that output with the second example (`git add -i`) removed by hand after probing `overlap.py`, because the pair of examples together was the overlap.

Overlap against the reference set (`cleanroom/overlap.py`, run with `python3 -I` from the cleanroom directory; the reference texts were not read):

| | before | after |
| --- | --- | --- |
| shared 8-grams | 0 | **0** |
| shared 6-grams, `base.md` | 27 | 15 (15 lines, one phrase each) |
| shared 6-grams, `tools.md` | 10 | 8 (8 lines, one phrase each) |
| shared 6-grams, `compaction.md` | 0 | 0 |

## Sandbox

`molly-sandbox` (macOS Seatbelt plus the permission classifier, see [sandbox.md](sandbox.md)) is **built in and on** in 0.1:

- registered in `core/src/plugin/internal.ts` through `fromPromise` (the plugin is written against the Promise API), **last** in `post`: repository and SDK plugins and config register before it, so none of them runs after it and can wrap the shell again or loosen a permission;
- in `guarded`: config `remove` operations (also `molly.*` and `*`) skip it, and a plugin that reuses the ID `molly.sandbox` does not replace it (the supervisor keeps the built-in, reports the other as `Duplicate plugin ID` and logs a warning);
- **modes per agent** (one table, `DEFAULT_AGENT_MODES` in `molly-sandbox/src/config.ts`, overridable from the user's `$MOLLY_HOME/sandbox/config.json`, see sandbox.md): the brain (`molly`, `build`) runs in `ask`, so a blocked command offers the approval card with "Allow once"; every role subagent (`scout`, `researcher`, `implementer`, `verifier`, `code-reviewer`, `advisor`) and the upstream `general` and `explore` run in `on` (strict): no escape, no card, the command fails with the sandbox error. The classifier is on for all. The sandbox sees agent IDs, not "executor" or "worktree" as concepts, so an executor that runs under an agent of its own must be listed in the user's config;
- fails closed: a throwing `create.before` hook fails the command, an exception in the classifier turns `allow` into `ask`, an invalid `mode` means `on`;
- only the user's own `$MOLLY_HOME/sandbox/config.json` (`~/.molly/...`) can set `mode: "off"`, for all agents or for some, and then it warns: once at start and once per agent in `decisions.jsonl` (`kind: "sandbox"`, `effect: "off"`);
- the automation shell action no longer resets the shell after the hooks (`automation/shell.ts`), so automations are wrapped too;
- it denies reading Molly's own secrets: the database (`opencode*.db`, `-wal`, `-shm`, whatever the channel's file name, and `OPENCODE_DB`), `auth.json`, the whole state directory (service password, process-daemon token) and `service*.json`, `secrets`, `opencode.json(c)` in the config directory, for both the `opencode` and the `molly` name. The `[molly-sandbox]` status shows in the session header ("Sandbox on").

Not covered by the guard, by design: what project config *starts* (local MCP servers, language servers, formatters, code of project plugins) is not a shell command and is not wrapped; see sandbox.md, "Known gaps".

The "load error" that the UI session saw (a plugin loaded by path from a compiled binary cannot resolve `@opencode/plugin` from its own directory) does not apply to a built-in plugin: its code is bundled into the CLI. I did not reproduce the exact message on the old binary (the plugin did not show up in its plugin list with the config key I tried); the built-in registration is what is tested, in the supervisor tests and in the packaged app (below).

## First run

A fresh Molly has no providers, no credentials and no user config: it does not read anything from OpenCode (that import is a later step). The start screen offers the hosted free models (`Big Pickle`, marked Free) and the line "Connect to 75+ providers".

To add **OpenRouter**:

1. Create an API key at openrouter.ai (Keys).
2. In Molly: **Settings, Providers**, pick **OpenRouter** under "Popular providers" (or click "Connect to 75+ providers" on the start screen), choose **API key**, paste the key and confirm. The key is stored in Molly's own database (`~/.local/share/molly`), not in a file you edit.
3. Open a new session and choose a model of the provider next to the agent name ("Build") in the composer.

Prefer this to `OPENROUTER_API_KEY` in the environment: a key in the server's environment is readable by sandboxed commands (see the first note of sandbox.md), and the app logs a warning for it.

Where things live afterwards: user config `~/.config/molly/opencode.json` (same format as OpenCode's), sandbox settings and decisions `~/.molly/sandbox/`, data `~/.local/share/molly`.

## Release flags

Set by `MollyFlags.releaseDefaults` (`schema/src/config/molly-flags.ts`, see [flags.md](flags.md)): `sqlite_fts`, `full_codemode`, `codemode_agents`, `compaction_jobs` and `artifacts` are on in every build; `home_memory` and `project_overlay` are left to upstream's default, which is **off outside the `local` and `dev` channels**.

That is why the build channel matters: build the CLI and the desktop with `OPENCODE_CHANNEL=latest`. A `dev` build turns both leftover flags on. `FlagResolve.defaultsFromEnv` is the default of the `Flag.Defaults` service, so the server picks the molly defaults up with no wiring in the app. The server logs the result at start (`molly flags on: ...`, plugin `molly.flags-log`); the dry run below shows that line.

## Build

```bash
# bun 1.4.4 first on PATH (see CLAUDE.md), from the repository root
export PATH=~/.local/share/bun-1.4.4/node_modules/.bin:$PATH
bun install --frozen-lockfile

# 1. server / CLI binary, host target only
cd packages/cli
OPENCODE_CHANNEL=latest OPENCODE_VERSION=0.1.0 bun run build --single --skip-install
# -> packages/cli/dist/cli-darwin-arm64/bin/opencode

# 2. desktop app: builds the renderer and main, bundles the CLI from ../cli/dist
cd ../desktop
OPENCODE_CHANNEL=latest OPENCODE_VERSION=0.1.0 bun run build

# 3. package, unsigned: the .app as a tarball in dist/desktop at the repository root
OPENCODE_CHANNEL=latest OPENCODE_VERSION=0.1.0 bun run pack
```

`OPENCODE_CHANNEL=latest` maps to the desktop's `prod` channel (bundle id `ai.molly.desktop`, "Molly"). Without it the desktop builds the `dev` channel ("Molly Dev", `ai.molly.desktop.dev`) and the CLI gets the branch name as its channel.

Output: `dist/desktop/opencode-desktop-mac-arm64.app.tar` at the repository root (about 760 MB), holding `Molly.app`. It is unsigned, so macOS asks once ("Open Anyway" in System Settings, or `xattr -dr com.apple.quarantine Molly.app` for a copy that came through a download).

Build timings on an M-series laptop: CLI about 4 minutes, desktop build about 1, pack about 1. The bundled CLI is `Molly.app/Contents/Resources/opencode-cli` and reports `opencode v0.1.0`.

### Smoke test of the final build

Made on the build above (`ai.molly.desktop`, channel `latest`, `0.1.0`), unpacked to `~/dev/molly-dist/0.1.0/Molly.app`, started directly (`open` drops the environment) under a temporary home that is **not** inside any temp directory (the sandbox allows writes under `/tmp`, `/private/tmp` and `os.tmpdir()`, so a home there would make a "write outside the worktree" test pass for the wrong reason):

```bash
script/molly-smoke-launch.sh "$SMOKE" --app "$APP"     # $SMOKE: a directory outside any temp dir; the fake home is $SMOKE/home
```

**Always launch through that script, never by hand.** It sets `HOME` and `CFFIXED_USER_HOME` to the fake home (`CFFIXED_USER_HOME` is what moves `~/Library/Application Support` for a packaged Electron app; `HOME` alone does not), unsets `XDG_*`, and passes Chromium's `--use-mock-keychain`. Without that switch Chromium's os_crypt (Electron `safeStorage`) tries to create its key in a login keychain that does not exist under a fake home, and macOS puts "Keychain Not Found: A keychain cannot be found to store 'Molly Key'" on the user's real screen (a launch by hand, as an earlier version of this recipe said, did exactly that). With the switch the keychain is in memory and the real one is not touched. Anything else to pass to the app goes after `--`; other environment (for example `OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT`, honored by debug-channel builds only) passes through.

The script runs in the foreground; quit the window, or stop the script (Ctrl-C, or kill it when it was started in the background). On any exit it stops the app and then the background service, which would otherwise outlive the window: the service pid is read from `~/.local/state/molly/service.json` of that home, never taken from a name or a port, and only a process whose command line is inside the run's root is stopped.

The first set of commands goes through the real HTTP API of the app's server (`POST /api/session`, then `POST /api/session/{id}/shell`, the same path as a user's `!command`; output from `GET .../message`). That needs no model and exercises the sandbox wrap. The per-agent modes were checked with a scripted provider (below), which does run the agent loop and the agent's tools, so the `execute` and `sandbox_escape` tools are the real ones. The card itself was not looked at (no screenshot of it); what was checked is the permission request it is built from.

| Check | Result |
| --- | --- |
| Start | the service came up on `47474` from the seeded `~/.config/molly/service.json`; user data in `$SMOKE/home/Library/Application Support/ai.molly.desktop`; the real `~/Library/Application Support` got no `ai.molly.desktop` |
| Own directories | under the smoke home only `~/.local/share/molly`, `~/.config/molly`, `~/.cache/molly`, `~/.local/state/molly` (files named `opencode*` inside them are file names, not shared paths) |
| Sandbox: write inside the worktree | `echo inside-ok > inside.txt && cat inside.txt` printed `inside-ok` |
| Sandbox: write outside it | `echo escaped > "$HOME/outside.txt"` failed with `zsh:1: operation not permitted`, `rc=1`, and the file does not exist |
| Sandbox: Molly's own secrets | `cat ~/.local/state/molly/service.json` and `cat ~/.config/molly/service.json` failed with `Operation not permitted` |
| Decision log | `$MOLLY_HOME/sandbox/decisions.jsonl` has one `kind: sandbox, effect: wrapped` line per command, with the command text. The user-shell path does not produce `violation` lines (those come from the agent's `shell` tool, which needs a model); not exercised |
| Sandbox off | with `{"mode":"off"}` in `$MOLLY_HOME/sandbox/config.json` a line `kind: sandbox, effect: off, "The sandbox is OFF for every agent without its own mode, by ..."` was logged; the file was removed again |
| Brain: `ask`, "Allow once" | a session with the `molly` agent, driven through the real agent loop by a scripted OpenAI-compatible provider (a stub on localhost that asks for the commands; no real model): `execute` running `tools.shell` with a write outside the worktree, then `sandbox_escape`. The server raised a pending permission, action `sandbox.escape`, message `[molly-sandbox] Running a command outside the sandbox needs the user's approval.` (what the unified approval card shows). Replying once ran the same command once without the sandbox (`outside.txt` appeared). Log: `wrapped (mode=ask)`, `permission ask (sandbox-escape)`, `escape granted`, `escape unsandboxed` |
| Role: `on`, no card | the same script with the `implementer` agent: `mode=on`, **no** permission request, `sandbox_escape` answered `[molly-sandbox] This agent has no sandbox escape...`, the retry stayed blocked and no file appeared. Log: `wrapped (mode=on)`, `escape refused (mode is not ask)` |
| XDG | in a Molly shell `env` has no `XDG_*` (only `OPENCODE_DIR_NAME=molly`); `git config --global user.name` read the marker from `$HOME/.config/git/config` |
| `gh` | with the sandbox **off**, `gh auth status` read `$HOME/.config/gh/hosts.yml` (it reported the planted fake token as invalid, which proves the path was read). **Inside the sandbox it cannot**: `~/.config/gh` is on the deny list by design (`failed to load config ... operation not permitted`). Use `sandbox_escape` for a command that needs `gh`, or run `gh` in a terminal outside the sandbox. The keychain and `*_TOKEN` variables are off limits there too |
| Update feed | no `app-update.yml`; the main log says `auto updater disabled, app-update.yml is missing` |
| Flags | server log: `molly flags on: artifacts, codemode_agents, compaction_jobs, full_codemode, sqlite_fts`, all from `default`; no `home_memory`, no `project_overlay` |
| UI | the start screen is the Quiet one (screenshot below); the session header shows "Sandbox on" (the status RPC reaches the window) |
| Real OpenCode | `~/Library/Application Support/ai.opencode.desktop` unchanged during the run; no `~/.opencode` |
| Quit | main process and service stopped by their pids, nothing of Molly's left running |

Screenshot of the start screen of this build (local path redacted): https://kitten.software/s/6XKXsnxUkNY3FVtCwpLIFA (30 days).

**Not captured:** the Design panel and the Team section. The window of a background Electron app stops repainting, so after the first frame the captures went stale, and full-screen control was not approved while the user was away. The panels are tested in their own packages, and `team.md` and `ux-map.md` describe them; a screenshot of each is still owed.

Along the way the dry runs found and fixed: the service not starting on OpenCode's port; the app dying at start when the seeded directory did not exist; automations running outside the sandbox (`automation/shell.ts`); a plugin with the sandbox's ID replacing it; channel-named secret files not on the deny list; and core tests writing into the real `~/.molly/sandbox` (they now get their own `MOLLY_HOME` with the sandbox off, in `core/test/preload.ts`).

Not tested: a real model request with the prompts or through the agent's `shell` tool (the profile has no provider), the classifier in the packaged app, Linux and Windows.

## Merge with `molly-quiet` (done)

`molly-quiet` (PR #1) is merged into `molly-base`, and this branch merges it. Three files conflicted because both change display names; the resolution keeps the identity file's values: `identity.ts` and `identity.test.ts` as on this branch, and in `electron-builder.config.ts` `productName: mollyProductName(...)`, `publish: null` and quiet's `macDisplayName(...)` for `CFBundleDisplayName`. The Molly icon comes with quiet's files.

## Checks before handing a build out

Run the app from its own path with a temporary profile (see the dry run notes) and check:

- `~/Library/Application Support/ai.opencode.desktop` is untouched, and an installed OpenCode's server (pid, port) is still running unchanged;
- the app's own data is under `ai.molly.desktop` (here: the temporary profile), with the server's data in `~/.local/share/molly` and its neighbours, and no directory named `opencode` created under the profile's `.local`, `.config` or `.cache`;
- `Contents/Resources/app-update.yml` does not exist;
- the server log has `molly flags on: artifacts, codemode_agents, compaction_jobs, full_codemode, sqlite_fts` and nothing else;
- `molly://` is registered for Molly in `Info.plist` (`CFBundleURLSchemes`), not `opencode`.

## Known limits

- **Fresh profile.** Molly starts with no providers, no credentials and no user config; see "First run". Importing from OpenCode is a later step.
- **`gh` and other credentialed tools inside the sandbox.** They cannot read their credentials there, by design (see the smoke table); `sandbox_escape` is the route. This is the price of keeping the agent from reading `~/.config/gh`, the keychain and tokens.
- **Free hosted models.** The start screen offers "Big Pickle" (Free), a model of OpenCode's hosted service: choosing it sends the prompt to OpenCode's servers. Molly 0.1 does not remove that provider.
- **Channel.** Build with `OPENCODE_CHANNEL=latest`. Another channel changes the service config and database file names (the sandbox deny lists follow them, the port seed does not) and can turn `home_memory` and `project_overlay` on.
- **Console sign-in** returns through `opencode://console/authorized`, which opens an installed OpenCode, not Molly. Molly does not use Console.
- **"Install CLI"** in the app menu writes `~/.opencode/bin/opencode`, the same place OpenCode's installer uses. It is a user action, not something the app does by itself. A `opencode` started from a Molly terminal inherits `OPENCODE_DIR_NAME=molly` and uses Molly's data.
- **Core test hygiene.** Core tests run with the sandbox off in their own `MOLLY_HOME` (`test/preload.ts`); `core/test/plugin/internal-flag.test.ts` fails on `molly-base` already (molly's `full_codemode` default hides `websearch`).
- **Linux and Windows** keep upstream's package names (`opencode`, `opencode-dev` for rpm) and have not been built; the sandbox refuses commands there unless the user's config says `mode: "off"`.

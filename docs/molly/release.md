# Building molly 0.1

How to build the molly desktop app as its own application, what makes it separate from an installed OpenCode.app, and what to check before handing it out. Verified on macOS arm64 with the bun 1.4.4 toolchain from `CLAUDE.md`.

## What the app is

| | molly | OpenCode.app |
| --- | --- | --- |
| Bundle id | `ai.molly.desktop` | `ai.opencode.desktop` |
| Product name | `Molly` | `OpenCode` |
| User data | `~/Library/Application Support/ai.molly.desktop` | `~/Library/Application Support/ai.opencode.desktop` |
| URL scheme | `molly://` | `opencode://` |
| Server data, config, cache, state | `<user data>/xdg/{data,config,cache,state}` | `~/.local/share/opencode`, `~/.config/opencode`, ... |
| Managed service port | `47474` | `49374` |
| Update feed | none | `opencode.ai/update/...` |

The preview channels get a suffix the same way: `ai.molly.desktop.dev` and `.beta`, "Molly Dev" and "Molly Beta".

Not renamed, on purpose: package names (`@opencode/*`), the `opencode` binary inside the app, `OPENCODE_*` variables, the `oc://` renderer protocol (private to the app).

### Where the identity lives

One molly-owned file: [`packages/desktop/src/shared/molly-identity.ts`](../../packages/desktop/src/shared/molly-identity.ts). It has no imports, because both `electron-builder.config.ts` (run by Bun) and the Electron main process read it. It holds the bundle id, product name, scheme, the `autoUpdate: false` decision, the service port and the directories of the bundled server (`mollyServiceEnv`).

[`molly-isolation.ts`](../../packages/desktop/src/main/molly-isolation.ts) applies the server directories to `process.env` of a **packaged** app, once at start and again after the login-shell environment is merged. Unpackaged dev runs keep `script/dev.ts` and `OPENCODE_DESKTOP_TEST_ROOT` as documented in `CLAUDE.md`.

### The service port

The bundled server runs as a managed background service that outlives the window, on a fixed port per channel: `49374` for `latest`, which is what an installed OpenCode's service uses. Two services cannot share it, so without a port of its own Molly would not start while OpenCode's service is running (the first dry run hit exactly this: `Managed service port 49374 ... is already in use`). `molly-service-config.ts` therefore creates `<user data>/xdg/config/opencode/service.json` with `{ "port": 47474 }` on first start, below the dynamic port range. It only creates the file; a file that exists is never changed.

Because the registration file (`service.json` under `xdg/state`) is Molly's own, the service never adopts or replaces OpenCode's.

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
| `packages/core/src/plugin/internal.ts` | registers the prompt plugin |

New, molly-owned: `desktop/src/shared/molly-identity.ts`, `desktop/src/main/molly-isolation.ts`, `desktop/src/main/molly-service-config.ts`, `core/src/plugin/molly/prompt.ts` and `core/src/plugin/molly/prompts/*.md`.

### Auto-update

There is no feed: `publish: null` means electron-builder writes no `app-update.yml` and does not guess a provider from the repository. The desktop main process never imports `electron-updater`. The other update path is the bundled CLI's own check against upstream's release feed, which the app switches off with `OPENCODE_DISABLE_AUTOUPDATE=1` (`preferApplicationEnvironment`, and in the server environment from `mollyServiceEnv`). Molly updates by being rebuilt.

### Icon

`molly-quiet` generates the Molly icon (`packages/desktop/script/generate-icons.ts`, writes `icons/{dev,beta,prod}`), and the packaging already reads `resources/icons/*` copied from `icons/<channel>` by `script/copy-icons.ts`. So no hook is needed here: a build made after `molly-quiet` is merged has the Molly icon, one made before has OpenCode's. `electron-builder.config.ts` also keeps the Icon Composer package (`icons/prod/icon.icon`) for macOS 26, whose layer `molly-quiet` replaces.

## Prompts

`base.md`, `tools.md` and `compaction.md` are in `packages/core/src/plugin/molly/prompts/` and are compiled into the CLI binary. They were written from a behavior spec without the originals. The built-in plugin `molly.prompt` (`core/src/plugin/molly/prompt.ts`):

- replaces the first system part with `base.md` for every agent whose own config has **no `system`**. It registers after the model optimizers (`opencode.prompt.*`), so it also replaces the GPT, Trinity and Anthropic additions;
- replaces the description of each tool that has a `## <tool>` section in `tools.md` (all eleven section names are real tool ids; the `Available subagents:` tail that the subagent tool adds is kept);
- replaces the compaction prompt with `compaction.md`;
- is switched off by `MOLLY_PROMPT=0` (checked on every request).

The team roles (`molly`, `scout`, `researcher`, `implementer`, `verifier`, `code-reviewer`, `advisor`) set `instructions`, not `system`. So `base.md` sits under **every** role, and the role text follows it. An agent from a user's config or an agent file that sets `system` keeps its own prompt. (A test asserts no team role sets `system`.)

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

### Dry run

The checks of the build that this document describes (`ai.molly.desktop`, channel `latest`, version `0.1.0`), made with `Molly.app/Contents/MacOS/Molly` started directly (`open` drops the environment) under a temporary home, while an OpenCode service was listening on 49374:

```bash
HOME=$TMP/home CFFIXED_USER_HOME=$TMP/home "$APP/Contents/MacOS/Molly"
```

`CFFIXED_USER_HOME` is what moves `~/Library/Application Support` for a packaged Electron app; `HOME` alone does not. Quit the window and then stop the service, which keeps running by default: take its pid from `<user data>/xdg/state/opencode/service.json` rather than killing by name.

| Check | Result |
| --- | --- |
| Where user data landed | `$TMP/home/Library/Application Support/ai.molly.desktop`; the real `~/Library/Application Support` got no `ai.molly.desktop` |
| Server data | `ai.molly.desktop/xdg/{data,config,cache,state}`; the server's `opencode.db` is open under `xdg/data` |
| Real OpenCode directories | nothing under `~/Library/Application Support/ai.opencode.desktop` changed during the run; no `~/.opencode` |
| Other service on 49374 | still running, same pid, after Molly started and after it quit; Molly's own service listened on 47474 |
| `Info.plist` | `CFBundleIdentifier ai.molly.desktop`, name "Molly", `CFBundleURLSchemes = molly` |
| Update feed | no `app-update.yml`; main log says `auto updater disabled, app-update.yml is missing`; no `opencode.ai` in the network log |
| Flags | server log: `molly flags on: artifacts, codemode_agents, compaction_jobs, full_codemode, sqlite_fts`, all from `default`; no `home_memory`, no `project_overlay` |
| Prompts | the binary contains the reworded line 40 and no games sentence |
| Processes left behind | none of Molly's own after stopping its pids |

A first dry run found that the service did not start on the shared port. A second found a bug in the first fix (a missing `mkdir` made the app die at start); `molly-service-config.test.ts` covers that now. The numbers above are from the build after both.

The test for the packaged prompt on a real model request was not made: it needs a provider and credentials, and the profile is fresh.

## After `molly-quiet` merges

Merging `molly-quiet` into this branch (or this into it) conflicts in three of molly-release's files, because both change display names. Resolution: **keep the identity file's values**.

- `packages/desktop/src/main/identity.ts` and `identity.test.ts`: take this branch's version (names and ids come from `molly-identity.ts`; the test expects `Molly`, `Molly Dev`, `Molly Beta`, `ai.molly.desktop*`).
- `packages/desktop/electron-builder.config.ts`: keep `productName: mollyProductName(...)` and `publish: null`, and keep quiet's `macDisplayName(...)` for `CFBundleDisplayName` and `CFBundleName` (it is harmless when both say "Molly"). The prod `mac.icon` stays `resources/icons/icon.icon`.
- The icons come in with quiet's binary files; nothing else to do.

`packages/gui-plugins/README.md` and `src/renderer.ts` also conflict between `molly-base` and `molly-quiet` on their own, not because of this branch.

## Checks before handing a build out

Run the app from its own path with a temporary profile (see the dry run notes) and check:

- `~/Library/Application Support/ai.opencode.desktop` is untouched, and an installed OpenCode's server (pid, port) is still running unchanged;
- the app's own data is under `ai.molly.desktop` (here: the temporary profile), with the server's data in `xdg/`;
- `Contents/Resources/app-update.yml` does not exist;
- the server log has `molly flags on: artifacts, codemode_agents, compaction_jobs, full_codemode, sqlite_fts` and nothing else;
- `molly://` is registered for Molly in `Info.plist` (`CFBundleURLSchemes`), not `opencode`.

## Known limits

- **A fresh profile.** Molly starts with no providers, no credentials and no user config: it reads none of `~/.config/opencode` or `~/.local/share/opencode`. Sign in again, or copy what is wanted into `<user data>/xdg/{config,data}`.
- **XDG variables reach child processes.** The bundled server finds its directories through `XDG_*` variables, and its shells, terminals and tool children inherit them. Anything there that looks for a config under `$XDG_CONFIG_HOME` (`gh`, a git config in XDG form, and so on) sees Molly's empty directory. Two ways out, both touching upstream files: restore the user's own XDG values for spawned children (`core/src/shell.ts`, `core/src/pty.ts`, MCP and LSP spawns), or give the server its own directory name in `util/src/global-roots.ts`, `client/src/service-probe.ts` and `cli/src/services/service-config.ts`. Not done for 0.1.
- **Console sign-in** returns through `opencode://console/authorized`, which opens an installed OpenCode, not Molly. Molly does not use Console.
- **"Install CLI"** in the app menu writes `~/.opencode/bin/opencode`, the same place OpenCode's installer uses. It is a user action, not something the app does by itself.
- **Linux and Windows packaging** keep upstream's package names (`opencode`, `opencode-dev` for rpm) and have not been built.

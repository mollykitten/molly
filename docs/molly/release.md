# Building molly 0.1

How to build the molly desktop app as its own application, what makes it separate from an installed OpenCode.app, and what to check before handing it out. Verified on macOS arm64 with the bun 1.4.4 toolchain from `CLAUDE.md`.

## What the app is

| | molly | OpenCode.app |
| --- | --- | --- |
| Bundle id | `software.kitten.molly` | `ai.opencode.desktop` |
| Product name | `Molly` | `OpenCode` |
| User data | `~/Library/Application Support/software.kitten.molly` | `~/Library/Application Support/ai.opencode.desktop` |
| URL scheme | `molly://` | `opencode://` |
| Server data, config, cache, state | `~/.local/share/molly`, `~/.config/molly`, `~/.cache/molly`, `~/.local/state/molly` (under the user's own `XDG_*`) | `~/.local/share/opencode`, `~/.config/opencode`, ... |
| Managed service port | `47474` | `49374` |
| Update feed | GitHub Releases of `mollykitten/molly`, published releases only (prod builds) | `opencode.ai/update/...` |

The preview channels get a suffix the same way: `software.kitten.molly.dev` and `.beta`, "Molly Dev" and "Molly Beta".

### The move from `ai.molly.desktop`

Builds up to 0.1 used `ai.molly.desktop` (`.beta`, `.dev`). Molly does not own molly.ai, so the id moved to `software.kitten.molly` under kitten.software before the first notarized release. What changes for a Mac that ran an older build:

- **App data is copied once.** On the first start of a packaged build, before Electron or Chromium touch anything, [`molly-user-data-migration.ts`](../../packages/desktop/src/main/molly-user-data-migration.ts) copies `~/Library/Application Support/ai.molly.desktop[.beta|.dev]` to `software.kitten.molly[.beta|.dev]`, same channel only. It runs when the new directory is missing or empty and the old one exists. Left behind, because the app rebuilds them: Chromium's caches (`Cache`, `Code Cache`, `GPUCache`, the Dawn and Graphite caches, also inside `Partitions/<name>`), `Crashpad`, `compile-cache`, the `Singleton*` lock files (`lockfile` on Windows), and at the top level only the staged CLI (`cli`, about 220 MB) and the per-launch `logs`. The copy goes to `<new>.migrating-<pid>` and is renamed into place at the end; the file `molly-user-data-migration.json` inside records the source, the time and what was skipped, and its presence stops a second copy. `main.log` has a `user data migration` line with the result.
- **The old directory stays as it is.** Nothing is deleted, so an older build still starts with its data. Remove `ai.molly.desktop*` by hand once the new build has run for a while, together with what macOS kept under the old id: `~/Library/Preferences/ai.molly.desktop*.plist`, `~/Library/Caches/ai.molly.desktop*`, `~/Library/HTTPStorages/ai.molly.desktop*` and `~/Library/Saved Application State/ai.molly.desktop*.savedState`. Molly keeps no settings of its own in macOS user defaults, so nothing there needs to move.
- **If the copy fails** (a full disk, a permission error), the app logs `user data migration failed` and starts with an empty directory: no crash, no half-copied directory. A few seconds after the start it says once, in a dialog, that the data stayed in the old folder, with **Show in Finder** (`mollyMigrationFailureNoticeShown` in the settings store marks it shown). A staging directory left by a start that was killed halfway (`<new>.migrating-<pid>` whose pid no longer runs) is removed on the next start. That start creates the new directory, so the next start does not try again; to retry, quit Molly, delete `software.kitten.molly[.beta|.dev]` and start it again.
- **macOS asks for permissions again.** Privacy permissions (Screen Recording, Accessibility, Notifications, folder access) are stored per bundle id, so the new build asks for each one the first time it needs it; the entries for the old id stay in System Settings until removed there. The `molly://` handler is registered again under the new id: the app calls `setAsDefaultProtocolClient` on every start, so links open the new build once it has run; an older build kept next to it would compete for them. Molly registers no Login Item today; one added later would be registered under the new id from the start.
- **Browser pane sign-ins and the Keychain.** Cookies are encrypted with a key in the login keychain, item "Molly Safe Storage", account "Molly Key". The item is named after the product name, which did not change, so the copied `Cookies` files point to the same key. Access to the item is tied to the app's code signature, and the signature's designated requirement contains the bundle id (for an ad hoc build it is the code hash, which changes on every build anyway). Expect one Keychain prompt "Molly wants to use your confidential information stored in 'Molly Safe Storage'" on the first start; **Always Allow** keeps the sign-ins. Deny it and the copied cookies cannot be decrypted: sign in again in the browser pane. Not checked on a real keychain: the smoke runs use `--use-mock-keychain`.
- **Unchanged:** the server's data in `~/.local/share/molly`, `~/.config/molly`, `~/.local/state/molly` and `~/.cache/molly` (they follow `directoryName`, not the bundle id), `~/.molly`, the product name, the `molly://` scheme and the service port.

Not renamed, on purpose: package names (`@opencode/*`), the `opencode` binary inside the app, `OPENCODE_*` variables, the `oc://` renderer protocol (private to the app).

### Where the identity lives

One molly-owned file: [`packages/desktop/src/shared/molly-identity.ts`](../../packages/desktop/src/shared/molly-identity.ts). It has no imports, because both `electron-builder.config.ts` (run by Bun) and the Electron main process read it. It holds the bundle id, product name, scheme, the update feed (`updateFeed`: GitHub, `mollykitten/molly`), the service port and the server's directory name (`directoryName: "molly"`, set for the server through `mollyServiceEnv`).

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
| `packages/desktop/electron-builder.config.ts` (+ test) | app ids, product names, protocol from the identity file; prod publishes to the GitHub feed from the identity file, dev and beta have `publish: null` |
| `packages/desktop/script/pack.ts` | writes a GitHub `app-update.yml` for prod, none without a feed |
| `packages/desktop/src/main/identity.ts` (+ test) | names and ids come from the identity file |
| `packages/desktop/src/main/lifecycle/environment.ts` | `setAsDefaultProtocolClient("molly")`; `OPENCODE_DISABLE_AUTOUPDATE=1` for the bundled CLI; reapplies the server directories |
| `packages/desktop/src/main/lifecycle/configure.ts`, `service/background-service.ts` | call `applyMollyServiceEnv()` |
| `packages/desktop/src/main/lifecycle/launch-links.ts`, `src/shared/deep-links.ts` (+ test) | `molly://` |
| `packages/app/src/shell/deep-links/machine.ts` (+ test) | also parses `molly:` (still accepts `opencode:`) |
| `packages/core/src/plugin/internal.ts` | registers the prompt plugin and the sandbox (last in `post`), and adds the sandbox to `guarded` |
| `packages/core/src/plugin/supervisor.ts` | a guarded built-in keeps its ID against a plugin that reuses it, and the attempt is logged (+ tests) |
| `packages/core/src/automation/shell.ts` (+ test) | no longer resets the shell after the hooks, which ran every automation outside the sandbox |
| `packages/core/package.json`, `bun.lock` | the `@molly/plugin-sandbox` workspace dependency (one lockfile line) |
| `packages/util/src/global.ts` (+ test), `packages/client/src/service-probe.ts` (+ test) | `OPENCODE_DIR_NAME` |
| `packages/desktop/src/main/native/logging.ts`, `service/background-service.ts` | read the same name |
| `packages/schema/src/config/molly-flags.ts`, `docs/molly/flags.md` | reason for leaving `project_overlay` off, reworded |

New, molly-owned: `desktop/src/shared/molly-identity.ts`, `desktop/src/main/molly-isolation.ts`, `desktop/src/main/molly-service-config.ts` (+ test), `core/src/plugin/molly/prompt.ts` and `core/src/plugin/molly/prompts/*.md`.

### Auto-update

Molly updates itself from the GitHub Releases of `mollykitten/molly`, through `electron-updater` (the built-in updater plugin in `packages/gui-plugins/src/updater`). The first version with a feed is **0.4.0**: installs of 0.3.x and older have no `app-update.yml` and must install 0.4.0 by hand once; from there on they update themselves.

- **Where the feed comes from.** `MOLLY_IDENTITY.updateFeed` in the identity file. Only the prod channel (`OPENCODE_CHANNEL=latest`) gets it: `publish: { provider: "github", owner: "mollykitten", repo: "molly", releaseType: "release" }`. Dev and beta keep `publish: null`, so electron-builder writes no `app-update.yml` for them and does not guess a provider from the repository. `pack.ts` writes the same `app-update.yml` into the `--dir` build electron-builder would write for a zip target; the updater turns itself on only when that file exists.
- **What a release carries.** Beside the DMG: `Molly-<version>-arm64-mac.zip` (the signed, stapled app), its `.blockmap` and `latest-mac.yml` (version, file name, SHA-512 and size of the zip, and `releaseNotes` from `docs/molly/notes/<version>.md` when that file exists). The updater reads `latest-mac.yml` of the latest published release and downloads the zip. It shows `releaseNotes` as the update's notes; without them it would take the whole body of the GitHub release (download instructions and checksum included), so write a notes file for every release.
- **Only signed builds carry a feed.** Squirrel.Mac refuses to install an unsigned update, so a draft from an unsigned build gets the DMG and its `.sha256` only: no zip, no `.blockmap`, no `latest-mac.yml`. A re-run of a draft that changes from signed to unsigned also removes the earlier build's `latest-mac.yml`, so no installed app is ever offered an unsigned update. **Never publish an unsigned draft**, though: it would become the latest release, and every installed app's update check would fail (no `latest-mac.yml`) until the next signed release is published.
- **Delta updates.** With the `.blockmap` of the new zip and of the running version's zip (found by putting the running version into the new zip's URL, so **keep older releases and their assets published**), the updater downloads only the blocks that changed. It needs the zip of the running version on disk too: `MacUpdater` keeps the last zip it downloaded as `update.zip` in its cache (`updaterCacheDirName`) and diffs against that. An app installed by hand from the DMG has no such file, so its **first update is always a full download**; the ones after it are deltas. Without a previous blockmap, or when the delta fails, it downloads the whole zip.
- **Drafts and pre-releases are invisible.** The updater asks for the latest *published* release (`/releases/latest`), which skips drafts and pre-releases. Every Molly release starts as a draft, so nothing reaches users until you press Publish. `cli-rs-v*` releases are created with `--latest=false` and never become "latest".
- **When it checks.** At start and every 6 hours, unless the user switches automatic checks off in **Settings → About → Updates**. A downloaded update installs when the user restarts from the update notice, or when the app quits, if install-on-quit is on (the updater keeps that preference, but the Quiet **About** page shows only **Check for updates automatically** and **Check now**).
- **The bundled CLI** has its own check against upstream's release feed. The app switches that off with `OPENCODE_DISABLE_AUTOUPDATE=1` (`preferApplicationEnvironment`, and in the server environment from `mollyServiceEnv`): the CLI updates with the app.

### Icon

`molly-quiet` generates the Molly icon (`packages/desktop/script/generate-icons.ts`, writes `icons/{dev,beta,prod}`), and the packaging already reads `resources/icons/*` copied from `icons/<channel>` by `script/copy-icons.ts`. So no hook is needed here: a build made after `molly-quiet` is merged has the Molly icon, one made before has OpenCode's. `electron-builder.config.ts` also keeps the Icon Composer package (`icons/prod/icon.icon`) for macOS 26, whose layer `molly-quiet` replaces.

## Prompts

`base.md`, `tools.md` and `compaction.md` are in `packages/core/src/plugin/molly/prompts/` and are compiled into the CLI binary. They were written from scratch for Molly. The built-in plugin `molly.prompt` (`core/src/plugin/molly/prompt.ts`):

- replaces the first system part with `base.md` for every agent whose own config has **no `system`**: `molly`, `build`, `plan`, `general` and the team roles. It registers after the model optimizers (`opencode.prompt.*`), so it also replaces upstream's model-specific additions;
- replaces the description of each tool that has a `## <tool>` section in `tools.md` (all eleven section names are real tool ids; the `Available subagents:` tail that the subagent tool adds is kept);
- replaces the compaction prompt with `compaction.md`;
- is switched off by `MOLLY_PROMPT=0` (checked on every request).

The team roles (`molly`, `scout`, `researcher`, `implementer`, `verifier`, `code-reviewer`, `advisor`) set `instructions`, not `system`. So `base.md` sits under **every** role, and the role text follows it. An agent from a user's config or an agent file that sets `system` keeps its own prompt. (A test asserts no team role sets `system`.)

Upstream's `explore` is the one stock agent that shipped its text as a `system`. The plugin `molly.prompt.explore` (registered after the config agent plugin) moves that text into `instructions` when it is still the stock text, so `explore` also gets `base.md` and keeps its read-only rules after it; a `system` the user set for `explore` is left alone. The hidden `title` and `summary` agents keep their own prompts on purpose: their output format is their whole job, and the compaction agent has `compaction.md`. `packages/core/test/plugin/molly/everywhere.test.ts` builds each agent's system parts the way a session does (`MOLLY_PROMPT_DUMP=<dir> bun test everywhere` writes them to files): `system[0]` is `base.md`, `system[1]` holds the role text, the harness rules appear once.

### Default agent

`molly` (the brain, shown as "Molly") is the default primary agent, and upstream's `build` is hidden from the selector, because Molly covers it. `plan` stays selectable. Both are set by the team plugin before the config agent plugin, so the user's config still decides: `default_agent: "plan"` (or any visible agent) picks another default, and `agents.build.hidden: false` together with `default_agent: "build"` brings Build back. A session that already runs `build` keeps it; only the listing hides it.

## Sandbox

`molly-sandbox` (macOS Seatbelt plus the permission classifier, see [sandbox.md](sandbox.md)) is **built in and on** in 0.1:

- registered in `core/src/plugin/internal.ts` through `fromPromise` (the plugin is written against the Promise API), **last** in `post`: repository and SDK plugins and config register before it, so none of them runs after it and can wrap the shell again or loosen a permission;
- in `guarded`: config `remove` operations (also `molly.*` and `*`) skip it, and a plugin that reuses the ID `molly.sandbox` does not replace it (the supervisor keeps the built-in, reports the other as `Duplicate plugin ID` and logs a warning);
- **modes per agent** (one table, `DEFAULT_AGENT_MODES` in `molly-sandbox/src/config.ts`, overridable from the user's `$MOLLY_HOME/sandbox/config.json`, see sandbox.md): the brain (`molly`, `build`) runs in `ask`, so a blocked command offers the approval card with "Allow once"; every role subagent (`scout`, `researcher`, `implementer`, `verifier`, `code-reviewer`, `advisor`) and the upstream `general` and `explore` run in `on` (strict): no escape, no card, the command fails with the sandbox error. The classifier is on for all. The sandbox sees agent IDs, not "executor" or "worktree" as concepts, so an executor that runs under an agent of its own must be listed in the user's config;
- fails closed: a throwing `create.before` hook fails the command, an exception in the classifier turns `allow` into `ask`, an invalid `mode` means `on`;
- only the user's own `$MOLLY_HOME/sandbox/config.json` (`~/.molly/...`) can set `mode: "off"`, for all agents or for some, and then it warns: once at start and once per agent in `decisions.jsonl` (`kind: "sandbox"`, `effect: "off"`);
- the automation shell action no longer resets the shell after the hooks (`automation/shell.ts`), so automations are wrapped too;
- it denies reading Molly's own secrets: the database (`opencode*.db`, `-wal`, `-shm`, whatever the channel's file name, and `OPENCODE_DB`), `auth.json`, the whole state directory (service password, process-daemon token) and `service*.json`, `secrets`, `opencode.json(c)` in the config directory, for both the `opencode` and the `molly` name. The `[molly-sandbox]` status shows in the session header ("Sandbox on").

Not covered by the guard, by design: what project config *starts* (local MCP servers, language servers, code of project plugins) is not a shell command and is not wrapped; see sandbox.md, "Known gaps". Formatters run under the session's profile.

The "load error" that the UI session saw (a plugin loaded by path from a compiled binary cannot resolve `@opencode/plugin` from its own directory) does not apply to a built-in plugin: its code is bundled into the CLI. I did not reproduce the exact message on the old binary (the plugin did not show up in its plugin list with the config key I tried); the built-in registration is what is tested, in the supervisor tests and in the packaged app (below).

## First run

A fresh Molly has no providers, no credentials and no user config: it does not read anything from OpenCode (that import is a later step). It has no free hosted models either (see "Privacy"): the start screen offers "Connect to 75+ providers", and nothing is sent anywhere until you connect one.

To add **OpenRouter**:

1. Create an API key at openrouter.ai (Keys).
2. In Molly: **Settings, Providers**, pick **OpenRouter** under "Popular providers" (or click "Connect to 75+ providers" on the start screen), choose **API key**, paste the key and confirm. The key is stored in Molly's own database (`~/.local/share/molly`), not in a file you edit.
3. Open a new session and choose a model of the provider next to the agent name ("Build") in the composer.

Prefer this to `OPENROUTER_API_KEY` in the environment: a key in the server's environment is readable by sandboxed commands (see the first note of sandbox.md), and the app logs a warning for it.

Where things live afterwards: user config `~/.config/molly/opencode.json` (same format as OpenCode's), sandbox settings and decisions `~/.molly/sandbox/`, data `~/.local/share/molly`.

## Privacy

What the packaged Molly sends, by default. Row ids are those of "Outbound to upstream" in [ui-cleanup.md](ui-cleanup.md). Use this text, shortened, for the release notes.

- **Your prompts and files** go only to the model provider you connect with your own key or your installed Claude Code, and nowhere else. Molly has no free hosted models and no account of its own; OpenCode Zen is available only with your own API key (B1). The OpenCode Console sign-in is switched off (B2, B3, B4).
- **What a provider sees about Molly:** `User-Agent: molly/<version>`; for OpenRouter and the other providers that ask for attribution, `HTTP-Referer: https://kitten.software/molly` and `X-Title: Molly`. No project identifier (the hash of your repository's origin remote is never sent). Session identifiers go in headers only to OpenCode Zen and Fireworks (its prompt cache); providers with prompt caching by request field still get the session's cache key in the body, as before (A4).
- **Model catalog:** Molly asks `models.opencode.ai` for the list of models and prices at start and every five minutes. It sees your IP address, the version, and that the request comes from Molly (A1). The list is bundled too, so it keeps working without the request.
- **Not sent:** no Google favicon requests for links in messages (A3); no changelog request after an update, Molly's notes ship inside the app (A2); no tips with tracking links (B7); no phone push relay (B13). No telemetry, analytics or crash upload.
- **Update check (B9):** at start and every 6 hours the app asks github.com for Molly's releases (`releases.atom`, `/releases/latest`, then `latest-mac.yml`, and the zip and blockmaps when there is an update), with `User-Agent: molly/latest/<version>/desktop`. GitHub sees your IP address, the version you run and that it is Molly; nothing else is sent. Switch the automatic check off in **Settings → About → Updates**.
- **Servers over SSH:** when you add one, that machine downloads Molly's CLI from this release on github.com. If it cannot, the app downloads the archive and sends it over SSH. GitHub sees the IP address of whichever machine downloads (B10). Nothing is fetched until you add a server.
- **Hidden for now:** WSL setup, because it would install the upstream CLI (B11); "Pair device" and remote access, which used a third-party tunnel and an app Molly does not have (B21).
- **What you start yourself still reaches the outside:** web fetch and search tools, MCP servers, `npm` plugins and formatters your config names (B14–B20). ChatGPT, xAI and Google AI plan sign-ins still identify themselves as OpenCode, because those providers check it.
- GitHub Copilot keeps the upstream client identity (its sign-in depends on it). A background service left running by an older build is replaced on the first start, so the new settings always apply.

## Release flags

Set by `MollyFlags.releaseDefaults` (`schema/src/config/molly-flags.ts`, see [flags.md](flags.md)): `sqlite_fts`, `full_codemode`, `codemode_agents`, `compaction_jobs` and `artifacts` are on in every build; `home_memory` and `project_overlay` are left to upstream's default, which is **off outside the `local` and `dev` channels**.

That is why the build channel matters: build the CLI and the desktop with `OPENCODE_CHANNEL=latest`. A `dev` build turns both leftover flags on. `FlagResolve.defaultsFromEnv` is the default of the `Flag.Defaults` service, so the server picks the molly defaults up with no wiring in the app. The server logs the result at start (`molly flags on: ...`, plugin `molly.flags-log`); the dry run below shows that line.

## Shipping a DMG

To hand Molly to other people it goes out as a signed, notarized DMG, built by GitHub Actions and attached to a **draft** release of `mollykitten/molly`. The same script runs on your Mac when Actions minutes run out. Nothing here publishes to upstream's channels (no npm, no R2, no Homebrew): [`molly-release.yml`](../../.github/workflows/molly-release.yml) only uploads an artifact and, on request, creates a draft release. That draft also carries Molly's own update feed (see "Auto-update"), which installed apps read only after you publish it. Upstream's own `release.yml` is not used.

| Piece | File |
| --- | --- |
| Workflow (tag `molly-v*` or manual run) | `.github/workflows/molly-release.yml` |
| Build, sign, notarize, DMG, update zip and `latest-mac.yml`, gates | `script/molly-release.sh` (the workflow calls it; so do you) |
| CLI archives for remote machines and `remote-cli.json` | `script/molly-release/remote-cli.sh` (the `remote-cli` stage, also part of `build`) |
| Update feed file, block map | `script/molly-release/latest-mac.sh` (plain bash, in `package`), `script/molly-release/blockmap.ts` (app-builder-lib, in the `feed` stage) |
| Entitlements, DMG layout and background | `script/molly-release/` (`background.png` is generated by `make-background.ts`) |
| Text of the release notes | `docs/molly/release-notes-template.md` |
| What's new in a version (optional, fills `{{whats_new}}`) | `docs/molly/notes/<version>.md` |

### One-time setup (you do this; the workflow cannot)

**Already set up for another app of the same Apple team?** Then steps 1–4 are done. A Developer ID certificate signs any app of the team, and one App Store Connect key notarizes all of them, so Molly uses the same `.p12`, its password and the same `.p8`. The secret names are the same as in that app's repository (`APPLE_CERT_P12_BASE64`, `APPLE_CERT_PASSWORD`, `APPLE_API_KEY_P8_BASE64`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID`). GitHub never shows a secret's value again, so they cannot be copied from one repository to the other: set them for Molly from the same files in steps 5 and 6.

Everything below needs your Apple ID and your hands. Nobody else should handle the certificate, its password or the API key, and none of it goes into chat, an issue, a commit or a command line (a secret typed as an argument stays in your shell history). `gh secret set NAME` without `--body` asks for the value and hides it, or reads it from stdin.

1. **Apple Developer Program.** Your membership is what makes the rest possible (<https://developer.apple.com/programs/>); Developer ID certificates and notarization need it.
2. **Create a "Developer ID Application" certificate.** In Xcode: Settings, Accounts, your team, Manage Certificates, `+`, Developer ID Application. (Without Xcode: <https://developer.apple.com/account/resources/certificates> with a certificate signing request from Keychain Access. Only the Account Holder can create this type.) The certificate and its private key now sit in your login keychain.
3. **Export it as a .p12.** Keychain Access, My Certificates, right-click "Developer ID Application: ...", Export, format `.p12`, with a password you choose. Export the certificate together with its key, not the certificate alone.
4. **Create an App Store Connect API key** for notarization: <https://appstoreconnect.apple.com/access/integrations/api>, Team Keys, `+`, access "Developer". Download `AuthKey_<KEYID>.p8` (Apple lets you download it once) and note the Key ID and the Issuer ID shown on that page.
5. **Create the protected environment `molly-release`, with yourself as the required reviewer.** The signing secrets live in it, so only a run that you approved can read them. In the browser: <https://github.com/mollykitten/molly/settings/environments>, New environment, name `molly-release`, tick Required reviewers and add yourself, and under Deployment branches and tags choose Selected branches and tags with the branches `molly-base` and `dev` and the tag pattern `molly-v*`. Or in a terminal (you run it; it needs no secrets):

```bash
gh api --method PUT repos/mollykitten/molly/environments/molly-release --input - <<EOF
{"reviewers":[{"type":"User","id":$(gh api user --jq .id)}],"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
EOF
gh api --method POST repos/mollykitten/molly/environments/molly-release/deployment-branches-policies -f name=molly-base -f type=branch
gh api --method POST repos/mollykitten/molly/environments/molly-release/deployment-branches-policies -f name=dev -f type=branch
gh api --method POST repos/mollykitten/molly/environments/molly-release/deployment-branches-policies -f name='molly-v*' -f type=tag
```

   Required reviewers on a private repository need a paid GitHub plan. If GitHub answers that with an error, create the environment without reviewers (still the place for the secrets, and the branch rules still apply); the workflow's own guard keeps manual runs on `dev` and `molly-base` either way.
6. **Add the five secrets to that environment**, each typed by you in a terminal:

```bash
gh secret set APPLE_CERT_P12_BASE64 --env molly-release --repo mollykitten/molly < <(base64 -i ~/path/to/developer-id.p12)
gh secret set APPLE_CERT_PASSWORD --env molly-release --repo mollykitten/molly
gh secret set APPLE_API_KEY_P8_BASE64 --env molly-release --repo mollykitten/molly < <(base64 -i ~/path/to/AuthKey_KEYID.p8)
gh secret set APPLE_API_KEY_ID --env molly-release --repo mollykitten/molly
gh secret set APPLE_API_ISSUER_ID --env molly-release --repo mollykitten/molly
```

7. Keep the `.p12` and the `.p8` in your password manager, and delete the loose files from Downloads. The `.p8` cannot be downloaded again; the certificate can be exported again from the keychain.
8. **For the local script**, store the same API key in your keychain once: `xcrun notarytool store-credentials molly-notary --key ~/path/to/AuthKey_KEYID.p8 --key-id <KEYID> --issuer <ISSUER-ID>`. Then `export MOLLY_NOTARY_PROFILE=molly-notary` when you run the script.

How the workflow treats the secrets:

- A **tag run must sign**. With none of the five secrets it fails at the first step, so a forgotten secret cannot ship an unsigned release.
- A **manual run** with none builds an **unsigned** DMG and says so (the file is named `Molly-<version>-arm64-unsigned.dmg`, the job summary, a notice and the release notes say "unsigned"). That is the only way to get an unsigned DMG from Actions.
- With only some of the five, any run fails and names the missing ones.
- The job runs in `molly-release`, so with a required reviewer every run, signed or not, waits for your approval first.

### Cutting a release

```bash
git tag molly-v0.1.0 && git push origin molly-v0.1.0
```

The tag starts the workflow, which builds, signs, notarizes, checks and drafts the release `molly-v0.1.0` with the DMG, its `.sha256`, the CLI archives for remote machines, the update zip, its `.blockmap`, `latest-mac.yml` (the last three on signed builds only) and the notes from the template. Look at the draft, then publish it on GitHub: from that moment installed apps of 0.4.0 and later see the update. Never publish an unsigned build, and never delete the assets of an older release (delta updates read its `.blockmap`). Re-running a tag run replaces the files of that draft; a published release is never touched. A version with a dash (`0.2.0-rc.1`) is marked a pre-release.

A manual run (Actions, molly-release, Run workflow) builds any version without a tag (default `0.0.0-ci.<run number>`) and uploads the DMG as a 14-day artifact; tick "draft release" to draft one too. Manual runs are accepted only on `dev` or `molly-base`, and GitHub only offers them for a workflow file that exists on the default branch (`dev`); a tag run uses the file at the tag. On a re-run of a draft, files of the other kind (`-unsigned` or not) are removed, so a draft never holds both. The draft job uploads its files one at a time with retries and has 180 minutes, since the draft is over a gigabyte; a file already on the draft with the same SHA-256 is not sent again, so re-running a job that stopped half way only sends what is missing.

### What the build does, and what stops it

1. `bun install` for darwin arm64, then the CLI (`OPENCODE_CHANNEL=latest`, `--single`) and the desktop build, then the CLI archives for remote machines (see below) and the desktop pack, as in "Build" below. The pack output is the unsigned `.app`, with `remote-cli.json` inside.
2. **Signed path:** first the darwin archive is signed and made again and `remote-cli.json` in the app rewritten (see below). Then every nested Mach-O file and bundle is signed deepest first with the hardened runtime and a secure timestamp (`opencode-cli` with its own entitlements), then the app. The app is zipped, notarized on its own and stapled.
3. The stapled app (unsigned path: the plain app) is zipped with `ditto -c -k --sequesterRsrc --keepParent` into `Molly-<version>-arm64-mac.zip`, and `script/molly-release/latest-mac.sh` writes `latest-mac.yml` for it (base64 SHA-512 and size). The DMG is laid out by `dmgbuild` (pinned with hashes in `requirements.txt`, installed with `pip --require-hashes` into a virtualenv) with the Molly icon as the volume icon and a background in the Quiet look. It writes the Finder layout itself, so it needs no Finder session.
4. **Signed path:** the DMG is signed, notarized in a second submission and stapled. If Apple does not answer `Accepted` for either one, the script prints Apple's log and fails.
5. Gates, each one fails the job: `codesign --verify --deep --strict` of the app (signed path: with the hardened-runtime flag and a Developer ID authority), `stapler validate` and `spctl --assess` of the DMG and of the app inside it, and for both paths: the app in the mounted DMG and the app unpacked from the update zip each have bundle id `software.kitten.molly`, the requested version, an `app-update.yml` with `provider: github`, `owner: mollykitten` and `repo: molly`, a valid signature (signed path: and a stapled ticket that `stapler validate` accepts), non-empty license files (`script/molly-release/check-licenses.sh`, see "License files"), and a `remote-cli.json` for the requested version that lists all five targets with the sha256 and size of the archives in `--out` (each archive's `package.json` carries that version too, and each has its `LICENSE` and `THIRD_PARTY_NOTICES`). The darwin CLI in its archive has a valid signature (signed path: Developer ID and hardened runtime).
6. A **launch check** starts the finished app in a throwaway home (`script/molly-smoke-launch.sh`) and waits for its bundled server to register. A hardened build that lacks an entitlement dies here, not on a stranger's Mac.
7. The SHA-256 is computed last (stapling changes the file) and written next to the DMG. The job summary and a notice annotation say "signed" or "unsigned".
8. The `feed` stage writes the zip's `.blockmap` with electron-builder's own `buildBlockMap` (`script/molly-release/blockmap.ts`) and fails when `latest-mac.yml` does not match the zip. It loads app-builder-lib from `node_modules`, so in Actions it runs only after the signing keychain is deleted; `script/molly-release.sh all` runs it last on your Mac.

Both the app and the DMG carry their own ticket, so a copy of the app dragged out of the DMG opens offline too.

### CLI for remote machines

Every release also carries Molly's CLI for the machines the app connects to over SSH, so nothing is installed there from upstream's npm packages.

| | |
| --- | --- |
| Archives | `molly-cli-<version>-<target>.tgz` for `linux-x64-baseline`, `linux-arm64`, `linux-x64-baseline-musl`, `linux-arm64-musl` and `darwin-arm64`. Each holds `package/bin/opencode` (mode 755), `package/package.json`, and `package/LICENSE` and `package/THIRD_PARTY_NOTICES` (the app's own `LICENSE` and `THIRD_PARTY_NOTICES.txt`, see "License files"; the app installs only the binary). The CLI's version and channel are the app's, so `opencode --version` on the remote machine answers the app's version. |
| Size | 120–135 MB per archive (the binary is 230–270 MB), about 650 MB for the five, on top of the DMG and the update zip. |
| Manifest | `remote-cli.json` in the app (`Molly.app/Contents/Resources/`): `version`, `baseUrl` (the release's download folder) and, per target, `file`, `sha256` and `size`. The app checks what it downloads against it, so the archive and the app must come from the same build. |
| Where | Attached to the release beside the DMG. **The draft must be published** before the app can download them: assets of a draft are not available at `baseUrl`. |

`build` makes them after the desktop build and before `pack`, so the manifest is in the app before it is sealed. It installs the other platforms' native packages with `bun install --frozen-lockfile --filter=@opencode/cli --os=darwin --os=linux --cpu=arm64 --cpu=x64 --libc="*"`, which leaves `bun.lock` as it is (the install inside `build.ts` would rewrite it, so the script passes `--skip-install`). That adds about 2 GB to `node_modules`, and a later plain `bun install` does not remove them; delete `node_modules` to get the space back. The desktop app packs the same with them there.

**Signing order.** The archive's hash is in the app, and the app is packed before there is a signing identity (the build runs without secrets). So the build pins the darwin archive with the compiler's ad hoc signature, and the `package` stage, when it signs, first checks the Linux archives against the manifest in the app, signs the darwin binary with the Developer ID identity, the hardened runtime and `entitlements/desktop-cli.plist` (as the bundled CLI), makes the archive and the manifest again, replaces the manifest in the app and only then signs the app. The darwin binary is not notarized: the app copies it over SSH, which sets no quarantine attribute. A signed `package` run changes the darwin archive in `--out`, so an `--unsigned` package after it fails on the hash; run `build` again.

To build one target without the desktop app (the archive and a `remote-cli.json` that lists it alone, unsigned), from the repository root with bun 1.4.4 first on `PATH`:

```bash
script/molly-release.sh remote-cli --version 0.5.0 --remote-target linux-arm64 --out dist/molly-remote-cli
```

Without `--remote-target` it builds all five. A plain `bun run pack` (dev builds, the "Build" steps below) has no `remote-cli.json`.

### License files

MIT and the licenses of what Molly bundles require their texts to travel with the app. A build puts them in `Molly.app/Contents/Resources/licenses/`:

| File | What it is | Where it comes from |
| --- | --- | --- |
| `LICENSE` | Molly and OpenCode, MIT | the repository's `LICENSE` |
| `THIRD_PARTY_NOTICES.txt` | the curated notices (OpenMono, Nerd Fonts, BetterOffice, the Office preview fonts, the Rust crates of the Office engines), the Bun runtime, then every npm package with name, version, license and license text | `packages/desktop/script/notices.ts`, run by `script/build.ts` |
| `LICENSE.electron.txt`, `LICENSES.chromium.html` | Electron and Chromium | the Electron zip; `afterPack` extracts them from the cached Electron zip (via `@electron/get`; the electron package's `dist/` is not needed) |

`electron-builder` does **not** put Electron's two files into a macOS `.app` (the zip keeps them beside `Electron.app` and only the `.app` is packed), which is why `afterPack` copies them. Windows and Linux builds keep them beside the executable. The files are written before packing and copied by `extraResources`, so they are inside the app before it is signed. They are excluded from the asar.

`notices.ts` walks `dependencies` from `packages/desktop` and `packages/cli` through the workspace packages, which also contribute their `devDependencies` (the renderer's libraries sit there). The result is a superset of what the bundlers inline: build tooling (`BUILD_ONLY` in the script) is not walked, and a package built for another OS or CPU is skipped. The curated part is read from `packages/app/src/settings/about/notices/`, so the file and the About dialog never differ. Packages that ship no license file are listed with the license their `package.json` declares, and the build prints how many there are. The Bun license is kept in `packages/desktop/licenses/bun-LICENSE.md` (from the Bun repository); refresh it when the Bun version in `packageManager` moves.

In the app, **Settings → About → Licenses** opens the folder in Finder (`FilesOpenLicenses`). Two gates fail the build when a file is missing, empty or lacks the OpenCode copyright line: `afterPack` (`script/verify-licenses.ts`) before signing, and `script/molly-release/check-licenses.sh` on the app inside the DMG. The two lists are the same; keep them so.

ripgrep is not part of the app: the CLI downloads it on first use (`packages/core/src/ripgrep/binary.ts`), so it is not redistributed.

### Entitlements

Files: `script/molly-release/entitlements/desktop.plist` (Electron and its helpers) and `desktop-cli.plist` (the bundled `opencode-cli`). They are the sets upstream OpenCode ships its own signed builds with, and each key is justified here:

| Key | Where | Why |
| --- | --- | --- |
| `com.apple.security.cs.allow-jit` | app, helpers, `opencode-cli` | V8 (Electron) and JavaScriptCore (the Bun runtime inside `opencode-cli`) compile JavaScript to machine code at run time. Under the hardened runtime that needs this key; without it the renderer and the server crash at start. |
| `com.apple.security.cs.disable-library-validation` | `opencode-cli` only | Bun loads native libraries (the terminal and FFI addons) that it is not signed together with. Library validation would refuse them. Electron and its helpers do not have this key. |
| `com.apple.security.device.camera`, `com.apple.security.device.audio-input` | app, helpers | Pages in the browser pane may ask for the camera or microphone, and `Info.plist` carries the usage texts. The hardened runtime blocks both devices unless these keys are present. Remove them (and the two usage texts) if Molly should not offer that. |

Left out on purpose:

- **`com.apple.security.network.client` and `.server`.** They are App Sandbox keys and do nothing in an app that is not sandboxed. Molly is not sandboxed (it runs your shell, git and `gh`; adding `app-sandbox` would break all of that), so its outgoing connections and the server on `127.0.0.1:47474` are not restricted by the hardened runtime. If App Sandbox is ever turned on, they are the first thing to add.
- **`sandbox-exec`.** Molly's command sandbox runs `/usr/bin/sandbox-exec`, a system binary, as a child of the server. The hardened runtime limits what the signed process itself can do (code injection, JIT, library loading), not which system tools it starts, and the Seatbelt profile that Molly applies to the commands is independent of the app's entitlements. No key is needed.
- `allow-unsigned-executable-memory`, `disable-executable-page-protection`, `allow-dyld-environment-variables`: not needed by the Electron version in use or by the Bun runtime in the way upstream ships it.

What is **not** verified yet: the unsigned path ships the pack output as it is (an ad-hoc signature without the hardened runtime), so it cannot exercise these entitlements, and no certificate existed when this was written. The first signed run decides it, and the launch check is the gate. If it fails with a crash report that names a code-signing or `MAP_JIT` reason, add the missing key to the matching plist.

### Runners, minutes and caches

- Default runner: `macos-26` (arm64, GitHub-hosted). Molly's icon is an Icon Composer package, which needs the macOS 26 toolchain; upstream builds its macOS apps on `macos-26` images for the same reason. Minutes on macOS runners are billed at ten times the Linux rate for a private repository, so a signed run costs roughly the build time times ten. Only the macOS job uses that rate: the draft-release job runs on `ubuntu-24.04`.
- Fast builds: `./.github/actions/setup-bun` restores Bun's package cache and installs only the darwin arm64 native packages. A tag run can only restore caches made on the default branch (GitHub's rule for caches and tags), so the first release after a lockfile change installs from the network.
- **Self-hosted runner.** On your own Mac, add it as a repository runner (Settings, Actions, Runners, New self-hosted runner, macOS, ARM64), then set the repository variable `MOLLY_RUNNER` to a JSON list of labels, for example `["self-hosted","macOS","ARM64"]`, or pass `runner` in a manual run. The Mac needs Xcode (26 or later), Python 3 and network access; Bun 1.4.4, Node and the dependencies are installed by the workflow itself. The temporary keychain lives in the runner's temp directory, is added to the search list for the run, and is deleted afterwards with your search list restored. Prefer a dedicated runner user on a Mac you also work on.
- **No Actions minutes at all:** `script/molly-release.sh --version 0.1.0` on your Mac does the same work (bun 1.4.4 first on `PATH`, the Developer ID certificate in your login keychain, `MOLLY_NOTARY_PROFILE` set). `--unsigned` skips signing and notarization, `--launch-check` adds the launch check. Output goes to `dist/molly-release/<version>/`. Upload the DMG to a draft release by hand: `gh release create molly-v0.1.0 --repo mollykitten/molly --draft --notes-file <rendered notes> <dmg> <dmg>.sha256`.
- **Intel (x64).** Not built: it needs a second macOS runner at the same rate, and the app is arm64 first. To add it, copy the job as `build-x64` on `macos-26-intel` with install flags `--os=darwin --cpu=x64`, make the artifact name distinct (`molly-dmg-<version>-x64`), and let the release job download both. The script already builds for the CPU it runs on and names the DMG after it.

### CI on the self-hosted runner

GitHub-hosted runners are unavailable while Actions billing is blocked, so the checks run on the owner's Mac.

- **Where.** The runner `workstation-molly` (labels `self-hosted`, `macOS`, `ARM64`, `molly`) lives in `~/actions-runner-molly` on the owner's work Mac and runs as a launchd service. A second runner for another repository sits in `~/actions-runner`; leave it alone.
- **What runs there.** The repository variable `MOLLY_CI_RUNNER` (a JSON list of labels, now `["self-hosted","macOS","ARM64","molly"]`) is read by `check` (`typecheck`), `check-test` (`affected` and the `unit (linux)` leg, which runs on macOS there and keeps its check name), `molly-docs`, `molly-docs-deploy` and the `release` (draft release) job of `molly-release`. The `build` job of `molly-release` has its own variable, `MOLLY_RUNNER`. The Windows unit leg, the browser suites, the compiled builds and upstream's other workflows stay on hosted runners.
- **Back to hosted runners.** Delete the variables: `gh variable delete MOLLY_CI_RUNNER --repo mollykitten/molly` (and `MOLLY_RUNNER` for the DMG build). Every job falls back to its original label (`ubuntu-24.04`, and `blacksmith-4vcpu-ubuntu-2404` for `typecheck`), so there is nothing to revert in the workflow files.
- **Restart the service.** `~/actions-runner-molly/svc.sh stop`, then `start`; `status` shows whether it is loaded. Jobs wait in the queue while it is stopped.
- **The boundary is the runner's job hook.** The repository is public, and a pull request from a fork runs its own copy of the workflows, so it can ask for this runner by label itself; nothing in a workflow file can prevent that. The hook [`script/ci/runner-job-guard.sh`](../../script/ci/runner-job-guard.sh) runs on the runner before every job (`ACTIONS_RUNNER_HOOK_JOB_STARTED` in `~/actions-runner-molly/.env`) and refuses it unless the repository is `mollykitten/molly` and, for `pull_request*`, `workflow_run` events and comments on pull requests, the code comes from this repository, not from a fork. The copy that runs lives outside `_work` (`~/actions-runner-molly/hooks/job-started.sh`), because a file under `_work` can be replaced by a pull request; copy the script there again after every change (the header of the script has the commands). In the workflows, a pull request from a fork is also sent to a hosted runner, so it fails on billing instead of waiting for the Mac. The repository's fork-approval policy (`first_time_contributors`) is only a second layer.
- **Isolation is housekeeping, not security.** The runner is permanent and shares the machine with the installed Molly (port 47474, `~/.local/share/molly`, `~/.config/molly`, `~/.local/state/molly`, `~/Library/Application Support/ai.molly.desktop*`). The composite action `.github/actions/isolate-runner` runs after checkout in every job on `MOLLY_CI_RUNNER` and, on a self-hosted runner only, points `HOME` and the four `XDG_*_HOME` folders at `$RUNNER_TEMP/mci` (wiped at the start of each job). That keeps a job from damaging the owner's files by accident, for example `git config --global`, a Bun link or a test that writes to its home. It does not stop code that is run on purpose: a job runs as the owner's macOS user and can read or write anything that user can. `HOME` moves too because `oven-sh/setup-bun` symlinks Bun into `$HOME/.bun/bin`. Bun, npm and uv download caches live in the runner's tool cache (`_work/_tool/molly-ci-cache`), which keeps them between runs without touching `~/.bun` or `~/.npm`; the release jobs use their own folder (`molly-release-cache`), which pull request jobs never write. Node and Bun come from the setup actions and Python from uv (`actions/setup-python` is not used: on macOS it installs Python system-wide with `sudo`). The unit tests start no Electron. Keep the short folder name: the sandbox tests open unix sockets under `$HOME`, and a longer path pushes them over the socket path limit.
- **Release build.** The `build` job of `molly-release` runs isolated like the rest and keeps the real home in `MOLLY_REAL_HOME`; only the keychain steps (stale-keychain cleanup, certificate import, Package, Remove signing keychain) put it back, because the user keychain search list lives there. Package runs with the real home so `codesign` and `notarytool` see the temporary keychain, with dmgbuild's virtualenv in the release cache. The Remove step takes only its own keychain out of the search list as it is at that moment, so a change the owner made during the build stays. The Bun install step has its own `HOME`, so `~/.bun/bin/bun` is never replaced. A throwaway probe job checked that `~/.bun/bin/bun` and the keychain search list were identical before and after `setup-bun`; the signing path itself cannot be tested without the secrets.
- **Tools the tests need.** The runner's service has no Homebrew on `PATH`, so the unit leg puts two tools there itself: ripgrep (Homebrew's, or the pinned build the app uses) and Homebrew's Bash, because tests of `@opencode/core` use syntax that Apple's Bash 3.2 rejects. If the step warns that Bash is missing, run `brew install bash` on that Mac.
- **Left out of the unit leg here (temporary).** On the self-hosted runner `bun turbo test` skips `@opencode/tui` (its find-highlighting test waits 20 render passes for syntax highlighting, which arrives later on macOS) and `@opencode/gui-plugins` (a Chromium test times out when other packages run alongside it; it passes alone). Hosted runners run both. Remove the two `--filter` flags in `check-test.yml` once those tests pass on the Mac: rerun `bun turbo test --filter=@opencode/tui --filter=@opencode/gui-plugins` there, or the upstream tests are fixed. The packed-SDK check is skipped in this repository: `@opencode/core` depends on private `@molly/*` packages, so it cannot pass.

### Security notes

- The workflow runs on tags and manual runs only, never on pull requests, and only people with write access can start either. Manual runs are limited to `dev` and `molly-base`; the environment's branch and tag rules repeat that where GitHub enforces it.
- The secrets belong to the protected environment `molly-release`: a run reads them only after you approved it (when the plan allows required reviewers), and only from a branch or tag the environment accepts.
- The build steps (`bun install`, `bun run build`, `bun run pack`) run repository code and get **no** secrets, and the certificate is imported **after** them, so none of that code runs while the Developer ID key sits in an unlocked keychain. The API key is passed only to the Package step. One job does everything, unlike upstream's, which splits build and signing; the price is that a compromised dependency could in theory tamper with the runner between the steps. A second job on a second macOS runner would close that, at twice the minutes and a 760 MB artifact transfer.
- The script drops the three App Store Connect variables from its environment as soon as the notarytool arguments exist, so `dmgbuild` and the launched app never see them. The key file itself stays until the script exits, then is deleted.
- `dmgbuild` and its two dependencies are installed with `--require-hashes` from `script/molly-release/requirements.txt`.
- The certificate's password is never on a command line: `security import` can only take a password as an argument, so the `.p12` is first re-exported with `openssl` (which reads the real password from the environment) under a random one-time password, and only that one-time password appears in an argument. Because `/usr/bin/openssl` is LibreSSL, the file imports cleanly.
- The certificate goes into a temporary keychain that holds only that identity, with a random password, and is deleted in a step that runs even when the build fails. The `.p12` and the API key file are deleted as soon as they have been used. A self-hosted runner also clears a keychain that a killed earlier run left in the search list, at the start of the job.
- Releases are drafts. The workflow cannot publish one.
- Upstream's other workflows (`release.yml` with its six-hourly schedule, the deploy and triage workflows) are still in `.github/workflows` and still active in this repository; they are not part of this setup.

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

`OPENCODE_CHANNEL=latest` maps to the desktop's `prod` channel (bundle id `software.kitten.molly`, "Molly"). Without it the desktop builds the `dev` channel ("Molly Dev", `software.kitten.molly.dev`) and the CLI gets the branch name as its channel.

Output: `dist/desktop/opencode-desktop-mac-arm64.app.tar` at the repository root (about 760 MB), holding `Molly.app`. It is unsigned, so macOS asks once ("Open Anyway" in System Settings, or `xattr -dr com.apple.quarantine Molly.app` for a copy that came through a download).

Build timings on an M-series laptop: CLI about 4 minutes, desktop build about 1, pack about 1. The bundled CLI is `Molly.app/Contents/Resources/opencode-cli` and reports `opencode v0.1.0`.

### Smoke test of the final build

Made on the build above (`ai.molly.desktop`, channel `latest`, `0.1.0`), unpacked to a local folder (`<dist>/0.1.0/Molly.app`), started directly (`open` drops the environment) under a temporary home that is **not** inside any temp directory (the sandbox allows writes under `/tmp`, `/private/tmp` and `os.tmpdir()`, so a home there would make a "write outside the worktree" test pass for the wrong reason):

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
| Update feed | no `app-update.yml` (this dry run predates the feed of 0.4.0); the main log says `auto updater disabled, app-update.yml is missing`. A 0.4.0+ prod build has the file and does not log that line |
| Flags | server log: `molly flags on: artifacts, codemode_agents, compaction_jobs, full_codemode, sqlite_fts`, all from `default`; no `home_memory`, no `project_overlay` |
| UI | the start screen is the Quiet one (screenshot below); the session header shows "Sandbox on" (the status RPC reaches the window) |
| Real OpenCode | `~/Library/Application Support/ai.opencode.desktop` unchanged during the run; no `~/.opencode` |
| Quit | main process and service stopped by their pids, nothing of Molly's left running |

The start screen of this build was checked on screen; the screenshot was not kept.

**Not captured:** the Design panel and the Team section. The window of a background Electron app stops repainting, so after the first frame the captures went stale, and full-screen control was not approved while the user was away. The panels are tested in their own packages, and `team.md` and `ux-map.md` describe them; a screenshot of each is still owed.

Along the way the dry runs found and fixed: the service not starting on OpenCode's port; the app dying at start when the seeded directory did not exist; automations running outside the sandbox (`automation/shell.ts`); a plugin with the sandbox's ID replacing it; channel-named secret files not on the deny list; and core tests writing into the real `~/.molly/sandbox` (they now get their own `MOLLY_HOME` with the sandbox off, in `core/test/preload.ts`).

Not tested: a real model request with the prompts or through the agent's `shell` tool (the profile has no provider), the classifier in the packaged app, Linux and Windows.

## Merge with `molly-quiet` (done)

`molly-quiet` (PR #1) is merged into `molly-base`, and this branch merges it. Three files conflicted because both change display names; the resolution keeps the identity file's values: `identity.ts` and `identity.test.ts` as on this branch, and in `electron-builder.config.ts` `productName: mollyProductName(...)`, `publish: null` and quiet's `macDisplayName(...)` for `CFBundleDisplayName`. The Molly icon comes with quiet's files.

## Checks before handing a build out

Run the app from its own path with a temporary profile (see the dry run notes) and check:

- `~/Library/Application Support/ai.opencode.desktop` is untouched, and an installed OpenCode's server (pid, port) is still running unchanged;
- the app's own data is under `software.kitten.molly` (here: the temporary profile), with the server's data in `~/.local/share/molly` and its neighbours, and no directory named `opencode` created under the profile's `.local`, `.config` or `.cache`;
- `Contents/Resources/app-update.yml` exists and names `provider: github`, `owner: mollykitten`, `repo: molly` (a dev or beta build has none);
- the release has `Molly-<version>-arm64-mac.zip`, its `.blockmap` and a `latest-mac.yml` whose `path` names that zip, and the previous release still has its own;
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

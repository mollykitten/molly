# FAQ and troubleshooting

Short answers to the questions that come up most. Each answer says what to do or where to look.

## Where does Molly keep its data and logs?

Your own setup (instructions, agents, skills, MCP servers, the sandbox, team slots and what Molly learned) lives in `~/.molly`, or wherever `MOLLY_HOME` points. Change it in Settings, not by hand: see [Where settings are stored](settings.md#where-settings-are-stored). Sessions, provider keys and the rest of the server data live in `~/.local/share/molly`, `~/.config/molly` and `~/Library/Application Support/software.kitten.molly`. Window logs are in `~/Library/Application Support/software.kitten.molly/logs/`, one folder per launch, and the server log is `~/.local/share/molly/log/opencode.log`. Start the app with `MOLLY_STARTUP_TRACE=1` to get the full set of window logs.

## How do I run the setup again?

Open **Settings → About** and press **Run setup again**. The window reopens the first-run setup right away, and you can skip any step. **Import from Claude Code** in the same section brings in your Claude Code setup at any time.

## Can I keep Molly next to OpenCode?

Yes. Molly has its own folders, its own service registration and its own app identifier, so an installed OpenCode is left alone. The two apps use different ports for their background services and can run at the same time.

## What does Molly send out?

Molly has no telemetry and no analytics. Your provider key goes only to the provider it belongs to. Outgoing requests carry the `User-Agent` `molly/<version>`. The model catalog is fetched from `models.opencode.ai`, which sees your IP address and the server version.

## Why is Molly still running after I close the window?

The built-in server runs as a background service and outlives the window, so your sessions, terminals and MCP servers keep going. To stop it, end the process whose pid is in `~/.local/state/molly/service.json`.

## macOS refuses to open Molly

Releases are signed and notarized, so macOS opens Molly after one confirmation. If it refuses, download the DMG again from [GitHub Releases](https://github.com/mollykitten/molly/releases/latest) and check it against the `.sha256` file next to it: see [Check the download](getting-started/install.md#check-the-download).

## Does Molly update itself?

Yes, since 0.4.0. Molly checks [GitHub Releases](https://github.com/mollykitten/molly/releases/latest) at start and every six hours, downloads the update in the background and asks you to restart. Switch the check off in **Settings → About → Updates**. Versions 0.3.x cannot do this: install 0.4.0 once by hand from the DMG. [Release notes](release-notes.md) list what changed. On the next launch the new version replaces the old background service.

## Why is the first launch slow?

macOS checks a freshly installed app and its bundled binary on first run, which adds a second or two. It happens once after each install or update.

## I see "No model is connected"

Molly needs a model to answer. Connect one with an API key or a subscription: open **Settings → Providers**, or press **Add the key** on **Settings → Models** to add an OpenRouter key. For Claude Agent, run `claude auth login` in a terminal first. See [Models](getting-started/models.md).

## The agent cannot reach a folder or the network

Every shell command runs in a sandbox that can write only inside the session worktree, the temp folder and the cache folders. Network access is a switch in **Settings → Safety**. See [Sandbox](concepts/sandbox.md) for what is allowed.

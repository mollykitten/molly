# Settings

Every setting lives in one window. Open it with ++cmd+comma++ or the command **Open settings**, and close it with ++escape++ or **Back to the app**. This page lists the pages in menu order and what each one controls.

## Appearance

Theme, live background and accent for all Molly windows, plus language, fonts, zoom and notifications. Changes apply immediately.

![Appearance settings with theme, background and accent](images/settings-appearance-light.webp){ .shot .only-light }
![Appearance settings with theme, background and accent](images/settings-appearance-dark.webp){ .shot .only-dark }

| Setting | What it does | Default |
| --- | --- | --- |
| Theme | **Dark**, **Light** or **Match system**. | |
| Background | The animated background: **Off**, **Cats**, **Whales** or **No creatures**. | **Cats** |
| Accent color | Color of the send button and links: Mint, Peach, Lavender, Lemon or **Custom**. | Mint |
| Field brightness, Character density, Creature brightness | Three sliders for the background. **Reset to defaults** restores them. | 0.06, 35%, 24% |
| Language | Interface language: **System**, **English** or **Русский**. | **System** |
| Reduce motion | **System**, **On** or **Off**. | **System** |
| Zoom | Scale of text and controls, from 50% to 200%. Desktop app only. | 100% |
| UI Font, Code Font, Terminal Font | A font family name for each area. | Empty |
| Notify when a session finishes | A system notification when a session ends its turn. | On |
| Notify when a session needs approval or an answer | Approvals, sandbox requests and questions. The Dock badge counts them. | On |
| Notify when a session fails | A notification when a session stops with an error. | On |
| Show session names in notifications | Turn it off to see only what happened. | On |
| Play a sound | A short sound with each notification. | Off |

To switch the language, open **Appearance → Interface → Language**.

## Models

Which model does what: roles and the slots they draw from, routing for routine calls, spend caps, and the profiles that tune each model. If no model is connected, the top of the page offers **Add the key** for OpenRouter. See [Models](getting-started/models.md) for the setup.

| Section | What it does |
| --- | --- |
| Roles | Each role runs on the model you pick. A role with none of its own takes its slot's model, then the model of the session that started it. |
| Slots | A role asks for a slot, not a model. Change a slot and every role of that kind follows. |
| Routing | Send routine calls, such as titles and summaries, to a cheap model. Your main turn always uses the model you picked. |
| Spend caps | A cap stops new model calls per session, per day or per month. A project's cap can only lower yours. |
| Profiles | How each model is tuned. Read-only here: edit the files to change them. |

## Usage

How much of your subscription window is left, what your API keys have spent, and what each session cost. See [Usage and limits](guides/usage.md).

| Section | What it shows |
| --- | --- |
| Limits | What each provider reports. Press **Refresh** to update. |
| Spend | What Molly counted across all providers, today and this month. |
| By day, By session | Spend per day and per session. |

## Projects

A project is a repository: every clone and worktree of one repository is the same project. A folder without git is a project too. The sidebar groups sessions by project, and each project has a name and an icon. **Projects** lists them, opens the editor for each one, and **Import presets from Claude** turns presets from Claude Desktop into project settings. You can also open a project's settings with **Project settings** in the menu of its group in the sidebar. See [Sessions](concepts/sessions.md).

| Field | What it does |
| --- | --- |
| Name | How the project appears in the sidebar and in **Where to work**. |
| Worktree | Start new sessions in their own git worktree of the main folder. You can still turn it off for one session. |
| Branch | The branch a new worktree starts from. Empty means the current branch. |
| More folders | Extra folders sessions of this project can read and write. Each has its own worktree switch and branch. |
| Model, Effort | The model and effort a new draft starts with, unless you pick your own. |

Extra folders are writable for the agent, so add only folders you want it to change. An imported preset replaces the settings of the project its folder belongs to.

**Where to start a new session** decides where **New session** opens: in the **Last project** you worked in, or in **Default Project** (`~/Documents/Default Project`). When that folder is gone, it opens in the last project.

The branch prefix (`molly`) is one setting for all projects.

!!! note "Environments are gone"
    Earlier versions had environments. Molly moved each one into the project of its main folder once and showed a notice. If several environments pointed at one repository, the one used last was kept; the others are in `~/.molly/environments.json.bak`, and `~/.molly/projects-migration.json` lists what happened to each.
## Providers

The services your models run on. Molly stores a key on this computer and sends it only to the provider it belongs to. **Connected** lists what you have, with a **Disconnect** button. **Connect a provider** takes an API key from the provider's own account page. For Claude Agent, run `claude auth login` in a terminal first. See [Models](getting-started/models.md).

## Forges

Where your pull requests live. Molly keeps no token: it uses the `gh` and `glab` login already on this computer. `github.com` and `gitlab.com` are built in. To add a self-hosted GitHub or GitLab, fill in **Host** and **Type**, press **Add**, then run the shown sign-in command in a terminal and press **Check**. See [Git and pull requests](guides/git.md).

## Extensions

The MCP servers agents can call, the plugins that run in Molly's server, and the skills they can load. **Import from Claude Code** copies your setup from there. Anything whose content differs from what you approved appears under **Needs review** and does not load until you approve it. See [Extensions](guides/extensions.md).

## Shortcuts

Press a key field to record a new shortcut. ++escape++ stops recording, ++backspace++ removes the shortcut. **Reset** restores one action, **Reset all to defaults** restores all. The system keeps a few shortcuts for itself, such as ++cmd+q++ and ++cmd+w++.

## Safety

What agents may run, and who confirms that work is done. Cards in the chat can allow one thing once. Only this page changes the rules.

![Safety settings with sandbox and checks](images/settings-safety-light.webp){ .shot .only-light }
![Safety settings with sandbox and checks](images/settings-safety-dark.webp){ .shot .only-dark }

| Setting | What it does | Default |
| --- | --- | --- |
| Default mode | The permission mode a new session starts in: **Manual**, **Accept edits**, **Plan**, **Auto** or **Bypass permissions**. | **Manual** |
| Network | Whether commands can reach the network. Turning it off also blocks local servers. | On |
| Keychain | Whether commands can use the keychain. | Off |
| Gray cases | A cheap model looks at commands the rules cannot read. | On |
| Checks | Who is checked when a session finishes: **Executors**, **Always** or **Off**. | **Executors** |
| Rounds before asking you | How many review rounds pass before Molly asks you. | 3 |

Every shell command runs in a sandbox, and a project config cannot turn it off. See [Sandbox](concepts/sandbox.md) and [Permission modes](concepts/permission-modes.md).

## Bench

Bench sits under the **Developer** heading. It holds private tasks mined from your own repositories, so you can compare a prompt, a skill set or a model before you switch. **Runs** lists finished runs and **Compare** sets two of them side by side. Start runs from the command line: `bun bench/run.ts run`. At the bottom, **Run commands without the sandbox** turns the sandbox off for every agent after a confirmation.

## About

The version, with a **Copy** button, links to the OpenCode license and third-party notices, and the **Setup** section. There **Import from Claude Code** brings in your setup, and **Run setup again** reopens the first-run setup.

Under **Updates**, **Check for updates automatically** looks for a new version at start and every six hours, and **Check for updates** with **Check now** looks at once. A downloaded update waits for you in the dialog **Update Ready**: **Restart** installs it, **Later** keeps it for the next start. See [Update](getting-started/install.md#update).

## Where settings are stored

Molly keeps your own setup in `~/.molly`. Set `MOLLY_HOME` to move it. Settings is the place to change it: agents never write there, and Molly does not read her settings from `opencode.json`, `.opencode/` or `~/.config/opencode`.

| Path in `~/.molly` | What it holds | Changed in |
| --- | --- | --- |
| `mcp/servers.json`, `mcp/trust.json` | MCP servers and the ones you approved | **Extensions** |
| `skills/<id>/SKILL.md` | Skills | **Extensions** |
| `agents/<id>.md` | Your own agents | **About → Import from Claude Code**, approved under **Extensions → Needs review** |
| `extensions/approved.json`, `extensions/disabled.json` | What you approved and what is turned off | **Extensions** |
| `AGENTS.md` | Instructions for every session | **About → Import from Claude Code** |
| `projects.json` | Project settings: extra folders, worktree, branch, model | **Projects** |
| `sandbox/config.json` | The sandbox | **Safety** |
| `team/slots.json`, `routing/` | Slots, routing and spend caps | **Models** |
| `learned/` | What Molly learned | The **Memory** screen |

Provider keys are not files: Molly keeps them in her database on this computer. A project can add its own settings in `.molly/*.json`, for example `.molly/verify.json`, and an MCP server a project declares loads only after you approve it.

## Keyboard shortcuts

These are the defaults on macOS. Change any of them in **Settings → Shortcuts**, where the full list lives.

| Action | Shortcut |
| --- | --- |
| Search everything | ++cmd+k++ |
| Open settings | ++cmd+comma++ |
| Toggle sidebar | ++cmd+shift+b++ |
| New session | ++cmd+t++ or ++cmd+n++ |
| Close tab | ++cmd+w++ |
| Reopen closed tab | ++cmd+shift+t++ |
| Search sessions | ++cmd+shift+f++ |
| Search projects | ++cmd+shift+o++ |
| Focus input | ++ctrl+l++ |
| Choose model | ++cmd+apostrophe++ |
| Cycle agent | ++cmd+period++ |
| Open file | ++cmd+p++ |
| Toggle review | ++cmd+shift+r++ |
| Toggle bottom panel | ++cmd+j++ |
| Stop session | ++escape++ |

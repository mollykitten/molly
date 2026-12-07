# Bringing your setup from Claude Code

First run shows a short setup (`quiet/onboarding/`), and **Settings → Extensions → Import from Claude Code** (also in
About) opens the same import screen at any time. Everything it brings over is a **copy** in `$MOLLY_HOME`; nothing in Molly
points at a file of Claude's afterwards, and Molly never reads `~/.claude` on its own.

## The first-run setup

`quiet/onboarding/`: a full-window overlay of six steps, each of which can be skipped, with progress ("Step 2 of 6") and a way
back: welcome (the mascot, "Molly by kitten.software"), models (the Claude subscription: `claude auth login` in a terminal, then
"Check again", which re-reads the server's answer and, when Claude Agent is not chosen yet, chooses it, as the Providers page does;
Molly never reads Claude's credentials; below it the API keys of the Providers page), project folders (added without starting a
session), the default permission mode (Manual, Accept edits, Plan, Auto, Bypass; Bypass asks twice), the theme (applied at once)
and the import below. The state is one file on the server, `$MOLLY_HOME/onboarding.json` (RPC `molly.onboarding`), so it is the
same answer for every window; finishing and skipping both count as done. A server that does not answer, or answers "done", shows
nothing. **Settings → About → Run setup again** resets it and opens it at once.

The permission-mode step is a stand-in until the permission modes land (`quiet/onboarding/modes.ts`, `applyDefaultMode` is a
no-op with a TODO); it lists the same five modes and does not touch the composer or Settings → Safety.

## What is read from Claude's files, exactly

Only when the import screen is open (the RPC `molly.claude-import.scan`, called by the window; `apply` re-reads the same
files). `home` is a parameter of every reader (`claude-import-sources.ts`), so tests and the e2e run on a made-up home.

| File | What is taken |
|---|---|
| `~/.claude/CLAUDE.md` | the whole text |
| `~/.claude/agents/*.md` | name, description, `tools`, `disallowedTools`, `model`, `color`, the body; the other header keys are listed as "not carried over" |
| `~/.claude/skills/<name>/` | the folder's regular files (SKILL.md and what comes with it) |
| `~/.claude/settings.json` | **only** `enabledPlugins` |
| `~/.claude/plugins/installed_plugins.json` | the install path of each enabled plugin (only a path inside `~/.claude/plugins` is followed) |
| `<plugin>/.claude-plugin/plugin.json` | **only** `skills` (extra skill folders, inside the plugin) |
| `<plugin>/skills/*/` | the enabled plugin's skill folders, as above |
| `~/.claude.json` | **only** `mcpServers` and `projects.<folder>.mcpServers` |
| `~/Library/Application Support/Claude/claude_desktop_config.json` | **only** `mcpServers` |
| `~/Library/Application Support/Claude{,-Home}/ccd-session-presets.json` | the presets (the existing import of #41, the Presets tab) |

Never read: `~/.claude/.credentials.json`, the keychain, `oauthAccount` and every other key of `~/.claude.json`, transcripts
(`~/.claude/projects`), history, backups. A test puts such files in a made-up home and checks that no secret in them shows up
in any result.

How a file is read: `lstat` first. A **symbolic link is not followed** (not for a file, not for a folder, not inside a skill),
a file that is not regular or is over its limit is refused (1 MB for text, 4 MB for the small json files, 32 MB for
`~/.claude.json`; a skill: 200 files, 1 MB each, 8 MB in all). A file that is not what it should be is one problem in **fixed
words** ("It is not valid JSON."): an error message that quotes the file is never shown or logged. Agent and skill headers must open with
exactly `---` (gray-matter would run a language named after the dashes, such as `---js`), must be under 64 KB, and use no YAML
anchors or aliases. The same `---js` hole existed in `ConfigMarkdown.parse`, which reads a repository's own agent, skill and
command files; it is closed there too (the js engines refuse), with a test. Hidden files of a skill folder (`.env`, `.npmrc`)
are left behind.

`~/.claude.json` has to be parsed whole to reach two keys (JSON has no partial read). What leaves the function is those two
tables turned into servers; every other key is dropped there and is never returned, stored or logged. The answer to the
window carries no secret value: an MCP item only names its variables and headers ("2 secrets hidden: API_KEY, Authorization"),
its command is shown with every argument that could be a secret hidden (`NAME=value` anywhere, the word after `-e`, `--env`,
`-H`, `--header` or a `--token`-style flag, credentials in a URL, `Bearer …`, key-like words) and its URL without credentials
and query. The hash of an MCP item is keyed with a value that exists only in the server's process, so it is no oracle for
guessing a short secret. A project's server whose command or URL holds anything of that kind is not written into the
repository.

## Where it goes

| From | To |
|---|---|
| CLAUDE.md | `$MOLLY_HOME/AGENTS.md`, the global instructions of every session (replace, or keep both: appended after a rule line) |
| an agent | `$MOLLY_HOME/agents/<id>.md`, Molly's own header (`mode: subagent`, the mapped `model`, what Claude said as `claude-*` keys), the body as it was |
| a skill | `$MOLLY_HOME/skills/<id>/…`, file for file, written as a whole (no half skill is ever there) |
| a global MCP server | `$MOLLY_HOME/mcp/servers.json`, the file the Extensions page keeps (0600, secrets included: the server needs them to start it) |
| a project's MCP server | `<project>/opencode.json[c]` under `mcp.servers.<name>`, comments and other keys untouched; goes through the approval of #36 the first time the project opens. A server that carries a secret or something that looks like one (an environment value, a header, credentials or a key in the command or the URL), a folder that is Molly's data or the home folder (or holds it), or one that is not there is **not** written: it is listed as blocked, with the reason |
| what was imported | `$MOLLY_HOME/imports/claude.json`: key, hash, time, where it went |
| what was approved | `$MOLLY_HOME/extensions/approved.json`: the digest of each skill, agent and server written, when and where from (see `docs/molly/extensions.md`) |

All of it is in `$MOLLY_HOME`, which agents cannot write. The agents and skills are loaded by `molly.claude-import` before the
config plugins, so a project's own definition of the same id wins.

An item is shown against what Molly has: `new`, `same` (identical copy, not tickable), `changed` (imported before, Claude's file
has changed since: replace by default), `exists` (yours, not from an import) and `built in` (a Molly agent or skill, e.g. an
agent called `scout` collides with the role). Importing over any of the last three needs "replace" or "keep both"; a plain
"import" is refused. Nothing is ticked by default. `apply` is sent the hash the screen showed; an item that changed in the
meantime is skipped. Two items that would land on one agent id, skill id or server name (the same server in Claude Code and
Claude Desktop) are shown as a conflict with each other. A copy kept with "keep both" does not take the original's place in the
record.

### Digest and the approval

Each agent, skill and global server card shows a short digest (12 hex characters) of what Molly would keep: the files of a
skill, the agent file as Molly writes it, a server's command and the names and keyed fingerprints of its variables (never a
value). Ticking and applying is the approval: `apply` records the digest of what it wrote, read back from `$MOLLY_HOME`, so the
card's digest and the recorded one are the same. Molly checks it each time it loads the extension; a file edited afterwards
shows as "Changed" on the Extensions page and is not loaded until you review it there. Importing again goes through the card
again, because a copy that differs is `changed`, and replacing it records the new digest. A copy kept with "keep both" is
approved under its own name; its card shows the digest of the original name, because the agent file carries its name.

### Models of an agent

`claude-agent/<same family>` when Claude Agent is connected; otherwise haiku → the `fast` slot's model, sonnet → `standard`,
opus (and fable) → no model of its own, so it runs on the brain's. A value that names none of them is left empty with a note.
`inherit` is nothing.

### Tool limits of an agent

`tools:` is an allow-list in Claude. Imported, what it leaves out is denied (`edit`, `patch`, `write`, `shell`, `webfetch`,
`websearch`, and `subagent` when `Task` is not listed, so a limited agent cannot hand work to a free one), `Bash(rg *)` keeps only
that command pattern, `disallowedTools` denies (a denied `Bash(rm *)` carries over, other patterns are said not to). The
rules are applied twice: with the agent, and again by `molly.claude-import.guard` after the config plugins and the team guard,
so a global `allow` in the user's config cannot lift them (the last matching rule wins). The guard only repeats rules the Claude
file produced: it can narrow an agent, never widen it. MCP tools are not limited by a tool list.

## Live reading is gone

Upstream OpenCode read two things of `~/.claude` on every start, and nothing else: `~/.claude/CLAUDE.md` (as the global
instructions when there is no global `AGENTS.md`) and `~/.claude/skills` (as a skill root, through the "claude" source of the
config). It never read `~/.claude/commands`, `~/.claude/agents`, settings, hooks or plugins, so no other kind of thing was lost.
Under the Molly brand (`OPENCODE_BRAND=molly`) those two are not read any more: the global instructions are
`$MOLLY_HOME/AGENTS.md`, and `~/.claude` is not a skill root. A project's own `.claude/` and `CLAUDE.md` still count. What the
user wants from `~/.claude` comes over through this import, as a copy.

`~/.agents` is closed the same way: it is not a skill or agent root under the Molly brand.

Which project folders count. Upstream walks from the working directory up to `/` and reads a `.claude` or `.agents` in every
directory on the way. Under the Molly brand only the project's own count: the project root (the git worktree root, or the
folder itself when it is not a repository), every directory below it down to the working directory (a package in a monorepo),
and nothing above the root. So `~/dev/.claude`, `/.claude` and the account's own `~/.claude` and `~/.agents` are never
read as a project's, whether the repository sits under them or not. Two guards sit behind this. The account's home is found
through the passwd entry, not `$HOME` (a wrapper or a test can point `$HOME` elsewhere while the project still lies under
the real home). If even that cannot be read, the home is a guess (`os.homedir()`, `$HOME`, the server's `global.home`), and
only the project root and the working directory count, not the directories between them. Without the Molly brand nothing
changes: upstream's walk and `~/.agents` stay as they were.

A person who used Molly before and had something picked up this way is told once. When the setup has not been done and the
server already has sessions (`molly.onboarding.get` answers `existing`), the window does not open the setup under them: it tells
the server the setup is done and shows a card, "Bring your setup from Claude Code" (Import… / Not now), once. Nothing is read
for the card. "Run setup again" in About is still there. The import screen says what it does not bring over: custom commands,
hooks, Claude settings, memory and history, and the plugins themselves (only the skills of plugins that are on).

Sessions on the server are the only sign of a returning person. The window's own projects are not one: on a first start the
desktop app creates and opens `~/Documents/Default Project` at once, so counting them gave every new install the card and no
setup (0.4.0 to 0.5.0: the setup opened only after "Run setup again"). The first look (`createFirstLook` in
`packages/app/src/quiet/onboarding/first-look.ts`) waits for the server's answer and nothing else, neither the layout nor a timer,
and takes exactly one answer: a settings context that is replaced while it asks takes over, and a later one asks nothing. The
card and the setup never stand together: the import is the setup's last step, and the setup opening hides the card.

## Details that matter

- **A built-in agent is never replaced.** An agent with the name of a role of the team (`scout`, `code-reviewer`, `verifier`, …)
  or of an agent from a config file is a conflict whose only action is "keep both": it comes in as `<name>-claude`, and the
  screen says so. The rules that keep a read-only role read-only are Molly's (`TeamGuard`), and a file of Claude's must not take
  them over; `molly.claude-import.guard` skips the roles too.
- **Plugin folders are followed only as real paths.** `installPath`, a plugin's `skills/` and the folders its manifest names
  must lie inside the real `~/.claude/plugins` (or the plugin) once every link is resolved; a link that leads out is reported and
  not opened.
- **Replacing or adding to `AGENTS.md` keeps what was there** as `AGENTS.md.bak`.
- A skill is written beside itself and moved into place; a leftover `.<id>.<pid>.new` is not shown as a skill and is removed at
  the next start.
- A tool list does not limit MCP tools; the screen says it. A local server's arguments are shown except those that look like
  secrets; the screen says to read the rest before importing.

## Security

- The RPCs (`molly.claude-import`, `molly.onboarding`) are for the window only. Code Mode's route list
  (`codemode/api-policy.ts`) is closed by default and has no entry for them; `api-policy.test.ts` checks the routes and the
  spellings that could be read two ways. A shell request that names the import RPC is refused as a second line
  (`ExtensionsStore.reachesRpc`). The plugin is in `PluginInternal.guarded`.
- Nothing is imported without a click: `apply` takes the choices of the screen.
- What is imported is checked at every load against the digest recorded at the import (`ExtensionDigest`). A file changed in
  `$MOLLY_HOME` afterwards is not loaded until it is reviewed and approved on the Extensions page. The sources in Claude's
  files declare no digest or signature, so nothing says "matches the source".

## Known limits

- A skill's scripts are copied, but commands cannot read `$MOLLY_HOME` (the sandbox's boundary), so they will not run from
  there. The import says so per skill. Carving a narrow read-only exception for `$MOLLY_HOME/skills` is a security change of
  its own and was left out.
- A symlinked `CLAUDE.md`, agent file or skill folder (dotfiles setups) is refused with a reason; copy the file or point the link
  at a copy.
- Agents imported from Claude show in the import screen as "already in Molly", and in the agent picker; Settings has no list of
  agents yet.
- The `installed_plugins.json` shape and the value of `enabledPlugins` are read in the shapes Claude Code is documented to write
  (an object, or a list of objects per plugin; `true` means on). Plugin skills come over only for plugins that are on.
- `servers.json` is written by this plugin and by the Extensions page under separate locks; both are driven by a click of one
  person.

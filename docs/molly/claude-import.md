# Bringing your setup from Claude Code

First run shows a short setup (`quiet/onboarding/`), and **Settings → Extensions → Import from Claude Code** (also in
About) opens the same import screen at any time. Everything it brings over is a **copy** in `$MOLLY_HOME`; nothing in Molly
points at a file of Claude's afterwards, and Molly never reads `~/.claude` on its own.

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
words** ("It is not valid JSON."): an error message that quotes the file is never shown or logged. Agent headers must open with
exactly `---` (gray-matter would run a language named after the dashes, such as `---js`).

`~/.claude.json` has to be parsed whole to reach two keys (JSON has no partial read). What leaves the function is those two
tables turned into servers; every other key is dropped there and is never returned, stored or logged. The answer to the
window carries no secret value: an MCP item only names its variables and headers ("2 secrets hidden: API_KEY, Authorization"),
its command is shown with `--token`-style values hidden and its URL without credentials and query.

## Where it goes

| From | To |
|---|---|
| CLAUDE.md | `$MOLLY_HOME/AGENTS.md`, the global instructions of every session (replace, or keep both: appended after a rule line) |
| an agent | `$MOLLY_HOME/agents/<id>.md`, Molly's own header (`mode: subagent`, the mapped `model`, what Claude said as `claude-*` keys), the body as it was |
| a skill | `$MOLLY_HOME/skills/<id>/…`, file for file, written as a whole (no half skill is ever there) |
| a global MCP server | `$MOLLY_HOME/mcp/servers.json`, the file the Extensions page keeps (0600, secrets included: the server needs them to start it) |
| a project's MCP server | `<project>/opencode.json[c]` under `mcp.<name>`, comments and other keys untouched; goes through the approval of #36 the first time the project opens. A server that carries a secret (environment value, header, URL credentials, `--token` argument) is **not** written into a repository: it is listed as blocked, with the reason |
| what was imported | `$MOLLY_HOME/imports/claude.json`: key, hash, time, where it went |

All of it is in `$MOLLY_HOME`, which agents cannot write. The agents and skills are loaded by `molly.claude-import` before the
config plugins, so a project's own definition of the same id wins.

An item is shown against what Molly has: `new`, `same` (identical copy, not tickable), `changed` (imported before, Claude's file
has changed since: replace by default), `exists` (yours, not from an import) and `built in` (a Molly agent or skill, e.g. an
agent called `scout` collides with the role). Importing over any of the last three needs "replace" or "keep both"; a plain
"import" is refused. Nothing is ticked by default. `apply` is sent the hash the screen showed; an item that changed in the
meantime is skipped.

### Models of an agent

`claude-agent/<same family>` when Claude Agent is connected; otherwise haiku → the `fast` slot's model, sonnet → `standard`,
opus (and fable) → no model of its own, so it runs on the brain's. A value that names none of them is left empty with a note.
`inherit` is nothing.

### Tool limits of an agent

`tools:` is an allow-list in Claude. Imported, what it leaves out is denied (`edit`, `patch`, `write`, `shell`, `webfetch`,
`websearch`), `Bash(rg *)` keeps only that command pattern, `disallowedTools` denies. They are ordinary permission rules, not
the hard layer the built-in read-only roles have: a wider rule the user adds later still applies after them.

## Live reading is gone

Upstream OpenCode read `~/.claude/CLAUDE.md` and `~/.claude/skills` on every start. Under the Molly brand
(`OPENCODE_BRAND=molly`) it no longer does: the global instructions are `$MOLLY_HOME/AGENTS.md`, and `~/.claude` is not a
skill root. A project's own `.claude/` and `CLAUDE.md` still count. What the user wants from `~/.claude` comes over through
this import, as a copy.

## Security

- The RPCs (`molly.claude-import`, `molly.onboarding`) are for the window only. Code Mode's route list
  (`codemode/api-policy.ts`) is closed by default and has no entry for them; `api-policy.test.ts` checks the routes and the
  spellings that could be read two ways. A shell request that names the import RPC is refused as a second line
  (`ExtensionsStore.reachesRpc`). The plugin is in `PluginInternal.guarded`.
- Nothing is imported without a click: `apply` takes the choices of the screen.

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

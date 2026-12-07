# Settings: Extensions and Shortcuts

Two Quiet pages that came back after #34 deleted upstream's settings shell. Both are Molly's own screens
(`packages/app/src/quiet/settings/`), English strings in their own block of `en.ts`.

## Extensions (`extensions*.ts[x]`, RPC `molly.extensions`)

One page, three sections, for the project picked at the top (the same picker as Safety).

- **MCP servers.** Every server with its state (connected, connecting, failed, needs sign-in, disabled, waiting for
  approval), the number of tools, and the file it is defined in. Add (command and arguments, or URL; environment and header
  values go into password fields), switch on and off, restart, remove, and read the error and the tool list. The sign-in of a
  remote server is the core's own OAuth flow (`useMcpController`, the dialog in `providers/connect/mcp-sign-in.tsx`).
- **Plugins.** The server's plugins with their source, on and off. Built-in plugins that run fine sit behind a link (there
  are over a hundred). Plugins that keep safety rules in force, and the one behind this page, cannot be switched off. A
  change applies when the server starts next.
- **Skills.** Project, your own, built in, from MCP servers. For two skills with one id the page says which wins and which is
  not used. Open the file in your editor (local server only). Off means the skill is not in the registry any agent sees; it
  applies at once.

### Where things live

| What | Where | Written by |
|---|---|---|
| Servers added on the page, and the names switched off | `$MOLLY_HOME/mcp/servers.json` (0600) | `mcpSave`, `mcpRemove`, `mcpSetEnabled` |
| Approval of a project's servers | `$MOLLY_HOME/mcp/trust.json`, `{ "<project>": "<hash>" }` | `approveProject` only |
| Plugins and skills switched off | `$MOLLY_HOME/extensions/disabled.json` | `pluginSetEnabled`, `skillSetEnabled` |

| What was approved: the digest of each skill, agent and server, and how | `$MOLLY_HOME/extensions/approved.json` (0600) | an import you confirmed, `mcpSave`, `integrityApprove` |
| The key that fingerprints a server's values | `$MOLLY_HOME/extensions/digest.key` (0600) | made once, never shown |

A secret (a header or environment value) is written to `servers.json` and read only by the server that starts the MCP
server. The RPC answers with the names of headers and variables, never the values; a URL is shown without credentials,
query and fragment, a command in the server list without the value after `--token`, `--key`, `--password`, `--secret` (or
`NAME=value` of such a name; the list says "N values hidden"), and a connection error with its URLs redacted.

A file of yours that cannot be read is not written over. An entry of `servers.json` that is not a server is kept as it was
and reported; a file that does not parse at all (or `disabled.json`) is "damaged": the page says so, refuses to write, and
offers **Start over**, which moves it aside as `<name>.broken-<time>` and nothing else. Nothing is kept in the browser's storage, the address, a toast or a log. Editing a secret means typing
it again.

### Content checks: skills, agents and your servers

Molly does not load a skill, an agent or a server of yours whose content is not what you approved. The digest of each is
a SHA-256 (`ExtensionDigest`, `packages/core/src/plugin/molly/extension-digest.ts`), shown short (12 hex characters).

- **A skill or an agent.** The folder (or the `<id>.md`) as a list of paths with the SHA-256 of each file's content. Paths are
  NFC with `/`, sorted by their bytes, each length-prefixed. The order the system lists files in, modification times and
  permission bits do not count; hidden files do (except `.DS_Store`, `.git`, `node_modules`). A folder past 5000 entries or
  64 MB gets an extra entry that says so, so it never passes as fully read.
- **A skill's unit.** A skill is approved as the first entry under `$MOLLY_HOME/skills`, named as it is on disk: the folder
  `foo`, the file `foo.md` (a different unit) and `SKILL.md` at the top (the unit `SKILL.md`; the scan names that skill after
  the folder). `ExtensionDigest.skillUnit` is the one function that maps a path to its unit, used for the digest and for the
  gate on what loads.
- **A skill that cannot be pinned.** The skill scan follows symlinks, so the digest does too: a link that stays inside the
  skill's folder counts as the content it points to (a loop stops the walk). A link that leaves the folder, dangles or loops,
  a link at the top of `skills/`, and two files whose names are one once normalized make the skill unpinnable (`link`,
  `path`). It is never approved and never loads, and the page says why (nothing to approve until the link or the name is
  fixed).
- **A server.** Its command with the arguments, working directory, address, and for every environment variable and header its
  name and a fingerprint of its value (an HMAC with `digest.key`). The value is never printed, stored or guessable from the
  digest, and a changed value still changes it (`NODE_OPTIONS=--require x.js` is the change this exists to catch). The page's
  own switches (`disabled`, `timeout`) are not content. This goes one step past a digest of the names only; the
  review lists "Variable NAME: changed", never the value.
- **When it is checked.** Each time the registries are filled: the skills and agents transforms of `molly.claude-import`,
  and the MCP transform of `molly.mcp`. An extension whose digest differs from the approved one (`changed`) or that has no
  approval (`new`) is left out. The page also reads the disk when it opens: an edit made while Molly runs is noticed and the
  registry is loaded again (`ExtensionDigest.drifted`), so what runs is what the page says.
- **Where it shows.** A "Needs review" section above the MCP servers lists each held extension with its status (Changed, Not
  approved), its digest and **Review and approve**. The card lists the parts that differ (files added, removed, changed; for a
  server: command, address, working folder, `Variable NAME`, `Header NAME`) next to both digests, and **Approve** sends the
  digest it showed (`integrityApprove`; `stale` when the content changed again). A held server's row says "Waiting for
  approval". Approved skills and servers show their digest in the row and the details, with when and how it was approved.
- **What approves.** Only an import you confirmed (the card shows the digest of what Molly would keep), saving a server on
  the page, and **Review and approve**. `$MOLLY_HOME` is not writable by agents, and `reachesRpc` covers the new methods.
- **The first check adopts, once.** On a home that never had an `approved.json`, everything already in `$MOLLY_HOME` is
  recorded as approved (`adopted`): Molly cannot know whether it changed before this check existed. The adoption is
  written down twice, as `adoptedAt` in the registry and as the file `extensions/adopted`, so deleting or replacing the
  registry does not open it again. After that a skill folder, agent file or server that turns up without an approval is
  `new`. A registry that cannot be read, or one that is gone after the adoption, approves nothing (the rows say
  "damaged or missing"). Approving through the page then moves a damaged file aside as `approved.json.broken-<time>` and
  starts a new registry with **only that one** extension in it; the rest stay unapproved until each is reviewed. A marker
  that cannot be told from absent (a stat that fails for any reason but "no such file") counts as present: nothing is
  adopted on a guess. **Deleting the whole `$MOLLY_HOME/extensions` folder** (registry, `adopted` marker and key together)
  is the one way to start over, and it adopts again: the next check approves everything in `$MOLLY_HOME` as it is then,
  including anything put there since, and all servers are fingerprinted with a new key. Delete only the registry and
  nothing is adopted.
- **When a save or an import cannot approve.** A server saved on the page or an item imported is written first and approved
  second. If its content cannot be pinned (no key, a link out of a skill, a name clash), the write stays, the approval does
  not happen, and Molly says so: the page's save fails with `blocked` and the reason (the server is on disk and held), and an
  import row carries `held` with the reason, shown on the import report. It then waits under "Needs review" like any new item.
- **The key.** `extensions/digest.key` (0600) is made the first time it is needed. If it cannot be read or made (the folder is
  not writable), no server can be pinned: every server is `new` with the reason "key unavailable" and none connects. If the
  key is lost or replaced, every server's digest differs; each server's approval records the name of the key it was made
  with (`keyId`, not the key), so the page shows "changed" with the reason "the key changed" instead of a silent difference,
  and approving a server fingerprints it with the new key. After a key change every value part differs for that reason alone,
  so the review card lists no changes: it says that the version cannot be compared, and shows the server's target (the
  command or URL, with argument values and credentials hidden) to read before approving.
- **A digest the source publishes.** None of the sources Molly reads declares one: Claude's `installed_plugins.json` and
  `plugin.json` carry no digest or signature, and a skill's frontmatter has none. So the page never says "matches" or "does
  not match"; the only digests it compares are its own. (MCP-served skills already verify each file against the server's
  digest, in `core/src/skill.ts`; that is a separate mechanism.)
- **Not covered, and what that means.** `node_modules`, `.git` and `.DS_Store` inside a skill are not hashed, yet a skill may
  tell an agent to run a script from them, so a change there is not noticed. The digest is of the bytes read when it is
  computed, not of the bytes the skill scan parses a moment later; an edit between the two is caught by the next check. Also not covered: a project's own skills (they are the repository's, like its MCP servers: the project gate above), plugins
  (a package's code is not hashed; Molly installs packages without running install scripts), servers added at runtime
  (`/api/experimental/mcp`, which the molly brand refuses), and anything in `$MOLLY_HOME` changed before the first check.

### The gate for a project's MCP servers

A repository's `opencode.json` can name any command as an MCP server, and it used to start as soon as the project opened.
`ConfigMcpPlugin` now builds the server set from `ExtensionsStore.gatedDocuments(entries, …)`: a config document that
belongs to the project (it sits in a directory on the way up from the project's directory, and is not the global config
directory) is left out until the user approved exactly what the project's documents define. The approval is the SHA-256 of
all the project's server definitions, so any edit asks again, and putting the old text back is the old approval. The gate
and the servers come from one snapshot of the config.

- The only writer of the approval is the `approveProject` RPC, which must send the hash the page showed (`stale` otherwise).
- No slash command, no agent tool. `$MOLLY_HOME` is not writable by agents (`LinksConfig.protectedStore`), and the links
  plugin's permission hook refuses a shell or Code Mode request that reaches `/api/rpc/molly.extensions` or
  `opencode api rpc.call … molly.extensions` (`ExtensionsStore.reachesRpc`), or that changes the runtime MCP set
  (`PUT`/`DELETE /api/experimental/mcp/…`, `opencode api mcp.add|remove|connect|disconnect`, `reachesMcpApi`). Both read
  the text of the command with quotes and backslashes removed and `%xx` undone until nothing changes, and every path in it
  is normalized (`.`, `..`, `//`), so `'molly.ext''ensions'`, `/api/./rpc/…`, `/x/../api/rpc/…`, `%2e` and `%252e` are caught; a
  name put together by the shell (a variable, `$(…)`) is not. That is the first line only: the structural fix is an agent that cannot reach the
  server's API at all.
- `Mcp.add` (the runtime `PUT /api/experimental/mcp/:server`) seeds the server set ahead of every transform, so under the
  molly brand (`OPENCODE_BRAND=molly`) it fails: servers are added by the user, in Settings. (The HTTP answer is a 500, not
  a declared 403, to leave the generated client alone.)
- The plugins that hold a gate are in `PluginInternal.guarded`, so a repository's `plugins: ["-molly.links"]` cannot
  remove them: `molly.extensions`, `molly.mcp`, `molly.links`, `molly.judge`, `molly.profiles` (and `.repair`),
  `molly.settings`, `molly.models`, `molly.routing`, `molly.team.guard`, `molly.design.agent.guard`, with the sandbox, policy and the provider gate. The page's "Always on"
  is that list.
- `molly.mcp` (the page's servers and the off switch) registers right after the MCP config plugin and before the codemode
  defaults and the policy plugin, so a server added on the page is governed by them like a configured one.
- The approval card lists what would run: each server's command exactly as the project wrote it (nothing hidden: the
  approval is the user's decision about it; a URL still loses credentials and query), the names
  of its variables and headers, and "replaces your server of the same name" when it would take over one of yours.

What the gate does **not** cover (reported, not fixed here):

- The approval pins the config text, not the script a command points at (`./scripts/mcp.sh` can change after approval).
- A project's `plugins` list is a separate way for a repository to run code. It is not gated.
- `molly.settings` (`updateSandbox`, `trustProfile`) is as reachable through the API from an agent's shell as `molly.extensions`
  was before `reachesRpc`; closing it is a one-word change in the same hook.

## Shortcuts (`shortcuts*.ts[x]`)

The list is the command registry's catalog (`shell/commands/command.tsx`, persisted as `command.catalog.v1`) with the user's
overrides from the settings store (`settings.keybinds`). Grouped, searchable. Pressing a key field records the next key
press with app shortcuts suspended; a key another command already has is refused with the command's name (a chord that starts
another one counts), and so are the keys the system keeps (⌘Q, ⌘W, and on macOS ⌘H and ⌘M); a command the build turned off
(the debug bar, the sample session state) is not listed; Backspace removes the shortcut, Escape stops, `+` adds a key to a chord, **Reset** puts one command back
and **Reset all** all of them. The command palette shows each command's effective shortcut (it reads the same options).

The recording machine and the controller are the ones from before #34 (`shortcuts-machine.ts`, `shortcuts-controller.ts`),
with the toast replaced by a message under the row.

## Checks

- Unit: `extensions-view.test.ts`, `shortcuts-machine.test.ts`, `pages.test.ts`, `test-browser/settings-keybinds.test.ts`;
  in core `test/plugin/molly/extensions-store.test.ts` and `test/mcp/molly-gate.test.ts` (a process that leaves a mark proves
  an unapproved server does not start, and an edited one does not start again).
- e2e: `e2e/regression/quiet-settings.spec.ts` (stateful `molly.extensions` stand-in in `e2e/utils/extensions.ts`; the server it
  adds is a real script, `e2e/utils/fake-mcp-server.mjs`).
- `quiet-fidelity/real.mjs` drives both pages against a real server: it adds the fake MCP server, sees it connect with its two
  tools, finds it in `$MOLLY_HOME/mcp/servers.json`, switches a skill off and on, removes the server, records a shortcut and
  resets it. Needs `MOLLY_HOME=<the server's home>` for the file check.
- Lab: `quiet-settings-extensions--extensions`, `--extensions-approved`, `--extensions-empty`, `--shortcuts`,
  `--shortcuts-recording`.

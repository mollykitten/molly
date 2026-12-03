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

A secret (a header or environment value) is written to `servers.json` and read only by the server that starts the MCP
server. The RPC answers with the names of headers and variables, never the values; a URL is shown without credentials,
query and fragment. Nothing is kept in the browser's storage, the address, a toast or a log. Editing a secret means typing
it again.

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
  `opencode api rpc.call … molly.extensions` (`ExtensionsStore.reachesRpc`).
- `molly.extensions` is in `PluginInternal.guarded`: a repository's `plugins: ["-molly.extensions"]` cannot remove it.

What the gate does **not** cover (reported, not fixed here):

- The approval pins the config text, not the script a command points at (`./scripts/mcp.sh` can change after approval).
- A project's `plugins` list is a separate way for a repository to run code. It is not gated.
- `molly.settings` (`updateSandbox`, `trustProfile`) is as reachable through the API from an agent's shell as `molly.extensions`
  was before `reachesRpc`; closing it is a one-word change in the same hook.

## Shortcuts (`shortcuts*.ts[x]`)

The list is the command registry's catalog (`shell/commands/command.tsx`, persisted as `command.catalog.v1`) with the user's
overrides from the settings store (`settings.keybinds`). Grouped, searchable. Pressing a key field records the next key
press with app shortcuts suspended; a key another command already has is refused with the command's name (a chord that starts
another one counts); Backspace removes the shortcut, Escape stops, `+` adds a key to a chord, **Reset** puts one command back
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

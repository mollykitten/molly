# Import from Claude Code

Molly no longer reads `~/.claude` by itself. When you want your Claude Code setup, you copy it over once. This page covers where to start the import, what it brings, what it never reads and how to choose.

## Open the import

- Step 6 of the [first-run setup](../getting-started/first-run.md), **Bring your setup from Claude Code**.
- **Settings → Extensions**, button **Import from Claude Code**.
- **Settings → About**, block **Setup**, button **Import from Claude Code**.

Nothing is read until you open the screen, and Claude's files are never changed.

![The import screen with the list of items from Claude Code](../images/claude-import-light.webp){ .shot .only-light }
![The import screen with the list of items from Claude Code](../images/claude-import-dark.webp){ .shot .only-dark }

## What comes over

Every item is a copy that lives in Molly's own folder, `~/.molly`.

| From Claude Code | In Molly |
| --- | --- |
| `~/.claude/CLAUDE.md` | The instructions every session reads. You can replace the existing file or keep both. The old file is saved as `AGENTS.md.bak`. |
| `~/.claude/agents/*.md` | Agents. The model is translated to a Molly model. |
| `~/.claude/skills/` and the skills of plugins you turned on | Skills, copied whole. |
| Global MCP servers from `~/.claude.json` and Claude Desktop | MCP servers for all projects. |
| MCP servers of a single project | The project's `opencode.json`. Molly asks for your approval when that project opens. |
| Claude Desktop session presets | The settings of the project the preset's folder belongs to, replacing what it had. **Settings → Projects** has the same import as **Import presets from Claude**. |

A server that holds a secret is not written into a project file. Secrets inside MCP items stay hidden on screen: you see only the variable names.

## What Molly never reads

Molly does not read `~/.claude/.credentials.json`, the keychain, your Claude account details, transcripts or history. From `~/.claude.json` and Claude Desktop's config it reads only the MCP servers, and from `settings.json` only the list of enabled plugins. Symbolic links are not opened, so a `CLAUDE.md` that is a link into a dotfiles repo shows as **Cannot be imported**.

## Choose what to import

Nothing is ticked at the start. Look at each item and tick the ones you want. The tabs are **CLAUDE.md**, **Agents**, **Skills**, **MCP servers** and **Presets**. **Select new only** ticks everything that is new.

Each item shows a state:

| State | Meaning |
| --- | --- |
| **New** | Not in Molly yet. |
| **Already in Molly** | Same copy exists. It cannot be ticked. |
| **Changed since you imported it** | The source changed after your last import. |
| **Exists in Molly** | Molly has an item with that name. |
| **Built in to Molly** | A built-in agent has that name. |
| **Cannot be imported** | Molly names the reason on the item. |

For **Changed**, **Exists** and **Built in** you choose. **Replace** swaps the one in Molly for the copy. **Keep both** adds the copy next to it. A built-in agent such as `scout` or `verifier` never gets replaced. **Keep both** adds yours as `<name>-claude`.

An agent's model becomes `claude-agent/<family>` when Claude Agent is connected. Otherwise `haiku` takes the model of the `fast` slot and `sonnet` takes `standard`. For `opus` the agent runs on the brain's model.

Click **Import** with the count on the button. The report ends with **Done** or **Import more**.

## What does not come over

Custom commands, hooks, Claude settings, memory and history, and the plugins themselves. Only the skills of plugins that are on come across.

Skill scripts are copied, but Molly cannot run them from `~/.molly`. The report says so for each skill.

## Importing and approval

When you tick an agent, skill or global MCP server and import it, you approve that exact content. Molly records a short fingerprint and checks it on every load. If you later edit the file by hand, **Settings → Extensions** shows it as **Changed** and Molly does not load it until you review it. The report says **Written, but not approved: it waits for review and does not load yet.** for anything held back. [Extensions](extensions.md) describes the review.

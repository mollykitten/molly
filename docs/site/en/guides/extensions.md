# Extensions

**Settings → Extensions** lists the MCP servers agents can call, the plugins that run in Molly's server, and the skills agents can load, for the project chosen at the top of the page. To bring your setup from Claude Code, see [Import from Claude Code](claude-import.md).

![Extensions with the Needs review section](../images/ext-digest-light.webp){ .shot .only-light }
![Extensions with the Needs review section](../images/ext-digest-dark.webp){ .shot .only-dark }

## MCP servers

Each server shows its state (**Connected**, **Connecting**, **Disabled**, **Failed**, **Needs sign-in**, **Waiting for approval**), the number of tools and the file that defines it. You can add a server, switch it on or off, restart it, sign in to a remote one, read its error and tool list, and remove it (after a confirmation).

The add form takes a name, the kind of server (command or URL), command, arguments, address, environment variables and headers. Values of variables and headers are saved in Molly's own folder and never shown again. Put secrets in a variable or a header, not in the arguments, because arguments are listed on the page.

### Servers defined by a project

A repository can define MCP servers in its `opencode.json`. Molly does not start them until you approve them. A banner says **This project defines MCP servers**, and the list **Servers this project would run** shows each command as written, the names of variables and headers, and which of your own servers it replaces. Press **Approve these servers** to start them.

Approval covers exactly what you saw. Any edit to the definitions asks again, and you see **The project's MCP servers changed since you approved them**. Only you can approve: the agent has no way to do it.

Approval does not cover a script that a command points to (`./scripts/mcp.sh` can change later) or the project's `plugins` list.

## Plugins

The list shows each plugin's source and state (**On**, **Failed**, **Off**). Working built-in plugins are behind **Show … built-in plugins**. Plugins that hold safety rules cannot be switched off and are marked **Always on**. A change applies when Molly starts next.

## Skills

Skills come in groups: **Project skills**, **Your skills**, **Built in**, **From MCP servers**. When two skills share an id, the page says which one wins (**Not used** with the path of the skill that replaces it) and project skills outrank yours. **Open in your editor** works on a local server. The switch **Offer … to agents** takes a skill out of the list every agent sees. It applies at once. **Filter skills** narrows the list.

## Changes Molly proposes

You can ask Molly in a session to set herself up: "add the docs MCP server", "write a skill for our release notes", "turn off the browser plugin". Molly reads her own settings with the `molly_settings` tool and proposes one change at a time on a card in the session. She can propose:

- adding, changing or removing one of your MCP servers, and switching one on or off;
- adding or changing one of your skills, and switching a skill on or off;
- adding or changing a role of yours (`agents/<id>.md`);
- switching a plugin on or off;
- editing your global `AGENTS.md`.

The card shows the change exactly as Molly would write it: a text as a diff (all of it for a new file), a server as its command or address with the values that are not secrets. Press **Apply** to write it, or **Reject** to leave everything as it is. Nothing changes before you press **Apply**.

You type secret values yourself. Each environment variable or header that holds a secret gets its own field on the card, and Molly never sees what you type there. A field left empty keeps the value the server has now. When Molly changes a server you already have, a variable or header she does not mention keeps its value, and the card lists its name. She deletes one only by naming it, and the card shows that name struck out. A change that moves a server to another command or address takes no stored value with it, and the card lists each one it drops. When Molly puts something that looks like a key in her request, the card drops it and asks you for it. Her request still stays in the conversation, so do not paste keys into the chat.

**Apply** writes through the same code as this page, and approves the content the way a save here does (see [Content check](#content-check)). If the file changed after Molly showed the card, **Apply** refuses: ask her to propose the change again.

Only you answer these cards. They ask in Auto mode and in Bypass too, the Auto reviewer never answers them, and they have no **Always**. Roles that only read, such as `scout` and `code-reviewer`, can look at the settings but not propose a change.

The card covers only what Molly changes through `molly_settings`. With the sandbox off, her commands can write to `~/.molly` directly, and no card stops them.

Molly does not change the permission mode, the sandbox, provider keys, approvals of a project's servers, memory or the models of the team. When you ask for one of these, she tells you where it is in Settings.

## Content check

Molly does not load a skill, an agent or an MCP server of yours whose content differs from what you approved. The check covers what lives in Molly's own folder: things you imported from Claude Code, and servers you saved on this page. A project's own skills are not covered here.

When something differs, a **Needs review** section appears above the servers. Each row shows the kind (Skill, Agent, MCP server), the status **Changed** or **Not approved**, a short fingerprint and **Review and approve**.

1. Press **Review and approve**.
2. Read **What differs**: files added, removed or changed. For a server it lists the command and arguments, working folder, address, options, and the names of variables and headers. **Approved** and **Now** show both fingerprints. Values are never shown: a value that changed is listed as changed.
3. Press **Approve**. Molly approves the fingerprint you saw. If the content changes again while you look, you get **It changed again while you looked** and the new difference.

Until then, a held server shows **Waiting for approval**. Approved items show **Approved** with a date and how: from an import, when you saved it, after a review, or when Molly first checked it.

The first check in a Molly folder that has no approvals yet approves what is already there, and everything new after that needs your approval. If the file with your approvals is damaged or missing, nothing counts as approved until you review each item.

A skill that cannot be fingerprinted, for example one with a link leaving its folder, is neither approved nor loaded, and the page names the reason.

!!! note "What the check does not cover"
    Files such as `node_modules` inside a skill, plugin code, servers added while Molly runs, and anything changed in Molly's folder before the first check.

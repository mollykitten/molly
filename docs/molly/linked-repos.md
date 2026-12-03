# Linked repos

A product often lives in several repositories: a client, a core, a CRM. A molly session starts in one of them. **Linking** lets agents read and search the others while edits stay in the current repo.

It is a plugin, `molly.links`, in `packages/core/src/plugin/molly/links*.ts`. It uses the same `Reference` mechanism as upstream's home memory, so a linked repo is a reference like any other: the model sees its name, path and a short description, and the `@name` mention works in the composer.

## Using it

```
/link ~/dev/sota-client --role client       link one repo
/link ../kittencore --name core --role core --ref dev
/link sota                                  link every repo of the group "sota"
/link status                                what is linked, and whether the file is approved
/link trust <code>                          approve .molly/links.json as /link status showed it
/unlink core                                remove by name, by path, by group, or "all"
```

`/link` checks the path before it writes anything. A path that does not exist, a file, the project itself, a directory that contains it or sits inside it, `/` and the home directory are refused with a sentence that names the path. The same goes for a name that cannot be an alias (letters, digits, `.`, `_`, `-`; not `files`).

Paths under your home are written as `~/...`, so the file can be shared between machines. A relative path in the file is relative to the project directory. Up to 8 repos per project.

### The project file

`.molly/links.json` in the project directory (it can be committed):

```json
{
  "repos": [
    { "path": "~/dev/sota-client", "name": "client", "role": "client", "ref": "main" },
    { "path": "~/dev/kittencore", "role": "core" }
  ]
}
```

| field | meaning |
| --- | --- |
| `path` | required: absolute, `~/...`, or relative to the project directory |
| `name` | the reference name; defaults to the directory name |
| `role` | free text shown next to the name (`client`, `core`, `crm`) |
| `ref` | the branch the project expects. **Shown only**: if the repo is on another branch the description says "pinned to X". molly never checks out anything in a linked repo |

A file that cannot be read is an error, not an empty list. Nothing is linked from it and `/link` refuses to overwrite it. `role` and `ref` reach the model's prompt, so they are plain text: at most 40 and 80 characters, no control characters.

### Groups

`$MOLLY_HOME/links/groups.json` (`~/.molly/links/groups.json`) holds reusable groups:

```json
{
  "groups": {
    "sota": [
      { "path": "~/dev/sota-client", "role": "client" },
      { "path": "~/dev/kittencore", "role": "core" },
      { "path": "~/dev/lumea-app", "role": "crm" }
    ]
  }
}
```

`/link sota` copies the group's repos into the project file, so what a project links is always visible in the project. Later edits to the group do not change projects that already linked it. A bare word is looked up as a group; a directory needs a path form (`./api`, `~/dev/api`).

## What agents see

- **A reference per repo**, with a description such as `Linked repo client (client) at /Users/me/dev/sota-client, branch main. Read-only context.` The branch is read from `.git` (no git process); a detached HEAD shows as a short commit. It is refreshed when a prompt is sent, so a branch switch shows up on the next message. Because this is the standard reference list, it appears in the prompt as `<available_references>`.
- **One rule for the brain (`molly`) and `scout`**, under 400 characters, added to the last system part while something is linked (`LinksConfig.GUIDANCE`; a test holds the length). Other agents see the reference list but not the rule. `base.md` is untouched.

## Permissions

| What | Result |
| --- | --- |
| `read`, `grep`, `glob` (and `list`) inside a linked repo | `external_directory` is allowed with no card, **only for these tools** |
| anything else that reaches a linked repo through `external_directory` (`edit`, `write`, `patch`, shell with a working directory there, Code Mode) | unchanged: whatever the agent's rules say, usually `ask` |
| `cd` or `opencode.session.move` into a linked repo | **refused** before it runs ("start a session in that repo to work there"). After a move, paths there would be relative and look like the project's own, and the edit card could no longer see them. If a request for such a `cd` still reaches permissions, it asks |
| `edit` or `write` whose path leads into a linked repo through an alias (a symlink in the worktree, `/tmp` for `/private/tmp`, another letter case) | **refused** before it runs. A write by the repo's own path gets the card below |
| `read`, `grep`, `glob` on a path inside a linked repo that is a symlink leading out of it | **refused** before it runs, so a file link planted in a cloned repo cannot open `~/.ssh` through the repo's read allowance |
| `edit` of a path in a linked repo | **`ask`**, even where the agent's rules allow it, with the card text "This edits client (client), a linked repo outside this session's worktree. Linked repos are read-only unless you allow it." |
| a deny from the agent's rules, or from the sandbox classifier | stays a deny. The hook never loosens one |
| anything outside the linked repos | unchanged: `ask` for the read-only roles |

The permission request carries the call id, not the tool name, so the plugin remembers `callID -> tool` from `tool.execute.before` and forgets it after `tool.execute.after`. A request from an unknown caller is left as it was.

**Code Mode.** With the `full_codemode` flag (on in molly builds) the model calls `read`, `edit`, `write` and `shell` from code inside `execute` (`await tools.read(...)`), and a nested call's request shows on the outer `execute` call's row. Then the plugin looks at what is running inside that `execute` for the same session: it counts as a read only if **every** nested call is a read tool; a `cd` among them makes it a `cd`; anything else, or nothing known, leaves the request as it was. In that build `grep` and `glob` are not reachable from Code Mode at all, so an agent searches a linked repo with `rg` through `shell` (read only under the sandbox) or with `read`.

The hook is registered before the sandbox plugin, which runs last: its credential and path rules still apply on top. The read allowance needs a path to be inside the repo both as written and by where it really leads (symlinks to directories grant nothing; symlinks to files are refused by the guard above). The write card and the guards judge "as written **or** really leads", with `realpath` settled to the volume's letter case.

What is still not covered: a path through an alias that the plugin cannot see (it resolves relative paths from the session's starting directory, and the tools it guards are `read`, `grep`, `glob`, `edit`, `write`, `cd` and the session move; `patch` and shell are left to their own rules and the sandbox), and the general fact that the file tools are not sandboxed.

An executor session that must change a linked repo opens its own worktree there through the normal sessions flow (a session started with that repo as its directory). Nothing in this plugin edits a linked repo from the current session.

### Approval of the file

`.molly/links.json` is a file in the worktree, so an agent can write it and a cloned repository can ship one. If a file could grant read access by itself, a hostile repository could "link" `~/Documents`. So it follows the judge's rule (`judge-trust.ts`):

- A file is **used only if its SHA-256 is in `$MOLLY_HOME/links/trust.json`** for that project directory. The hash is of the exact text: any edit, by anyone, asks again.
- Only commands the user runs write the store. `/link` and `/unlink` approve the file they just wrote, **unless it already held entries the user had not approved**, in which case they say so and leave all of it unused. `/link trust <code>` approves the file only if it still has the text `/link status` showed: the code is the first 8 characters of its hash, so a file rewritten between reading and approving is not approved by accident. `/link trust` alone refuses and says to read the file first.
- Removing the last repo deletes the file **and** its approval, so the same text written back later is not trusted.
- The write card and the move guard keep working from the last approved list if the file is deleted or rewritten in the middle of a session.
- An unapproved or changed file is shown (in `/link status`, the header and the inspector, marked "Not approved yet") but nothing from it becomes a reference or grants a permission.
- The file is re-read from disk on every permission check, so a rewrite in the middle of a session takes effect at once.

## The sandbox stays strict

Nothing here changes `molly-sandbox`:

- Shell commands run under the sandbox profile of **the session's worktree**: writes go only to the worktree, the temp dirs and the declared caches. A linked repo is outside all of those, so `echo x > ../client/a`, `rm`, `mkdir` and `cd ../client && touch a` fail with `Operation not permitted`, whatever the link says. `packages/plugins/molly-sandbox/test/sandbox.integration.test.ts` has the check ("a linked repo next to the worktree can be read by a command but never written").
- Reads were already open to a sandboxed command except for the deny list; linking adds nothing there.
- The file tools (`edit`, `write`, `patch`) run in the server process and are not sandboxed (see "Known gaps" in `sandbox.md`). For linked repos they are guarded by the `ask` above, which is a permission rule, not a wall.
- Link a repo that lives **outside** `/tmp`, `/private/tmp` and `$TMPDIR` when you test this: those are writable by design, so a write there would "succeed" for the wrong reason.

## In the window (Quiet)

No mockup has linked repos. They follow the UX map rules and the existing Quiet tokens:

- **Session header**: small muted text `+2 repos` next to the other header marks (`session.header` slot, after the sandbox and checks marks). A click opens a popover (radius 18, `--panel-2`, hairline, like the inspector) listing each repo: name and muted role, branch in mono on the right, the path in mono under it. Escape or a click elsewhere closes it. Nothing is drawn when the project links nothing.
- **Inspector**: a "Repos" section after Team, same rows, with the count. Absent when empty.
- A repo that cannot be used (not approved, folder missing, not a directory) gets a warning row, the triangle icon plus a sentence, as the "Needs attention, not blocking" state of the UX map says; the header text turns amber with the same triangle.
- The window reads `molly.links` over RPC (`packages/schema/src/molly-links.ts`) and follows its `changed` event.
- Quiet theme only. Other themes get no chip and no section; `/link` still works.

## Not done

- No UI to link or unlink; the commands do it. No button to approve an unapproved file; `/link trust <code>` does.
- A branch switch inside a linked repo shows after the next prompt, not live.
- The `external_directory` allow is for the file tools only. A shell command with its working directory in a linked repo keeps its own approval behavior.
- Linked repos are local directories. A git remote can still be a plain `references` entry in the config.

## Live check

`script/molly-links-smoke.ts` drives the packaged app with a scripted model and throwaway repos (`serve`, then `script/molly-smoke-launch.sh <root>`, then `drive`; the root must not be under a temp directory). Result of the run for this branch (14 checks, all pass): `/link sota` writes and approves both repos; the prompt the model received lists both with role, path and branch and carries the rule; one `rg` over both repos and a `read` in one of them succeed with no permission card; a `write` into a linked repo raises a card with the "linked repo" text, and declining it writes nothing; a shell `echo x > <linked>/PWNED.txt` is blocked by the sandbox.

The run used a build made before the Code Mode mapping above; the brain's own rules allow its reads anyway, so the check did not depend on the hook for them. The mapping is covered by `links-hooks.test.ts`.

The header chip, its popover and the Repos section were looked at in the Lab (`quiet-shell--linked-repos`, real components on fixture data), not in the packaged window: the permission to drive that window was not given in time.

## Tests

`packages/core/test/plugin/molly/`: `links-config.test.ts` (parsing, validation, branch, approval states, path ownership, symlinks, prompt length), `links-hooks.test.ts` (the permission hook and the prompt rule), `links.test.ts` (`/link`, `/unlink`, group, status, trust, bad paths, the reference list and its prompt text through `ReferenceInstructions`). `packages/gui-plugins/src/inspector/quiet-map.test.ts` covers the view model.

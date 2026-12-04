# Environments

An environment is a named way to start a session, modelled on Claude Desktop's session presets: a main folder, extra
folders (each with its own worktree switch and branch), a model and a reasoning effort. The Local environment is built in:
the current project's folder, with the choices of `session-worktrees.md`.

## The file

`$MOLLY_HOME/environments.json` (only the user's own file; nothing in a project, nothing an agent can write):

```json
{
  "version": 1,
  "branchPrefix": "molly",
  "builtIns": { "local": { "settings": { "worktree": false } } },
  "environments": [
    {
      "id": "…", "name": "sota connect", "createdAt": 0, "lastUsedAt": 0,
      "target": {
        "kind": "local",
        "cwd": "~/dev/sota-client",
        "additionalFolders": ["~/dev/kittencore", "~/dev/sing-box"],
        "folderSettings": { "~/dev/kittencore": { "worktree": true, "branch": "main" } }
      },
      "settings": { "model": { "providerID": "claude-agent", "id": "…" }, "variant": "high", "worktree": true, "branch": "dev" }
    }
  ]
}
```

`kind` is `local` only for now (`ssh` and `cloud` are left room in the model, not implemented). Paths are written absolute
(`~` is expanded when read). `settings.worktree` and `settings.branch` are for the main folder; `folderSettings` is for
each extra one. An empty `branch` is the repository's current branch.

Saving checks every rule at once (name unique, folders exist and do not contain each other, none is the home directory or
inside `$MOLLY_HOME`, a worktree needs a git repository, branch names follow git's rules) and says which one failed. A file
that cannot be read is shown as an error in Settings and is never rewritten.

## Starting a session in one

Pick it in the place popover of the start screen (Local first, then the saved ones, the last used first). The session is
created in the main folder, or in the worktree made for it. Every folder that asks for a worktree gets one, **with the same
branch name** (`<prefix>/<slug of the task>`, numbered while any of the repositories already has it, or the name typed in the
popover). If one worktree cannot be made the others are taken back. The extra folders, worktrees or not, are then
recorded for the sandbox (`molly.environments.bind`).

## What the extra folders may do

They are **writable** for the session, like its own worktree, and only they: the sandbox profile adds each folder (and the
git directories of its repository) to the writable set and puts the same protections around it as around the worktree
(`.git` config and hooks, `.opencode`, `opencode.json`, any nested `.git`). The home directory, its parents and
`$MOLLY_HOME` are never accepted. File tools reach them without the "outside the project" question; what a tool may do there is what the
agent's rules say for the worktree, and the sandbox classifier still judges every request afterwards. Linked repos are a
different mechanism and stay read-only.

Limits worth knowing: only the **read** tools skip the "outside the project" question for these folders; `edit` and
`write` there still ask once, the way they do for any folder outside the project. A **subagent** does not inherit the
folders: its sandbox is its own session's. The `molly.*` RPC is closed to an agent's shell text (a heuristic on the command),
but a request made from Code Mode's `fetch` is not covered by it yet; closing every `/api/rpc/molly.*` belongs with the
API boundary work.

The binding is `$MOLLY_HOME/sandbox/sessions/<sessionID>.json`, written by the server, in a directory the sandbox
write-protects from inside. It is never read from the session's metadata, which the session API can change.

- `bind` accepts a folder only if it is one of the environment's own or a worktree of the same repository as one of them
  (git's `--git-common-dir` decides), so a session cannot be bound to a place the user did not list.
- `bind` gives folders **only to a session that does not exist yet**: the window binds before it creates the session, and
  the server asks the session store; a session that exists is refused, and so is any lookup that fails for another reason
  than "no such session". A binding is written **once**: a file that exists (even an empty one) is never added to. An empty
  list takes the binding away, the one thing a later call may do (an undo of a start; a retry of the same start can then
  bind again). The id of the session being created is the only token: until the API boundary is closed, one that the
  agent could fetch from the same API would be no secret either.
- Archiving or deleting a session removes its binding (the server watches `session.archived` and `session.deleted`). A session
  that is un-archived comes back without its extra folders and cannot be bound again; editing or deleting an environment does
  not touch the sessions already running in it, which keep their folders until they are archived. The editor says so.

**Places that are never an extra folder** (`protectedPlace` in the sandbox package, asked by the sandbox when it reads a
binding and by the environments file when it validates one, so the two cannot differ): `/System`, `/usr`, `/bin`, `/sbin`,
`/etc`, `/Library`, `/Applications`, `/Volumes`, `/opt` and `/private` (except the temporary folders `/private/tmp` and
`/private/var/folders`, where `os.tmpdir()` lives); in the home directory `Library`, `.config`, `.local`, `.ssh`, `.gnupg`,
`.aws`, `.docker`, `.kube`, `.azure`, `.claude`, `.zsh`, `.oh-my-zsh`, `.Trash`; `$MOLLY_HOME`; the server's own data, config,
state and cache folders wherever XDG points them (under `opencode` and under `OPENCODE_DIR_NAME`). All of them are judged by
real path and with everything inside them, ignoring letter case. One thing is let through inside the closed ones: a
worktree the server made itself, `<data>/worktree/<project>/<name>` (which sits under `~/.local` by default). Shell startup
files (`~/.zshrc`, ...) are files in the home directory, which is refused as a whole, so no folder can reach them. A folder
on an external disk (`/Volumes/...`) cannot be an extra folder; the main folder is the session's own workspace and is not
held to this list.

## Seeing and cleaning up

The top bar shows `· +N` for N extra folders (their names in the tooltip), the Inspector has a Folders section with each
folder and its branch. Archiving a session offers to remove **all** its worktrees; each is asked for without force, and
only a folder refused for uncommitted work is offered again, with its own button. The worktrees a start made are
recorded in the session's `molly.worktrees` metadata, and only those are offered; one that holds files git ignores, a commit
no branch has, or sits on another branch stays and is named with the reason. A start that never produced a session (aborted,
rolled back, or finished after it was abandoned) takes its worktrees back, newest first and never forced, and empties the
binding.

## Importing from Claude Desktop

Settings → Environments → Import from Claude reads (only when the button is pressed, only these two files)
`~/Library/Application Support/Claude/ccd-session-presets.json` and `~/Library/Application Support/Claude-Home/ccd-session-presets.json`
and lists the presets with checkboxes. `modelId` becomes `claude-agent/<modelId>` when that model is in the catalog, else
empty; `effort` becomes `variant`. Nothing else of Claude's is read. Nothing is ticked when the list opens and each row shows
its folders, because an imported environment's folders become writable for the agent.

## Not done

Setup scripts, environment variables and network profiles per environment, project environments (`.molly/environments.json`
with approval), SSH and cloud targets, a way to change the branch prefix from the UI.

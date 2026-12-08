# Projects

A project is a repository: the server matches a folder to its project by git's common directory, so every clone and
worktree of one repository is one project. A folder without git is a project of its own. The sidebar groups sessions by
project, and each project has a name and an icon.

What used to be an environment (a named way to start a session, modelled on Claude Desktop's session presets) is now
the project's own settings: extra folders (each with its own worktree switch and branch), the worktree default and base
branch of the main folder, and a default model and effort. There is no separate entity to pick any more; a session
gets the settings of the project it starts in.

## The file

`$MOLLY_HOME/projects.json` (only the user's own file; nothing in a project, nothing an agent can write). The contract is
`MollyProjects` in `packages/schema/src/molly-projects.ts`; the file holds, in outline:

- `branchPrefix`: one global setting (`molly` when the file says nothing);
- `defaults` (`worktree`, `model`, `variant`): what a project with no settings of its own starts with; this is what the
  built-in Local environment used to hold;
- per project, keyed by the core's project id, its main folder and `settings`:

```json
{
  "additionalFolders": ["~/dev/acme-core", "~/dev/acme-proxy"],
  "folderSettings": { "~/dev/acme-core": { "worktree": true, "branch": "main" } },
  "worktree": true,
  "branch": "dev",
  "model": { "providerID": "claude-agent", "id": "…" },
  "variant": "high"
}
```

The project's name lives in the core's project table, not in this file. Paths are written absolute (`~` is expanded when
read). `worktree` and `branch` are for the main folder; `folderSettings` is for each extra one. An empty `branch` is
named from the task under `branchPrefix`.

"Where to start a new session" (last project or Default Project, `~/Documents/Default Project`) is a setting of the window,
not of this file.

Saving checks every rule at once (folders exist and do not contain each other or the main folder, none is the home
directory or inside `$MOLLY_HOME`, a worktree needs a git repository, branch names follow git's rules) and says which one
failed. A file that cannot be read is reported as `error` by `list` and is never rewritten.

The window reads and writes the file through the `molly.projects` RPC: `list` (the projects with settings, most recently
active first, the defaults, the branch prefix, a read error and the pending migration notice), `save` and `reset` (one
project's settings), `setDefaults`, `ackMigration`, `presets` and `import` (Claude Desktop), and `bind` (below). The
server owns the validation, so the window and the sandbox cannot disagree.
## Where it is edited

- Settings → Projects: the list of projects, the editor of each, and Import presets from Claude.
- Project settings in the menu of a project's group in the sidebar opens the same editor.
- "Project settings…" under the chosen project in the place popover (see below).

## Starting a session

The place popover ("Where to work") has one list, Projects: the recent projects, a search field and Choose folder….
Under the chosen project it shows:

- the worktree yes/no for this session (preset from the project's `worktree`, else `defaults.worktree`), and the branch;
- "+N folders": the project's extra folders. One can be left out for this session; adding a folder is only possible in
  the project's settings, so a session never gets a writable folder the user did not save;
- "Project settings…".

A new draft takes the project's model and effort when the user has not picked their own. The start creates the
session in the main folder (or the worktree made for it), so the server files it under that project. Every folder that
asks for a worktree gets one, **with the same branch name** (`<prefix>/<slug of the task>`, numbered while any of the
repositories already has it, or the name typed in the popover). If one worktree cannot be made the others are taken back.
The extra folders the session keeps, worktrees or not, are then recorded for the sandbox (`molly.projects.bind`).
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

- `bind` accepts a folder only if it is one of the extra folders saved for the session's project (the project of the
  folder the session starts in) or a worktree of the same repository as one of them
  (git's `--git-common-dir` decides), so a session cannot be bound to a place the user did not list.
- `bind` gives folders **only to a session that does not exist yet**: the window binds before it creates the session, and
  the server asks the session store; a session that exists is refused, and so is any lookup that fails for another reason
  than "no such session". A binding is written **once**: a file that exists (even an empty one) is never added to. An empty
  list takes the binding away, the one thing a later call may do (an undo of a start; a retry of the same start can then
  bind again). The id of the session being created is the only token: until the API boundary is closed, one that the
  agent could fetch from the same API would be no secret either.
- The binding records the project and the folder `bind` was called for. When the session is created, the server resolves
  the project of the session's own directory; if it is another project, or the directory is outside the recorded folder,
  the binding is removed and a warning is logged. A window that binds for project A cannot then start the session in B
  with A's folders. If the check itself fails, the binding is removed (fail closed). `bind` checks once more after it
  writes the file, in case the session was created meanwhile. Bindings written before this change carry no project and
  are read as before. Known limit: the check runs on the `session.created` event, so a server restart between `bind` and
  the session's creation can miss it; the sandbox does not compare the project again when it reads a binding.
- Archiving or deleting a session removes its binding (the server watches `session.archived` and `session.deleted`). A session
  that is un-archived comes back without its extra folders and cannot be bound again; a sub-session the server recorded keeps its binding
  on archive and loses it on delete; editing a project's settings does
  not touch the sessions already running in it, which keep their folders until they are archived. The editor says so.

**Places that are never an extra folder.** The rule is closed by default, not a list of bad places (`protectedPlace` in the sandbox
package, asked by the sandbox when it reads a binding and by the projects file when it validates one, so the two cannot differ).
Inside the home directory a folder is refused when **any component of its path starts with a dot** (`~/.ssh`, `~/.config`,
`~/.local`, `~/.opencode`, `~/.agents`, `~/.bun/bin`, `~/.cargo/bin`, `~/.nvm`, `~/.vscode`, `~/.claude`, ... and `~/dev/.hidden`),
and inside `~/Library`, `~/Applications` and `~/bin`. Every folder in the server's `PATH`, what is inside it and each of its
parents is refused. Outside the home directory: `/System`, `/usr`, `/bin`, `/sbin`, `/etc`, `/Library`, `/Applications`, `/Volumes`,
`/opt`, `/Users/Shared`, `/cores`, `/dev`, and `/private` except its temporary folders (`/private/tmp`, `/private/var/folders`,
where `os.tmpdir()` lives). `$MOLLY_HOME` and the server's own data, config, state and cache folders wherever XDG points them
(under `opencode` and under `OPENCODE_DIR_NAME`) are refused too, with their parents. All of it is judged by real path and ignores
letter case. The home directory itself and the filesystem root go without saying.

The one thing let through is **a worktree the server made itself**: `<data>/worktree/<project>/<name>` (under `~/.local` by
default), exactly two levels below the server's worktree folder and a linked worktree (its `.git` is a file), so neither a folder
inside it, the folders above it, nor one somebody made by hand in there passes. A folder on an external disk (`/Volumes/...`)
cannot be an extra folder; the main folder is the session's own workspace and is not held to this rule. Shell startup files
(`~/.zshrc`, ...) are files in the home directory, which is refused as a whole.

## Seeing and cleaning up

The top bar shows `· +N` for N extra folders (their names in the tooltip), the Inspector has a Folders section with each
folder and its branch. Archiving a session offers to remove **all** its worktrees; each is asked for without force, and
only a folder refused for uncommitted work is offered again, with its own button. The worktrees a start made are
recorded in the session's `molly.worktrees` metadata, and only those are offered; one that holds files git ignores, a commit
no branch has, or sits on another branch stays and is named with the reason. A start that never produced a session (aborted,
rolled back, or finished after it was abandoned) takes its worktrees back, newest first and never forced, and empties the
binding.

## Sub-sessions

A session the brain starts (`session_start`, see [team.md](team.md)) takes the folders of its parent. With its own worktree
(the default) it gets a worktree of every extra folder from that folder's current commit and a binding that lists only those, so it
writes there and not in the parent's folders. A folder that is not in a git repository is not given. A shared session
(`use_worktree: false`) works in the parent's folders in Plan mode. The binding is written once, before the session exists, as for
any session. A child with worktrees of its own cannot write the parent's folders in any mode (the keep-out list in
[sandbox.md](sandbox.md)), and archiving it keeps its binding.

## Importing from Claude Desktop

Settings → Projects → Import presets from Claude reads (only when the button is pressed, only these two files)
`~/Library/Application Support/Claude/ccd-session-presets.json` and `~/Library/Application Support/Claude-Home/ccd-session-presets.json`
and lists the presets with checkboxes. Nothing else of Claude's is read. Nothing is ticked when the list opens and each row
shows its folders, because an imported preset's folders become writable for the agent.

An imported preset becomes the settings of the project its main folder belongs to and **replaces** what that project had.
Its name is not kept as a separate entity: the project keeps its own name.
What the files look like, and how they are read (`packages/core/src/plugin/molly/projects-claude.ts`):

- **The real shape** is `{ "byAccount": { "<account uuid>": { "presets": [...], "builtIns": { "local": { "settings": {...} } },
  "seededFromDraft": true } } }`. The presets of every account are merged. The older flat shapes (a top-level array, or
  `{ "presets": [...] }`) are read too. A file with accounts but no presets is an empty list, not an error.
- **A preset**: `id, name, createdAt, lastUsedAt, target { kind: "local", cwd, additionalFolders?, folderSettings? { [path]: {
  worktree?, branch? } } }, settings { modelId?, effort?, worktree?, fastMode?, branch? }`. A preset with no `settings` of its
  own takes its account's `builtIns.local.settings` (the defaults of Claude's built-in Local environment); with none of those
  it imports with no model, no variant and no worktree.
- **Claude and Claude-Home together**: the same preset in both files (same folder and name, ignoring case) is listed once,
  the one from Claude first, but only when everything else is the same too (folders, model, effort, worktree). If it
  differs, the second is not dropped silently: it is listed as left out, with the reason ("another preset with this name and
  folder is listed, and this one differs"). Two accounts keep their own presets, each marked with its account (the first
  8 characters of the id), when more than one account was read.
- **The folder**: a main folder Molly may not work in (`~/.ssh` and the other protected places) is shown with the reason
  and is not imported.
- **The model** (`mapModel`), and what the row says about it:
  - the same ID when the catalog has it (`[1m]` kept when the catalog has it with it): nothing to say;
  - an ID with a version the catalog does not list becomes the alias of its family (`opus`, `sonnet`, `haiku`, `fable`),
    with a note: "Model mapped to alias opus (was claude-opus-4-1)". A bare family name maps without a note;
  - `[1m]` is never dropped silently: the note says the 1M-context form is not kept;
  - `opusplan` is a mode of Claude Code, not Opus: no model, with a note. The same for any name that is not a model of
    these families;
  - nothing at all in the catalog: no model, with a note.
- **The effort** becomes `variant`: itself when the model has that level, else the nearest level it has (the lower on a
  tie), else none, with a note ("Effort xhigh mapped to high: the model has no xhigh"). The notes of a row are shown under
  it as a muted line (`Preset.note`).

## Migration from environments

On the first start of a build with projects, the server moves `$MOLLY_HOME/environments.json` once:

- each environment goes into the project of its main folder (its folders, worktree, branch, model and effort), and the
  built-in Local environment's settings become `defaults`;
- when several environments point at one repository, the one used last (`lastUsedAt`) is kept;
- the old file is kept as `$MOLLY_HOME/environments.json.bak`, and `$MOLLY_HOME/projects-migration.json` lists what
  happened to each environment (moved, or left out and why);
- `list` reports the counts (`migration`: carried over, left out) until the window has shown its notice once and called
  `ackMigration`.

Bindings of sessions already running are untouched: they keep the folders they were started with.

## Not done

Setup scripts, environment variables and network profiles per project, project settings checked into the repository
(`.molly/projects.json` with approval), SSH and cloud targets, a way to change the branch prefix from the UI.
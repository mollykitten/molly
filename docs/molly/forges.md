# Forges: GitHub, GitLab and the next one

A session can be tied to a pull request (a merge request on GitLab). Until now the code for that read `gh` and `glab` side by side, with `if (host === "gitlab")` in the runner, the parsers and the prompts. This document maps what is there, and describes the forge layer that replaces the branching: one `ForgeSpec` (pure) and one `ForgeProvider` (IO) per forge, so the next provider (Gitea or Forgejo, Bitbucket) is a spec file, an adapter file and one line in each registry.

The user-facing behaviour of pull requests, Auto-fix and Merge is in `git-and-pull-requests.md`. This file is about where the forge is decided and how a forge plugs in.

## 1. Map: what is tied to GitHub today

Everything lives in the places below. `packages/gui-plugins` has no pull-request code: the inspector's "Checks" section is Molly's own verification of the agent's work, not CI.

| Concern | Where | GitHub-specific parts |
| --- | --- | --- |
| Contract, parsers, state machine, prompts | `packages/schema/src/molly-git.ts` | `Host = "github" \| "gitlab"`; `parseRemote`/`parseRef` (`/pull/N`, `/-/merge_requests/N`); `hostOf` guesses GitLab from `/gitlab/i` in the host name, everything else is GitHub; `GH_VIEW_FIELDS`, `parseGhView`, `parseGhChecks`; `parseGlabView` (one check, a comment count); `repoArg`; `actionPrompt` names `gh`/`glab` and "pull request"/"merge request" |
| Runner | `packages/core/src/plugin/molly/git-cli.ts` | `fetch` (`gh pr view` + `gh pr checks`, or `glab mr view -F json`), `merge` (`gh pr merge --match-head-commit`, `glab mr merge --sha`), `knowsHost` (`gh|glab auth status --hostname`), `failure` text |
| Plugin and RPC | `packages/core/src/plugin/molly/git.ts`, `git-store.ts` | `molly.git` RPC: `list detect bind unbind refresh setAutoFix autoFixStarted merge`; URL shape `/pull/N` or `/-/merge_requests/N` built in `bind`; the link policy (`PUBLIC_HOSTS`, the folder's own remote) |
| Window | `packages/app/src/quiet/git/` (`state.ts`, `view.ts`, `chip.tsx`, `wrapup.tsx`), `quiet/session/screen.tsx`, `quiet/adapter/nav.ts` | `#N` label, "Pull request" nouns, "CI passing", "Checks", `quiet.git.open.github|gitlab`, the `gh pr create` / `glab mr create` detection in `view.ts` |
| Sandbox | `packages/plugins/molly-sandbox/src/rules.ts` | `merge-pr`: asks before `gh pr merge`, `glab mr merge`, and the API calls that merge. Applies to the agent, not to the server's own calls |
| i18n | `packages/app/src/runtime/i18n/{en,ru}.ts`, keys `quiet.git.*` | all nouns |
| Tests | `packages/schema/test/molly-git.test.ts`, `packages/core/test/plugin/molly/git-cli.test.ts`, `git-rpc.test.ts`, `packages/app/src/quiet/git/view.test.ts`, `packages/app/e2e/regression/quiet-git*.spec.ts`, Lab stories `quiet/kit-places.lab.tsx` (`GitNoPr`, `GitPr`, `GitMergeConfirm`) | fake `gh` in `packages/schema/test/fixtures/git/` |

Where the credentials come from today: the tools' own login. The server runs `gh` and `glab` with an argument list, with the server's own secrets scrubbed from the environment (`scrubBoundaryEnv`). Molly reads no token and keeps none.

What GitLab gets today (the gaps this change closes): the head pipeline is one check named `pipeline`; comments are a count (`user_notes_count`) with no text; no jobs, no logs, no approvals, no unresolved-thread count; the merge dialog offers the same three methods whatever the project allows; `hostOf` knows a self-hosted GitLab only if its name contains `gitlab`; a remote with a port in the web address (`https://git.corp:8443/g/r.git`) loses the port.

## 2. Design

### The model has no forge words

`MollyGit.Snapshot` stays the wire contract; it already speaks of a "change" with CI, checks, mergeability and remarks. What changes is additive and optional, so a GitHub snapshot is byte-for-byte what it was:

- `ci.checks[]` entries may carry `group` (a GitLab stage, a GitHub workflow) and `id` (a job id as a string, for the log).
- `ci.pipeline?` `{ id, state, link }`: the run the checks belong to (GitLab's head pipeline). GitHub has none.
- `threads?` `{ open, total }`: resolvable discussions and how many are unresolved.
- `approvals?` `{ required, given }`.
- `mergePlan?` `{ methods, reason? }`: the strategies the project allows, in the order the dialog shows them, and why the change is `blocked` in a word (`ci`, `approvals`, `discussions`, `rebase`, `other`). Absent means all three methods (GitHub, as before).

`Ref.host` becomes the **forge id** (still `"github" | "gitlab"` on the wire; the next forge adds a line to `SPECS`). The window never branches on it. It asks `MollyGit.terms(host)` for words (see "UI" below).

### `ForgeProvider`: a pure half and an IO half

Dependencies run Schema → Core and Schema → Window, so what the window also needs (words, link shapes, prompts, parsers) cannot live in core. Each forge is therefore two pieces.

**`ForgeSpec`: pure, no IO, used by the server and the window.** The type is `packages/schema/src/molly-forge.ts`; each forge is one file next to it (`molly-forge-github.ts`, `molly-forge-gitlab.ts`), and the registry is `packages/schema/src/molly-forges.ts` (`SPECS`, `HOSTS`, `spec(host)`, `ofPublicHost`, `PUBLIC_HOSTS`, `guess`). `Host` is derived from `SPECS`, so a forge id exists in exactly one place. The registry also gives `FALLBACK` (the forge a plain unknown host is read as, and the one the window speaks in when it knows no remote) and `PUBLIC` (the public hosts with their forges, which Settings shows as built in).

```ts
type ForgeSpec = {
  id                      // "github" | "gitlab"
  terms                   // { tool, change, create, sign, site, icon }: "gh"/"glab", "pull request"/"merge request", "#"/"!", "GitHub"/"GitLab", "pull-request"/"fox"
  publicHost?             // "github.com": built in, always trusted
  guess?(bare)            // a name with no entry that this says is this forge's (GitLab: /gitlab/i)
  fallback?               // the forge a plain unknown host is read as (GitHub, as before); exactly one spec has it
  portInHostname          // GitLab: a web port is part of the host's name; GitHub: it is not (a GitHub host with a port is refused)
  skippedCiMerges         // may a change with only skipped/manual checks merge when the forge says "mergeable" (GitLab yes, GitHub no)
  login(hostname)         // the command that signs the CLI in on a host: `gh auth login --hostname H`, `glab auth login --hostname H`, `GITLAB_HOST=H:port glab auth login`
  installPage             // where the CLI is installed from, besides Homebrew
  parseLink(text)         // https link of a change → { hostname, repo, number }
  webUrl(ref)             // the canonical link
  repoArg(ref)            // the text `--repo` wants, always naming the host
  words                   // the window's i18n keys this forge says differently: `<key>.<id>` exists for each
  prompts                 // { createDraft, failedChecks, readComments }: the sentences of the agent's prompts that differ
}
```

`molly-git.ts` keeps its exports (`parseRemote`, `parseRef`, `webUrl`, `repoArg`, `actionPrompt`, `terms`, `markOf`, `wording`, `ciAllowsMerge`), and each of them looks the spec up; none of them names a forge. The window does the same: it asks `MollyGit.terms(host)` for the mark and the icon and `MollyGit.wording(key, host)` for the key. The two things that stay with one forge are GitHub's `gh` JSON parsers (`parseGhView`, `parseGhChecks`, kept where they were so GitHub's tests are untouched) and GitLab's REST parsers (`molly-gitlab.ts`).

**`ForgeProvider`, in `packages/core/src/plugin/molly/forge/`: IO only.** `github.ts` and `gitlab.ts` each export a `Provider`, and `registry.ts` maps `Host` to it (a `Record<Host, Provider>`, so a forge added to `SPECS` without a provider does not compile). A provider takes a validated `Ref` and a runner and returns model values or a `Failure`.

```ts
interface Provider {
  readonly id: Host
  /** One look: the change, its pipeline with jobs (or checks), discussions, approvals, mergeability. */
  fetch(ref, now, run, cwd?): Promise<Fetched>
  /** The open change that comes from a branch (gh pr list --head / merge_requests?source_branch=). A read. */
  forBranch(remote, branch, run, cwd?): Promise<Ref | Failure | undefined>
  /** Merge with a strategy, pinned to `sha`; never auto-merge, never as an administrator. */
  merge(ref, method, sha, run, cwd?): Promise<Result | Failure>
  /** Whether the tool is signed in for this host (the CLI's own login). */
  auth(hostname, run): Promise<"signed-in" | "signed-out" | "missing">
}
```

There is no `failedLog` any more. Fix CI does not put a log in the prompt (a log is text a job printed): the prompt names the failed job ids the server checked, and the agent reads each log itself with `glab ci trace <job-id>` (GitHub: `gh pr checks` and the failed run's log), as untrusted output.

`git-cli.ts` keeps its exported names (`fetch`, `merge`, `remote`, `forBranch`, `authState`, `knowsHost`, `run`, `failure`, `isFailure`) and is a facade that resolves the provider and delegates, so `git.ts` (the RPC) changes only where it builds URLs and applies the link policy.

**Adding a forge (Gitea, Forgejo, Bitbucket).** Nothing in Settings, the chip or `molly-git.ts` changes: they read the registry (the add form's forge switch is `MollyForges.HOSTS`, its default `FALLBACK`, the built-in rows `PUBLIC`, the port rule `portInHostname`, the sign-in command `login`). What a new forge needs:

1. `packages/schema/src/molly-forge-<id>.ts`: the spec (terms, `publicHost?`, `guess?`, `portInHostname`, `skippedCiMerges`, `login`, `installPage`, `parseLink`, `webUrl`, `repoArg`, `words`, `prompts`).
2. One line in `SPECS` (`molly-forges.ts`).
3. `packages/core/src/plugin/molly/forge/<id>.ts`: the provider (`fetch`, `forBranch`, `merge`, `auth`) and one line in `registry.ts` (a `Record<Host, Provider>`: a forge in `SPECS` without a provider does not compile).
4. The i18n keys the spec lists in `words` (`<key>.<id>`), in `en.ts` and `ru.ts`; the parity tests check them.
5. A mark: `terms.icon` is one of the kit's `ForgeIcon` kinds; a forge with its own mark adds the kind to `ForgeIconKind` in the kit and to `Terms["icon"]`, with a Lab story.

The registry test (`molly-git.test.ts`, "the forge registry") checks every spec's links round-trip and that exactly one forge is the fallback.

GitHub stays **as it is**: the same `gh` argument lists, the same parsers in the same file, the same failure texts; it is wrapped in a `ForgeSpec` and a `ForgeProvider` and not rewritten. Its existing tests keep passing untouched, which is the test of "no change for GitHub". `forBranch` is the one new GitHub call (`gh pr list --head`, read only).

### Transport: how GitLab is called

GitLab has no `gh pr view --json` equivalent that returns jobs, discussions and approvals, so the GitLab adapter speaks the REST API v4 (read against docs.gitlab.com: merge requests, discussions, pipelines and jobs, approvals, project settings) through a `Transport` (`forge/gitlab.ts`):

```ts
type Request = { method: "GET" | "PUT"; path: string; query?: Record<string, string>; fields?: Record<string, string | boolean>; hostname: string; cwd?: string }
type Response = { ok: true; status: number; body: unknown; text: string; next?: number } | { ok: false; status?: number; failure: Failure }
type Transport = (request: Request) => Promise<Response>
```

Reads are `GET`, the merge is one `PUT` with `sha`, `squash` and `should_remove_source_branch=false`; there is no `POST`. `next` is the `X-Next-Page` header. The one transport built is **`glab api`** (`glab(run)`): `glab api -i --method M <path>[?query] [--field/--raw-field]`, with the host set by the server. `glab` knows the login for any host, self-hosted included, and takes care of tokens and refresh. The project path is always URL-encoded (`group%2Fsub%2Frepo`), never `:fullpath`, so no `.git/config` of the cwd decides where the call goes. Checked on glab 1.82.0: `--hostname host:port` is **refused** ("invalid hostname"), while `GITLAB_HOST=host:port` is accepted. So the server sets `GITLAB_HOST` explicitly on every `glab api` call, with or without a port, and never passes `--hostname`. `-i` makes `glab` print the response headers, which is how a status and the next page are read; a non-2xx exits non-zero, and when there are no headers the status is read from the error text (401/403/404/405/409/422).

The adapter, its parsers and its tests do not know which transport ran, so a token transport (a second `Transport` that calls `https://<host>/api/v4/…` with `PRIVATE-TOKEN`) would change no adapter. Nothing implements it: see section 4. Tests run the real `glab(run)` against a fake `glab` script (`packages/schema/test/fixtures/git/bin/glab`) or against a scripted `Runner` that answers page by page: no network and no real `glab`.

Molly never reads another app's credentials: not `~/.config/glab-cli/config.yml`, not a keychain entry of `glab`. `glab` runs and uses its own login.

**Lists are paged.** Discussions and the jobs of the pipeline are read 100 at a time, following `X-Next-Page`, up to 5 pages (500 items). A list that is longer, or a later page that cannot be read, leaves what was read and sets `snapshot.partial`; the popover then says "Showing part of the checks and comments". The rest of the look is never failed by a list.

**A fork's pipeline.** The jobs are read from the project that ran the head pipeline (`head_pipeline.project_id`, a number the parser checks), not from the target project: a merge request from a fork has its jobs in the fork.

**A merge with no answer.** If the `PUT` times out, the request may have reached GitLab. The failure says "may have been merged. Check its state.", the server looks again and publishes at once, and the window refreshes: it never claims the merge was not done. (GitHub's `gh pr merge` gets the same message.)

### GitLab mapping

| Model | GitLab |
| --- | --- |
| Ref number | `iid`; label `!212` |
| state | `state` (`opened`, `merged`, `closed`, `locked`) and `draft` |
| headSha | `sha` |
| merge | `detailed_merge_status`: `mergeable` → mergeable; `conflict`, `need_rebase`+conflicts → conflicting; `checking`, `unchecked`, `preparing` → unknown; `ci_must_pass`, `ci_still_running`, `not_approved`, `discussions_not_resolved`, `draft_status`, `requested_changes`, `need_rebase`, others → blocked, with `mergePlan.reason` |
| ci | head pipeline status plus its jobs (`/pipelines/:id/jobs` of the project that ran it, `allow_failure` jobs that fail count as skipped, not failed); pipeline `success`→pass, `failed`→fail, `canceled|canceling`→cancelled, `skipped`→skipped, `manual|scheduled`→skipped (a pipeline of only manual jobs is `skipped`; Merge stays offered when GitLab says `mergeable`, see `skippedCiMerges`), `created|waiting_for_resource|preparing|pending|running`→pending |
| remarks | `/discussions`: non-system notes with text; an unresolved resolvable thread is a `comment`, one on a diff is marked inline; counts exclude the author's own notes and a bot's (`bot: true`, `project_N_bot…`, a name ending in `-bot`/`_bot`; heuristic) |
| review | `approvals`: `approved` when `approvals_left` is 0 and the rule needs some, `review_required` when more are needed; `requested_changes` from `detailed_merge_status` |
| merge | `PUT /merge` with `sha` (pin), `squash`, never `auto_merge`/`merge_when_pipeline_succeeds`; methods from the project (`merge_method`: `merge`, `rebase_merge`, `ff`; `squash_option`) |
| Fix CI | the failed job ids go in the prompt; the agent reads each log with `glab ci trace <job-id>`. Molly does not fetch or quote a log |

`merge_when_pipeline_succeeds` (now `auto_merge`): Molly does not ask for it. A change whose pipeline is still running is `blocked` with reason `ci`, and the dialog offers no merge until the pipeline passes, like GitHub. A project that insists on "pipelines must succeed" is honoured by GitLab itself on top of that.

### Which host is which

The forge of a remote is decided in this order:

1. `github.com` → GitHub, `gitlab.com` → GitLab.
2. The **configured hosts** (Settings → Forges): `{ hostname, forge }`. This is the only reliable answer for a self-hosted host, because its name says nothing.
3. The old guess: a name that contains `gitlab` is GitLab. Kept so nothing that worked stops working; the Settings page shows such a host as "guessed" so the person can confirm it.
4. Otherwise GitHub (Enterprise), as before.

A port is part of a host's name only for a forge whose spec says so (`portInHostname`: GitLab). It is kept for `https://` remotes (`git.corp:8443` is the web address) and dropped for `ssh://` and scp-style remotes (the port there is SSH's). **The name is matched exactly**, port included, and a port is written one way (`08443` is `8443`, any case is lowercase). So with only `git.corp:8443` in the list, `https://git.corp/g/r.git` (port 443) is **not** that host: it is not trusted, not linkable and not tied, and `trusted("git.corp")` is false. One exception, on purpose: an ssh or scp remote has no web port to compare, so it finds the one entry of its name that has a port. GitHub hosts never carry a port: `gh` takes a bare name, so adding a GitHub host with a port is refused (Settings and the server), and an https remote on a port of a GitHub host (`https://ghe.corp:8443/o/r.git`) is not read as a remote at all: the `detect` call answers `problem: { kind: "port", forge }` and the popover says Molly cannot follow it, instead of the port vanishing and the calls going to port 443. GitLab change links accept a port too (`https://git.corp:8443/g/r/-/merge_requests/5`). A GitLab under a sub-path (`https://corp/gitlab/…`) cannot be told from a group called `gitlab` and is not supported; the limit is in section 5.

The link policy widens by exactly one thing, on purpose: a pull request can be linked on github.com, gitlab.com, the folder's own remote host (the person's explicit link, tool signed in there, as today), and now a host in the configured list. Nothing else, so a link cannot send a tool or a token to a host somebody else chose.

**Automatic ties.** Today a change the agent opens is tied by itself only on github.com and gitlab.com, so on a self-hosted GitLab the chip appears only after the person links the merge request. A host in the configured list is the person's own decision about trust, so automatic ties are allowed there as well (same checks: the repository the folder pushes to, the session's own branch, never over a tie, never a dismissed one). A host that is only guessed from its name, or only the folder's remote, stays manual.

### Authorization

The tool's own login, per host: `gh auth status --hostname H` / `glab auth status --hostname H`: `--hostname` keeps the answer about this host (without it `glab` reports every host it knows, and one broken neighbour reads as signed out). A GitLab host with a port is asked through `GITLAB_HOST` alone, because `glab` refuses `--hostname host:port`. Molly runs the tool; the tool holds the secret. Molly stores no token.

The Settings page shows per host: name, forge, status (signed in, not signed in, tool missing), a Check button, and a hint with the command of that forge's own tool (the spec's `login`); when `glab` is not installed, how to install it (`brew install glab`, or the GitLab CLI install page). There is no token field. It reads status, never a secret.

### UI

Words come from the forge, not from `if (host)`. `MollyGit.terms(host)` gives the mark (`#57` / `!212`) and the icon; `MollyGit.wording("quiet.git.chip", host)` gives `quiet.git.chip.gitlab` for a key the spec lists in `words`, else the base key. The chip, popover, sidebar mark, Merge dialog and the wrap-up box use the same helpers. The forge's icon is the kit's `ForgeIcon` (`icon: "pull-request" | "fox"`), drawn in the chip and the popover footer.

Settings → Forges is built from kit components only (`SettingsPage`, `Section`, `Row`, `TextField`, `Select`, `Button`, `Notice`, the table and `VisuallyHidden` of `@molly/quiet-kit`), has its own item in the Settings menu after Providers, and has no CSS file of its own.

### Security (unchanged rules, extended)

- Argument lists, never a shell; every value is a number, a validated name or a constant. `glab api` gets a URL-encoded path built from a repository that passed `validRepo`; the host given in `GITLAB_HOST` passed `validHostname` (with an optional `:port`).
- Calls go only to hosts that are public, the folder's own remote, or configured by the person. Adding and removing a host (`addHost`, `removeHost`, and the rest of the host routes) is the person's alone: those RPC routes are not on Code Mode's list and the shell check refuses them like the other `molly.git` routes (tested).
- What the forge returns is untrusted text: cut, control characters removed, shown as text.
- The agent's merge rules in the sandbox are unchanged; the server's own GitLab merge is the person's click, as for GitHub.

## 3. What is built

1. Schema: additive model fields, `ForgeHost`, the spec files and registry (`molly-forge*.ts`, `molly-forges.ts`), `terms`/`wording`, remote parsing with the configured hosts and ports, the GitLab parsers (`molly-gitlab.ts`: `parseMr`, `parseJobs`, `parseDiscussions`, `parseApprovals`, `parseProject`, `snapshot`).
2. Core: `forge/` (`runner.ts`, `provider.ts`, `registry.ts`, `github.ts`, `gitlab.ts`), `git-cli.ts` as a facade, `git-hosts.ts` and the host routes of the `molly.git` RPC (`hosts`, `addHost`, `removeHost`, `checkHost`, `find`), its store `$MOLLY_HOME/git/hosts.json`.
3. Window: terms and icon in the chip, popover, sidebar, wrap-up box; Settings → Forges.
4. Tests: detect (gitlab.com, self-hosted with a port and sub-groups, ssh and https), pipeline status mapping, adapters against a fake `glab` and a scripted runner with no network, view and i18n parity, Lab stories and e2e for a GitLab merge request in both themes.

## 4. Decision: where a token lives (and a known gap)

The first brief assumed "the system secret store Molly already uses for keys". There is none. The decision (variant A): **`glab` only, Molly stores no token, there is no token field.** A machine without `glab` cannot use GitLab until `glab` is installed. The `Transport` seam stays, so a token transport can be added later without touching an adapter, either on top of the `credential` table (B) or a real OS keychain (C, a separate task).

**Known gap (not caused by this change).** Provider API keys are stored as JSON, unencrypted, in the server's SQLite `credential` table (`packages/core/src/credential/sql.ts`, service `packages/core/src/credential.ts`). The Electron app has no keychain code (the smoke launcher runs with `--use-mock-keychain`). Anyone who can read the database file reads every key. Fixing that is its own task: it needs a decision about where the secret lives for a server that runs without the desktop shell.

## 5. Known limits

- GitLab under a sub-path, and a self-hosted host whose web address differs from its git address, are not supported.
- `glab api` cannot be given a host with a port through `--hostname`; the server uses `GITLAB_HOST` for it (see Transport).
- A project that merges only through a merge train or needs a rebase first shows `blocked` (reason `rebase`/`other`); Molly does not rebase for the person.
- Only GitHub and GitLab have adapters. Gitea/Forgejo and Bitbucket are a spec, an adapter and one line in each registry (see "Adding a forge").
- **Not checked against a live GitLab.** The fixtures under `packages/schema/test/fixtures/git/gitlab/` are shaped after GitLab's API documentation, not recorded from a live host. The format of `glab api -i` (the status line and headers before the body, `X-Next-Page`) and its exit codes (non-zero on a non-2xx status) are taken from the documentation and from glab 1.82 `--help`; the fake `glab` and the scripted runners in the tests assume them. None of this was run against a real GitLab, and the merge call was never run against a real host. A read-only look at a real project is the first thing to do before relying on it.
- `forBranch` finds a merge request by `source_branch` for the "link found on this branch" suggestion. A job's log is not read by molly at all.
- `glab` is run with the token variables of its environment (`GITLAB_TOKEN`, `GITLAB_ACCESS_TOKEN`, `OAUTH_TOKEN`, `CI_JOB_TOKEN`) removed for every host but gitlab.com, and with `GITLAB_API_HOST`, `GITLAB_URI` and `GL_HOST` removed always: a token in the environment is meant for one host and would otherwise go to whichever host a call names. A self-hosted host is reached with the login that `glab auth login` stored for it. `glab api` runs in no repository (no `cwd`), so a folder's own git config does not take part.
- A host with a port is signed in with `GITLAB_HOST=host:port glab auth login` (Settings shows that command); `glab auth login --hostname host:port` is refused by glab 1.82. The `GITLAB_HOST` form for `auth login` is expected to work as it does for `api` but was not run against a real host.
- A port entry (`git.corp:8443`) is found by an ssh or scp remote of the same name (the port of ssh is SSH's) when it is the only entry of that name. Everywhere else the name is matched with its port, exactly: an https name without the port is not that entry, and an entry without a port stands for the portless name only.
- Removing a host in Settings unties the sessions tied to a merge request on it.
- Discussions and jobs are read up to 500 each (5 pages of 100); beyond that the popover says it shows a part. Bot notes are recognized by name and by `bot: true`; a bot with an ordinary name is counted as a person.
- A merge that got no answer says "check the state" and refreshes; molly does not retry a merge.

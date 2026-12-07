# Forges: GitHub, GitLab and the next one

A session can be tied to a pull request (a merge request on GitLab). Until now the code for that read `gh` and `glab` side by side, with `if (host === "gitlab")` in the runner, the parsers and the prompts. This document maps what is there, and describes the forge layer that replaces the branching: one `ForgeProvider` per forge, so the next provider (Gitea or Forgejo, Bitbucket) is one adapter and a line in the registry.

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

`Ref.host` becomes the **forge id** (still `"github" | "gitlab"` on the wire; the next forge adds a literal). The window never branches on it. It asks `MollyGit.terms(host)` for words (see "UI" below).

### `ForgeProvider`: a pure half and an IO half

Dependencies run Schema → Core and Schema → Window, so what the window also needs (words, link shapes, prompts, parsers) cannot live in core. Each forge is therefore two pieces.

**`ForgeSpec`, in `packages/schema/src/molly-forge.ts`: pure, no IO, used by the server and the window.**

```ts
interface ForgeSpec {
  readonly id: Host                           // "github" | "gitlab"
  readonly tool: string                       // the CLI it prefers: "gh", "glab"
  detect(url: string): Remote | undefined     // remote URL → repository on this forge (kept port rules are the forge's own)
  parseRef(link: string): Ref | undefined     // https link of a change → Ref
  webUrl(ref): string                         // canonical link
  terms: Terms                                // nouns, mark ("#57" / "!212"), CI word: see "UI"
  prompts: { createPr, fixCi, addressComments }   // the fixed agent prompts of this forge
  // the parsers for what this forge's API returns: GitHub keeps parseGhView/parseGhChecks where they are,
  // GitLab adds parseMr, parsePipeline, parseJobs, parseDiscussions, parseApprovals, parseProject
}
```

`molly-git.ts` keeps its exports; `parseRemote`, `parseRef`, `actionPrompt` and `repoArg` become thin lookups into the spec registry. Which spec owns a remote is decided by "Which host is which" below.

**`ForgeProvider`, in `packages/core/src/plugin/molly/forge/`: IO only.** It takes a validated `Ref` and a `Transport` and returns model values or a `Failure`.

```ts
interface ForgeProvider {
  readonly spec: ForgeSpec
  /** One look: the change, its pipeline with jobs (or checks), discussions, approvals, mergeability. */
  fetch(ref, now, io): Promise<Fetched>
  /** The change opened from a branch, if any (gh pr list --head / merge_requests?source_branch=). */
  forBranch(remote: Remote, branch: string, io): Promise<Ref | undefined | Failure>
  /** The log of one failed job, the last lines, for Fix CI. */
  failedLog(ref, checkId, io): Promise<Log | Failure>
  /** Merge with a strategy, pinned to `sha`; never auto-merge, never as an administrator. */
  merge(ref, method, sha, io): Promise<Result | Failure>
  /** Whether the person is signed in for this host (CLI login, or a token entered in Molly). */
  auth(hostname, io): Promise<AuthState>
}
```

`git-cli.ts` keeps its exported names (`fetch`, `merge`, `remote`, `knowsHost`, `run`, `failure`, `isFailure`) and becomes a facade that resolves the provider and delegates, so `git.ts` (the RPC) changes only where it builds URLs and applies the link policy.

GitHub stays **as it is**: the same `gh` argument lists, the same parsers in the same file, the same failure texts; it is wrapped in a `ForgeSpec` and a `ForgeProvider` and not rewritten. Its existing tests keep passing untouched, which is the test of "no change for GitHub". `forBranch` is the one new GitHub call (`gh pr list --head`, read only).

### Transport: how GitLab is called

GitLab has no `gh pr view --json` equivalent that returns jobs, discussions and approvals, so the GitLab adapter speaks the REST API v4 (checked against docs.gitlab.com: merge requests, discussions, pipelines and jobs, job trace, approvals, project settings) through a `Transport`:

```ts
type Transport = (req: { method: "GET" | "PUT" | "POST"; path: string; query?: Record<string,string>; hostname: string }) => Promise<{ status: number; body: unknown | string }>
```

Two transports, tried in this order per host:

1. **`glab api`** (the default, and what the user already has): `glab api -i projects/<url-encoded path>/merge_requests/<iid>`, with the host set by the server. `glab` knows the login for any host, self-hosted included, and takes care of tokens and refresh. The project path is always URL-encoded (`group%2Fsub%2Frepo`), never `:fullpath`, so no `.git/config` of the cwd decides where the call goes. Checked on glab 1.82.0: `--hostname host:port` is **refused** ("invalid hostname"), while `GITLAB_HOST=host:port` and `--repo https://host:port/g/r` are accepted. So the server sets `GITLAB_HOST` explicitly on every `glab api` call (overriding whatever the environment had) and passes `--hostname` only for a host with no port. `-i` makes `glab` print the response headers, which is how a status is read; a non-2xx exits non-zero. What each error text looks like for merge (405, 409, 422) is mapped from that output and is to be confirmed on a live read of a real host; the merge call itself is never run against a real host in this change.
2. **A token the person entered in Molly**, sent as `PRIVATE-TOKEN` over HTTPS to `https://<host>/api/v4/…` by the server, only for a host that is in the configured list (or `gitlab.com`). Used when `glab` is not installed, or is not signed in for that host. **Open question, see section 4.**

Both implement the same `Transport`, so the adapter, its parsers and its tests do not know which one ran. Tests pass a fake transport that answers from recorded fixtures: no network, no `glab`.

Molly never reads another app's credentials: not `~/.config/glab-cli/config.yml`, not a keychain entry of `glab`. Either `glab` runs, or the person typed a token into Molly.

### GitLab mapping

| Model | GitLab |
| --- | --- |
| Ref number | `iid`; label `!212` |
| state | `state` (`opened`, `merged`, `closed`, `locked`) and `draft` |
| headSha | `sha` |
| merge | `detailed_merge_status`: `mergeable` → mergeable; `conflict`, `need_rebase`+conflicts → conflicting; `checking`, `unchecked`, `preparing` → unknown; `ci_must_pass`, `ci_still_running`, `not_approved`, `discussions_not_resolved`, `draft_status`, `requested_changes`, `need_rebase`, others → blocked, with `mergePlan.reason` |
| ci | head pipeline status plus its jobs (`/pipelines/:id/jobs`, `allow_failure` jobs that fail count as skipped, not failed); pipeline `success`→pass, `failed`→fail, `canceled|canceling`→cancelled, `skipped`→skipped, `manual|scheduled`→skipped, `created|waiting_for_resource|preparing|pending|running`→pending |
| remarks | `/discussions`: non-system notes with text; an unresolved resolvable thread is a `comment`, one on a diff is marked inline; counts exclude the author's own notes, as GitHub's do |
| review | `approvals`: `approved` when `approvals_left` is 0 and the rule needs some, `review_required` when more are needed; `requested_changes` from `detailed_merge_status` |
| merge | `PUT /merge` with `sha` (pin), `squash`, never `auto_merge`/`merge_when_pipeline_succeeds`; methods from the project (`merge_method`: `merge`, `rebase_merge`, `ff`; `squash_option`) |
| Fix CI log | `GET /jobs/:id/trace`, last ~200 lines, cut and cleaned like every outside text |

`merge_when_pipeline_succeeds` (now `auto_merge`): Molly does not ask for it. A change whose pipeline is still running is `blocked` with reason `ci`, and the dialog offers no merge until the pipeline passes, like GitHub. A project that insists on "pipelines must succeed" is honoured by GitLab itself on top of that.

### Which host is which

The forge of a remote is decided in this order:

1. `github.com` → GitHub, `gitlab.com` → GitLab.
2. The **configured hosts** (Settings → Forges): `{ hostname, forge }`. This is the only reliable answer for a self-hosted host, because its name says nothing.
3. The old guess: a name that contains `gitlab` is GitLab. Kept so nothing that worked stops working; the Settings page shows such a host as "guessed" so the person can confirm it.
4. Otherwise GitHub (Enterprise), as before.

A remote's port is kept for `https://` remotes **only when the forge resolves to GitLab** (`git.corp:8443` is the web address there; GitHub remotes keep dropping it, as today) and dropped for `ssh://` and scp-style remotes (the port there is SSH's). GitLab change links accept a port too (`https://git.corp:8443/g/r/-/merge_requests/5`). A GitLab under a sub-path (`https://corp/gitlab/…`) cannot be told from a group called `gitlab` and is not supported; the limit is in section 5.

The link policy widens by exactly one thing, on purpose: a pull request can be linked on github.com, gitlab.com, the folder's own remote host (the person's explicit link, tool signed in there, as today), and now a host in the configured list. Nothing else, so a link cannot send a tool or a token to a host somebody else chose.

**Automatic ties.** Today a change the agent opens is tied by itself only on github.com and gitlab.com, so on a self-hosted GitLab the chip appears only after the person links the merge request. A host in the configured list is the person's own decision about trust, so automatic ties are allowed there as well (same checks: the repository the folder pushes to, the session's own branch, never over a tie, never a dismissed one). A host that is only guessed from its name, or only the folder's remote, stays manual.

### Authorization

Per host, in this order, first that works:

1. The CLI's own login: `gh auth status --hostname H` / `glab auth status --hostname H`. Molly runs the tool; the tool holds the secret.
2. A token the person entered in Molly for that host (GitLab only for now). Stored by the server, never sent to the window after it is saved (the window sees "token saved" and a Remove button), never logged, never passed in an argument list; the HTTPS call is made by the server itself.

The Settings page shows per host: name, forge, status (signed in through `glab`, signed in with a token, not signed in, `glab` missing) and a Check button. It reads status, never a secret.

### UI

Words come from the forge, not from `if (host)`: `MollyGit.terms(host)` returns the noun keys (`pr`: "pull request" / "merge request", short `PR` / `MR`, mark `#57` / `!212`, `ci`: "Checks" / "Pipeline", "Open on GitHub" / "Open on GitLab") and the window picks the i18n key `quiet.git.<thing>.<forge>`. A new forge adds its keys and one line in `terms`. The chip, popover, sidebar mark, Merge dialog and the wrap-up box use the same helper. The forge's icon is the kit's `ForgeMark` (GitHub, GitLab), drawn in the chip and the popover footer.

Settings → Forges is built from kit components only (`SettingsPage`, `Section`, `Row`, `TextField`, `Select`, `Button`, `Notice`, `Table`, `SecretField`).

### Security (unchanged rules, extended)

- Argument lists, never a shell; every value is a number, a validated name or a constant. `glab api` gets a URL-encoded path built from a repository that passed `validRepo`; the host in `--hostname` passed `validHostname` (now with an optional `:port`).
- Calls go only to hosts that are public, the folder's own remote, or configured by the person.
- The token transport sends the token only over `https://`, only to a configured host, with no redirects followed to another host.
- What the forge returns is untrusted text: cut, control characters removed, shown as text.
- The agent's merge rules in the sandbox are unchanged; the server's own GitLab merge is the person's click, as for GitHub.

## 3. Plan of the change

1. Schema: additive model fields, `ForgeHost`, `ForgeSpec` and the registry, `terms`, remote parsing with the configured hosts and ports, GitLab parsers (`parseMr`, `parsePipeline`, `parseJobs`, `parseDiscussions`, `parseApprovals`, `parseProject`).
2. Core: `forge/` (providers, registry, transports; GitHub wrapped, GitLab new), `git-cli.ts` as a facade, `molly.forges` RPC (list/save/remove hosts, check, set/remove token) and its store under `$MOLLY_HOME/forges/`.
3. Window: terms and icon in the chip, popover, sidebar, wrap-up box; Settings → Forges.
4. Tests: detect (gitlab.com, self-hosted with port and sub-groups, ssh and https), pipeline status mapping, adapters on recorded fixtures with no network, view and i18n parity, Lab stories for a GitLab merge request in both themes.

## 4. Open question: where a typed token lives

The brief says to keep the fallback token in "the system secret store Molly already uses for keys". **There is none.** Provider keys are stored as JSON in the server's SQLite (`credential` table, `packages/core/src/credential/sql.ts`); the Electron app has no keychain code (the smoke launcher even runs with `--use-mock-keychain`). So the fallback needs a decision:

- **A. glab only.** No token in Molly at all. The Forges page shows "sign in with `glab auth login --hostname …`" and a Check button. Smallest, safest, nothing to leak. Cost: a machine without `glab` cannot use GitLab.
- **B. Token in the existing `credential` table** (the same place as provider keys, same trust level, same plaintext-in-SQLite caveat). Works without `glab`.
- **C. A real OS keychain** (Electron `safeStorage` or the macOS Keychain through a small helper), a new capability that also does not cover a server run without the desktop shell.

Recommendation: **A now, with the `Transport` seam ready for B or C**: the adapter does not change when a token transport is added. The token input in Settings is built only if B or C is picked.

## 5. Known limits

- GitLab under a sub-path, and a self-hosted host whose web address differs from its git address, are not supported.
- `glab api` cannot be given a host with a port through `--hostname`; the server uses `GITLAB_HOST` for it (see Transport).
- A project that merges only through a merge train or needs a rebase first shows `blocked` (reason `rebase`/`other`); Molly does not rebase for the person.
- Only GitHub and GitLab have adapters. Gitea/Forgejo and Bitbucket are an adapter plus `terms` plus a `Host` literal.

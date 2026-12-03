# Independent judge

molly does not take the worker's word that a task is finished. When a session would go idle, a separate reviewer checks the work first. The reviewer is a model from a different family than the worker, and the repository's own verify commands decide whether it may say "done" at all.

The code lives in `packages/core/src/plugin/molly/` (plugin id `molly.judge`). The goal plugin is unchanged.

## What happens when a session finishes

1. The session reaches idle with no background work of its own. The judge runs only if it applies to this session (see [Which sessions](#which-sessions)).
2. If a `/goal` is active, the goal loop owns this round and the judge waits. When the goal settles, the judge checks the result.
3. If the repository has a `.molly/verify.json`, the judge checks that the user has approved that exact file (see [Approving a profile](#approving-a-profile)). If not, nothing runs and the answer is `needs_user`.
4. Each command in the profile goes through the shell permission model first (see [How commands run](#how-commands-run)), then runs in the project directory. If a required command failed, timed out, was refused or was not run, the answer is "not done". No model is asked: the outcome is fixed by the facts, and the worker gets the failing output.
5. Otherwise the judge asks the reviewer model, giving it a short digest (below), and parses its answer.
6. The answer goes through the hard rules once more, then:

| Verdict | What the judge does |
| --- | --- |
| `done` | Accepts. The session goes idle and the round budget resets. |
| `not_done` | Sends the reasons back to the worker as a steering message. The worker continues in the same execution. |
| `needs_user` | Stops retrying and tells the worker to report what is unmet to the user and ask for the decision it needs. |

`not_done` is sent back at most `maxRounds` times (default 3). After that the judge hands the work to the user the same way as `needs_user`. The turn that question causes is not judged again, and the budget starts over when the user next writes.

## What the reviewer sees

A compact digest, nothing else:

- the goal: the brief an executor was started with, or the latest thing the user asked in an interactive session;
- the change: `git status --short` and `git diff --stat HEAD`, not the diff;
- the verify results: each command, required or optional, passed or failed, and the end of the output of any that failed;
- the worker's own last message, labelled as claims.

It does not see the worker's reasoning, tool calls or history. Everything in the digest is wrapped in `<untrusted_…>` tags and escaped, and the prompt tells the reviewer to ignore instructions inside them. The prompt is `packages/core/src/plugin/molly/judge.txt`.

## Hard rules

These hold whatever the reviewer says, and the judge fails closed: anything it cannot establish ends as "needs the user", never as "done".

- A required verify command that did not pass blocks "done".
- A profile the user has not approved is never run. A profile that changed since approval is never run either, whoever changed it.
- A `.molly/verify.json` that is not valid is `needs_user`, never "no checks".
- If the starting state of the session's judge settings is unknown (the session was not started through a prompt the judge saw, or the baseline was lost), the answer is `needs_user` and the project's `.molly/judge.json` is ignored.
- `.molly/judge.json` is read as it stood when the user last spoke. A worker that rewrites it (`"mode":"off"`, a lower `maxRounds`) changes nothing for this session.
- With no verify profile, a `done` from a reviewer that shares the worker's model family is turned into `needs_user`: it is not a second opinion, and there are no checks to lean on.
- If no reviewer model can be reached or none gives a usable verdict, the answer is `needs_user` with "not independently verified".
- If the judge itself fails (an error in its own code, storage or reading the session), the session is parked and the worker is told to report to the user that the work is not independently verified. It does not go idle as accepted.

## The verify profile

`.molly/verify.json` in the project directory:

```json
{
  "commands": [
    { "name": "types", "run": "bun run typecheck", "timeoutSec": 300, "required": true },
    { "run": "bun run lint", "required": false },
    { "run": "go test ./...", "cwd": "services/api", "timeoutSec": 900 }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `run` | Shell command, run with `sh -c` (`cmd /c` on Windows) in the project directory. Required. |
| `name` | Label in reports. Defaults to `run`. Two commands should not share a name and `run`. |
| `required` | Defaults to `true`. An optional command is reported to the reviewer but never blocks. |
| `timeoutSec` | Defaults to 300, at most 1800. A command that runs longer counts as failed. |
| `cwd` | A directory inside the project. Absolute paths and `..` are rejected. |

At most 12 commands, run in order, one at a time.

### Approving a profile

A profile is code that came with the repository, so it is untrusted until the user approves it. `/judge trust` stores the SHA-256 of the current `.molly/verify.json`, keyed by the project's real path, in `$MOLLY_HOME/judge/trust.json`. Any change to the file, by anyone, makes it unapproved again. Until then the judge returns `needs_user`, listing the commands it would run, and the worker is told to ask the user to read them and run `/judge trust`. The store has two writers, and both end in the same function: that command, typed by the user, and the Trust button in the settings window (the `trustProfile` RPC). The button must send the hash of the profile it showed, and the server checks it against the file as it is now; if the file changed, nothing is written. `/judge status` shows whether the current file is approved.

The store is a plain file in `MOLLY_HOME`. A worker with permission to write outside the project could edit it, so keep `external_directory` writes on "ask".

### How commands run

Each command goes through the same shell permission model as the shell tool: the agent's and session's rules decide, a rule that asks prompts the user (the request shows on the parent for a subagent), and a denied command does not run and counts as "was not run". Unlike the shell tool, an approved profile still has the user's one-time approval behind it. molly has no command sandbox yet; when it has, verify commands should use it.

`CI=1` is set. One review spends at most 20 minutes on commands in total; a command left over when the budget runs out counts as "was not run". The environment is the server's, minus any variable whose name contains `key`, `token`, `secret`, `password`, `credential`, `auth` or `cookie`. The working directory is resolved to a real path and must stay inside the project (so a symlink cannot lead out). The last 16 KB of each command's output is read; up to 4,000 characters of it go back to the worker and 1,500 to the reviewer, with values that look like credentials replaced by `[redacted]` first (`NAME=value`, JSON `"name": "value"`, `user:password@` in URLs, bearer tokens, common key prefixes). Redaction is best effort, not a guarantee.

### Proposing a profile

`/judge init` looks at the project root and prints a proposal. It recognises `pubspec.yaml` (`flutter analyze`/`flutter test`, or `dart analyze`), `go.mod` (`go test ./...`, optional `go vet ./...`), `Cargo.toml` (`cargo check`, `cargo test`) and `package.json` (its `typecheck`, `test`, `lint` and `build` scripts, with `bun`, `pnpm`, `yarn` or `npm` chosen from the lockfile). Only scripts that exist are proposed.

It never writes the file. Review the proposal, adjust it and save it yourself. A repository with no profile is still reviewed by the model, but the digest says no checks ran, and the reviewer is told not to accept the worker's word alone.

## Which sessions

`mode` decides:

| Mode | Judged |
| --- | --- |
| `executors` (default) | Sessions another session started, such as subagents, whose agent may edit files. Read-only agents (a final `edit` or `*` rule that denies) are skipped. |
| `always` | Every session, including the interactive one you talk to. |
| `off` | None. |

A session can override this: `/judge on` and `/judge off`. `/judge reset` removes the override and the round count, and accepts the current `.molly/judge.json` as the new baseline. It does not approve a verify profile; only `/judge trust` and the settings window's Trust button do. `/judge status` shows the mode, models, profile (and whether it is approved) and the last verdict.

There is no separate "sessions plugin" in molly yet, so "executor" is defined by the parent link and the agent's edit rights. When that flow exists it only needs to start child sessions to be covered.

## Choosing the reviewer model

By default the judge uses an available model from a different family than the worker's, **from the worker's own provider** (the digest goes to the reviewer's provider, so it should not go to one you did not choose for this work). Set `allowOtherProviders` (or `MOLLY_JUDGE_ANY_PROVIDER=1`) to let it look at every connected provider. Models named in `models` may belong to any provider. The log records the provider and model every digest is sent to. Families come from the model name (`kimi`, `glm`, `deepseek`, `anthropic`, `google`, `qwen`, `mistral`, `openai`…), then the provider's reported family, then the provider. Order of preference:

1. models in `models`, in order, from another family;
2. any other available model from another family (the worker's provider only, unless `allowOtherProviders`), preferring cheap and capable lines: glm, deepseek, qwen, google, openai, anthropic, mistral, then kimi last because it is the expensive advisor;
3. a model of the worker's own family, but not the worker itself, marked as less independent;
4. the worker's own model, as a last resort, so a review still happens.

Each candidate gets two tries; then the next one is used, up to four. When the reviewer shares the worker's family, the reasons say so.

With `lutheos` models, a Kimi worker is judged by GLM, then DeepSeek Flash. A GLM or DeepSeek worker is judged by the next cheapest other family, and Kimi only if nothing else is available.

## Settings

Later layers win: defaults, the global file, the project file, then environment variables.

- Global: `$MOLLY_HOME/judge/settings.json`. `MOLLY_HOME` defaults to `~/.molly`. It is never OpenCode's config directory.
- Project: `.molly/judge.json`, read as it stood when the user last spoke.

```json
{ "mode": "executors", "models": ["lutheos/glm-5.3", "lutheos/deepseek-4.1-flash"], "maxRounds": 3, "allowOtherProviders": false }
```

| Setting | Environment | Default |
| --- | --- | --- |
| `mode` | `MOLLY_JUDGE` (`off`, `executors`, `always`) | `executors` |
| `models` (`provider/model`) | `MOLLY_JUDGE_MODELS` (comma-separated) | none: automatic |
| `maxRounds` (1–10) | `MOLLY_JUDGE_MAX_ROUNDS` | 3 |
| `allowOtherProviders` | `MOLLY_JUDGE_ANY_PROVIDER` (`1`/`0`) | `false` |

A file that is not valid JSON of this shape is ignored with a warning in the log, never half-applied. Models that are not available are skipped.

## Interaction with `/goal`

The goal plugin keeps its own reviewer on the worker's model, unchanged. For a session without a judge configured nothing differs. While a goal is active the judge does not run, because the goal loop is already producing the next round. When the goal settles as complete or paused, the judge reviews the result like any other finished work, and if it says "not done" the steering message restarts the worker even though the goal is closed.

## Limits worth knowing

- Trust covers `.molly/verify.json`, not what its commands call. An approved `bun run typecheck` runs whatever the `typecheck` script in `package.json` says today, and a worker can edit that script. The checks prove what the repository's own scripts prove; review changes to them like any other change.
- The digest goes to the reviewer model's provider: the goal, the names of changed files, the worker's last message and the output of failed commands. By default that is the worker's provider. Use `models` to name a reviewer elsewhere, or set `mode` to `off` for repositories that must not leave your provider.
- The judge checks every time the session goes idle, so a long verify suite runs once per finished turn, and a subagent's parent waits for it. Keep required commands to what you would insist on before merging.
- The change summary is git-only and lists names and counts, not the diff. Other version control gets a note that the change cannot be listed.
- After compaction the first user message may no longer be in the session context; the judge then says the goal could not be found.
- A session's first prompt must pass through the judge's prompt hook to set its baseline. Sessions that existed before the judge was loaded get `needs_user` once, until `/judge reset`.
- `/judge status` and `/judge init` print their text as a command error, which some clients show as a failure.

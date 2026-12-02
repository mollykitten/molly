# Independent judge

molly does not take the worker's word that a task is finished. When a session would go idle, a separate reviewer checks the work first. The reviewer is a model from a different family than the worker, and the repository's own verify commands decide whether it may say "done" at all.

The code lives in `packages/core/src/plugin/molly/` (plugin id `molly.judge`). The goal plugin is unchanged.

## What happens when a session finishes

1. The session reaches idle with no background work of its own. The judge runs only if it applies to this session (see [Which sessions](#which-sessions)).
2. If a `/goal` is active, the goal loop owns this round and the judge waits. When the goal settles, the judge checks the result.
3. The judge runs every command in `.molly/verify.json` in the project directory.
4. If a required command failed, timed out, could not start or was not run, the answer is "not done". No model is asked: the outcome is fixed by the facts, and the worker gets the failing output.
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

These hold whatever the reviewer says:

- A required verify command that did not pass blocks "done".
- If `.molly/verify.json` changed since the session's execution started, the answer is `needs_user`, and none of its commands is run: they are code nobody approved. A worker with edit rights could otherwise empty the profile or plant a command. The baseline is taken when an execution starts, so a profile the user edits between turns is fine. Once a change was caught the baseline is frozen, so later wakes (a subagent report, a background notice) cannot launder it. `/judge reset` accepts the files as they are.
- `.molly/judge.json` is read as it stood when the execution started. A worker that rewrites it (`"mode":"off"`, a lower `maxRounds`) changes nothing for this session.
- A `.molly/verify.json` that is not valid is `needs_user`, never "no checks".
- If no reviewer model can be reached or none gives a usable verdict, the answer is `needs_user` with "not independently verified". The judge never accepts work it could not review.
- If the judge itself fails, the session goes idle unreviewed and the failure is logged. A broken judge must not break sessions.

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

At most 12 commands. Commands run in order, one at a time, with `CI=1` set. One review spends at most 20 minutes on them in total; a command left over when the budget runs out counts as "was not run". The environment holds the server's variables except names containing `key`, `token`, `secret`, `password`, `credential`, `auth` or `cookie`. The end of each command's output (the last 16 KB) is kept, and values that look like credentials are replaced with `[redacted]` before the output goes to a model or back to the worker. That is best effort, not a guarantee.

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

A session can override this: `/judge on` and `/judge off`. `/judge reset` removes the override and the round count, and accepts the current `.molly/*.json` files as the new baseline. `/judge status` shows the mode, models, profile and the last verdict.

There is no separate "sessions plugin" in molly yet, so "executor" is defined by the parent link and the agent's edit rights. When that flow exists it only needs to start child sessions to be covered.

## Choosing the reviewer model

By default the judge uses an available model from a different family than the worker's. Families come from the model name (`kimi`, `glm`, `deepseek`, `anthropic`, `google`, `qwen`, `mistral`, `openai`…), then the provider's reported family, then the provider. Order of preference:

1. models in `models`, in order, from another family;
2. any other available model from another family, preferring cheap and capable lines: glm, deepseek, qwen, google, openai, anthropic, mistral, then kimi last because it is the expensive advisor;
3. a model of the worker's own family, but not the worker itself, marked as less independent;
4. the worker's own model, as a last resort, so a review still happens.

Each candidate gets two tries; then the next one is used, up to four. When the reviewer shares the worker's family, the reasons say so.

With `lutheos` models, a Kimi worker is judged by GLM, then DeepSeek Flash. A GLM or DeepSeek worker is judged by the next cheapest other family, and Kimi only if nothing else is available.

## Settings

Later layers win: defaults, the global file, the project file, then environment variables.

- Global: `$XDG_CONFIG_HOME/molly/judge.json` (or `~/.config/molly/judge.json`). This is not OpenCode's config directory.
- Project: `.molly/judge.json`.

```json
{ "mode": "executors", "models": ["lutheos/glm-5.3", "lutheos/deepseek-4.1-flash"], "maxRounds": 3 }
```

| Setting | Environment | Default |
| --- | --- | --- |
| `mode` | `MOLLY_JUDGE` (`off`, `executors`, `always`) | `executors` |
| `models` (`provider/model`) | `MOLLY_JUDGE_MODELS` (comma-separated) | none: automatic |
| `maxRounds` (1–10) | `MOLLY_JUDGE_MAX_ROUNDS` | 3 |

A file that is not valid JSON of this shape is ignored with a warning in the log, never half-applied. Models that are not available are skipped.

## Interaction with `/goal`

The goal plugin keeps its own reviewer on the worker's model, unchanged. For a session without a judge configured nothing differs. While a goal is active the judge does not run, because the goal loop is already producing the next round. When the goal settles as complete or paused, the judge reviews the result like any other finished work, and if it says "not done" the steering message restarts the worker even though the goal is closed.

## Limits worth knowing

- Verify commands run on the host with the user's permissions and without going through the permission prompts. A profile is code: review it as such, especially in a repository you cloned. A profile that changed during a session is never run.
- The digest goes to the reviewer model's provider: the goal, the names of changed files, the worker's last message and the output of failed commands. With automatic choice that can be any provider you have connected, not only the one the worker uses. Put the models you accept in `models` (and set `mode` to `off` for repositories that must not leave your provider) if that matters.
- Review runs on the timer of the session going idle, so a subagent's parent waits for the verify suite to finish.
- The judge checks every time the session goes idle, so a long verify suite runs once per finished turn. Keep required commands to what you would insist on before merging.
- The change summary is git-only. Other version control gets a note that the change cannot be listed.
- The tamper check hashes `.molly/verify.json` only. It does not stop a worker from weakening the project's own test scripts that a command calls.

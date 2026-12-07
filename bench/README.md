# molly bench

A private benchmark for molly. It answers one question: *did this change to the prompts, the skills or a model profile make the agent better or worse on my real work?*

It works like the Aider leaderboard: a fixed set of tasks, each with a mechanical check, run against a chosen configuration. The tasks are mined from the history of real repositories (real bug fixes, features, refactors), so the score reflects the code the agent is actually used on.

Everything here stays private. The task set describes work in private repositories; it holds no source code (see [Keeping tasks private](#keeping-tasks-private)).

## How a task runs

1. **Snapshot.** The task's base commit is exported with `git archive` into a temporary directory, and a fresh one-commit git repository is created in it. The original repository is only read: no worktree, ref or config is added to it, and the snapshot has no history, so `git log` inside it shows only the snapshot commit (see [Isolation](#isolation) for the original repository). Submodules are exported at the commit pinned by the base commit. The task's `setup` commands run (for example `flutter pub get --offline`).
2. **Agent.** `opencode run --standalone --auto --format json -m <model> "<prompt>"` runs in the snapshot, with a private config and data directory (see [Isolation](#isolation)). A per-task timeout kills the whole process group.
3. **Check.** Hidden files (usually the tests of the real fix) are copied in from the fix commit and the check command runs. Exit code 0 means pass. A *question* task checks the agent's final message against regular expressions instead, and fails if the agent changed any file.
4. **Record.** Pass or fail, time, tokens, cost (when the provider reports one), tool calls, the transcript path. The temporary directory is removed.

Tool calls made through the code-mode `execute` tool count once per inner call, so a model that batches its work does not look cheaper than one that calls tools one by one.

## Run

The runner needs a built `opencode` binary. It looks at `$MOLLY_BIN`, then `packages/cli/dist/cli-darwin-arm64/bin/opencode` in this checkout, then in the main checkout of the same repository. To build it, see the root `CLAUDE.md`:

```bash
cd packages/cli && bun run build --single --skip-install
```

```bash
# list and sanity-check the task set
bun bench/run.ts list
bun bench/run.ts validate                      # every task: fails on base, passes on the real fix

# stock prompt: nothing of molly's is loaded
bun bench/run.ts run --model lutheos/deepseek-v4.1-flash --label stock

# molly prompt: the molly-prompt plugin plus a prompt set (a directory with base.md, tools.md, compaction.md)
bun bench/run.ts run --model lutheos/deepseek-v4.1-flash --label molly \
  --prompt-set <dir>

# no model at all: snapshot + setup + check only. The score is the floor of an agent
# that does nothing (only tasks that already pass at the base commit can score), and it
# exercises the whole pipeline without spending a token
bun bench/run.ts run --dry-run --label floor

# subsets and knobs
bun bench/run.ts run --model lutheos/deepseek-v4.1-flash --tasks 'acme-core-*' --parallel 3 --timeout 600
bun bench/run.ts run --model lutheos/deepseek-v4.1-flash --tasks acme-core-multi-sni-tags,acme-app-q-webhook-delivery --limit 5
```

| Flag | Meaning |
| --- | --- |
| `--model` | `provider/model`, required |
| `--agent` | opencode agent to run (default agent when omitted) |
| `--prompt-set <dir>` | Directory with `base.md` and optionally `tools.md`, `compaction.md`. Turns the molly prompt on. Without it the stock prompt is used. |
| `--skills <dir>` | Directory of skills copied into the isolated config. Without it skills are off. |
| `--builtin-prompt` | Keep molly's built-in prompt on without `--prompt-set` (which loads the user's external plugin instead). Needed for anything that rides on `base.md`, such as a model profile's prompt section. |
| `--profiles on\|off` | Switch molly's per-model profiles for the run (`MOLLY_PROFILES=0` for off). Absent: the build's default, which is on. See `docs/molly/model-profiles.md`. |
| `--tasks` | `all`, comma separated ids, or `prefix*` |
| `--limit N` | First N of the selected tasks |
| `--parallel N` | Tasks in flight at once (default 2) |
| `--timeout S` | Agent timeout per task in seconds (default 900; a task's own `timeoutSec` wins) |
| `--max-cost USD` | Spend limit for the whole run. The provider-reported cost of all tasks, counted live from the agents' events, is checked after every step; when it reaches the limit running agents are stopped and unstarted tasks are not run. Both are recorded as `budget`, not as model failures. |
| `--max-tokens N` | The same with tokens (input + output + reasoning + cache writes; cache reads are not counted). Use it with providers that report no cost, such as lutheos. |
| `--label` | Name of the run for `compare` (default `stock` or `molly`) |
| `--bin`, `--plugin`, `--provider-config` | Override the binary, the molly-prompt plugin directory and the opencode config the provider block is read from |

Results go to `$MOLLY_HOME/bench/runs/<timestamp>/` (`MOLLY_HOME` defaults to `~/.molly`; `MOLLY_BENCH_HOME` overrides the bench directory itself). Directories are mode 0700 and files 0600, because transcripts are unredacted copies of private code:

```
summary.json              config, per-task results, totals; rewritten after every task, `complete: false` until the run ends
config.json               the run configuration
transcripts/<id>.jsonl    the agent's event stream (--format json)
transcripts/<id>.stderr.txt
transcripts/<id>.result.json
checks/<id>.log           what the check printed
```

If a run dies before it finishes, `compare` still reads it: the summary written after the last finished task is used, or, failing that, it is rebuilt from the per-task result files, and the table says the run is incomplete.

A run is cheap to repeat but not free: it spends model tokens, and the Flutter and Go checks use CPU. Use `--tasks`/`--limit` for a quick look and the full set before you believe a difference.

## Profiles A/B

`bun bench/run.ts ab --config bench/configs/profiles-ab.json` runs the same models and the same eight tasks with profiles off and then on, and prints one compare table per model. `--plan` prints the runs and the spend limit and runs nothing; `--model` runs one model. The config names the key file (`envFromFile`) instead of holding a key, and `maxCostTotal` is split evenly between the runs. Each task result records the `profile` its requests resolved to, and `compare` warns when an arm did not do what its label says. Details and what makes the comparison fair: `docs/molly/model-profiles.md`.

## Compare

```bash
bun bench/run.ts compare stock molly          # by label
bun bench/run.ts compare latest 20261202-101500
bun bench/run.ts compare ./run-a ./run-b --md # markdown table, paste it into a PR
```

A run is named by a path, a timestamp directory, `latest`, or the label it was started with. The table has one row per task (pass or fail, time, tool calls, tokens, verdict) and a `TOTAL` row over the tasks present in both runs.

Read it with care: one run per condition is one sample, and an agent that passes a task by luck once may fail it next time. Differences of one or two tasks are noise; repeat the runs before acting on them.

## Isolation

Each task gets its own throwaway tree:

- `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME` and `OPENCODE_CONFIG_DIR` point into a temporary directory. Sessions, logs and caches never mix with the installed OpenCode, and nothing under `~/.config/opencode` is written.
- `OPENCODE_TEST_HOME` points at an empty private directory. opencode reads `~/.claude/CLAUDE.md`, `~/.claude/skills` and `~/.agents/skills` through that setting, so the user's global rules and skills do not leak into a run. Skills are on only when `--skills <dir>` is given.
- Only the `provider` block of the user's `~/.config/opencode/opencode.json` is copied into the isolated config. **The API key is never written to disk by the bench**: the copy holds `{env:MOLLY_BENCH_SECRET_...}` placeholders and the values go only into the agent's process environment. If the agent prints a key, it is redacted from the stored transcript (values shorter than 8 characters are not redacted, which is fine for API keys). The user's instructions, plugins, agents and permission rules are left out, so every run starts from the same blank state.
- Temporary directories (snapshots of private repositories, isolated configs) are removed when a task ends, and on Ctrl+C, SIGTERM, SIGHUP and fatal errors; the agents' process groups are killed at the same time.
- The agent and the checks get a **whitelisted environment** (`PATH`, `HOME`, the Go, Dart and Flutter variables, and so on), not the shell's whole environment, so exported tokens never reach the model or its transcript. Let extra names through with `MOLLY_BENCH_PASS_ENV=NAME1,NAME2`.
- With `--prompt-set`, the molly-prompt plugin is copied into the isolated config with its hardcoded `~/.config/opencode` lookup pointed at the isolated directory, and the prompt set is copied next to it. `promptLoaded` in the results confirms the plugin really loaded. Without it, `MOLLY_PROMPT=0` is set and no plugin is installed.
- `MOLLY_HOME` points into the run's own directory, so molly's own settings (model profiles, judge, memory) never come from the real `~/.molly`. `MOLLY_PROFILE_LOG` points there too: it is how a result records which model profile applied.
- `HOME` itself is **not** moved: Go, Dart and Flutter caches are shared, which is what lets the checks run offline.

What this does **not** do. `--auto` approves every permission request that is not explicitly denied. The isolated config denies `external_directory` and any read, edit or shell command that mentions the original repository, so the agent should not wander out of the snapshot or look the real fix up with `git log` in the original repository. That is a guard rail enforced by opencode's permission system, not a sandbox: a shell command can still do things the rules do not recognise. Run the bench on a machine and an account where that is acceptable, and treat a suspiciously fast pass with a `git` call into the original repository in its transcript as a leaked task.

The transcripts hold the agent's tool output. They are not redacted. They live outside the repository and should stay there.

## Add a task

Pick a real commit that fixed something and shipped a test (or that has another checkable result), then:

```bash
bun bench/run.ts scaffold \
  --id acme-core-some-fix --category bugfix --lang go \
  --repo '~/dev/acme-core' --fix <fix-commit> \
  --cwd core --overlay core/config/x_test.go \
  --run "go test ./config/ -run 'TestSomething' -count=1" \
  --title "Short English title"
```

This writes `bench/tasks/<id>/task.json` (base is `fix^` unless `--base` is given; the sha256 of every overlay file is recorded) and a `prompt.md` stub. Then:

1. **Write `prompt.md`** as a person would ask for it: the symptom or the wanted behaviour, where to look, "run the tests before you finish". English, no commit hashes, no code from the repository, no hint of the solution. *Do* name every identifier the hidden test relies on and that does not exist at the base commit (a new field, a function name, an error text the test compares); otherwise the task cannot be solved fairly. Open the test and check that each expectation follows from the prompt.
2. **Validate**: `bun bench/run.ts validate --tasks <id>`. With the hidden files in place the check must fail on the base commit and pass on the fix commit. A check that fails for the wrong reason (a compile error from a dependency that drifted, a missing tool) is not a valid check.
3. Keep the check **narrow and fast** (`-run` patterns, single test files) and **offline**: no devices, simulators, secrets, or network to production. Tasks that need those are excluded; see `tasks/EXCLUDED.md`.

Task kinds:

| Category | Typical check |
| --- | --- |
| `bugfix`, `feature`, `refactor`, `multifile` | tests from the fix commit as `overlay`; for refactors the prompt names the new API the tests use |
| `test` | no `fix`; the check measures coverage of the target function or file and must fail on the base commit |
| `question` | `{"type": "answer", "all": ["regex", ...]}` on the final message; read-only, any changed file fails the task |

`task.json` fields are documented in `src/types.ts`. A task directory contains exactly `task.json` and `prompt.md`; a test enforces it.

## Keeping tasks private

- `bench/tasks/` stores metadata, prompts, check commands and the sha256 of each hidden file. It never stores source code from the repositories: tests are fetched with `git show <fix>:<path>` from the original repository at check time, and refused if the content no longer matches the recorded hash (for example after a history rewrite).
- Some `task.json` files carry `notes` that include the expected answer or how the check works (question and test-writing tasks). The tested agent never sees them, since only `prompt.md` is passed, but any agent working in this checkout can read them. Do not point a molly session or a self-learning pass at `bench/tasks/` if the numbers are to mean anything.
- Prompts may mention names that appear in the repository (identifiers, option keys). Review a prompt before it goes anywhere outside this private repository.
- Results hold transcripts of an agent working on the private code. They live in `~/.molly/bench/`, outside the repository. Do not attach them to issues or PRs; paste the compare table, which has only task ids and numbers.
- The runner never writes to the original repositories and registers no worktree in them.

## Tests

```bash
cd bench
bun test          # task loading, checks, snapshots, event parsing, runner, budget, compare
bun run typecheck
```

`bench` is a workspace package, so the repository's `bun run typecheck`, `bun turbo test` and `oxlint` cover it. The runner tests use a fake `opencode` binary, so they need neither a model nor network.

# Terminal-Bench 2.0 with Harbor: stock OpenCode against molly

One question: with the same model, does molly's harness solve more Terminal-Bench 2.0 tasks than the upstream harness it
was forked from? Not measured here: approvals, the macOS sandbox, delegation quality as a user sees it, learning across
sessions (see "What is not measured"). The result and its reading are in `docs/molly/bench-results.md`.

## Pieces

| File | What it is |
| --- | --- |
| `bundled.py` | Shared base: Harbor's own `opencode-v2` installed agent, but the OpenCode binary is uploaded from the host. Same command line, same JSONL conversion as upstream's Harbor agent. Replaces Harbor's cost and tokens with whole-session totals (`tally.py`). |
| `stock.py` | Arm 1, `opencode-stock`. Nothing added. |
| `molly.py` | Arm 2, `opencode-molly`. Molly's defaults, with the container changes listed in its docstring and below. |
| `tally.py` | Cost and tokens of one trial from the session database (child sessions included) and molly's routing ledger (judge spend). |
| `run.py` | Driver: paired batches, at most two containers, memory check, OpenRouter spend check before and after each batch, hard stop, secret scan. |
| `select_tasks.py`, `tasks-selected.json` | The task draw and the rules it used (seed in the file). |
| `analyze.py` | Pass rates, the paired table, the exact sign test, cost and tokens. |

## Both arms, identical

* Model `openrouter/deepseek/deepseek-v4-flash` (OpenRouter, $0.09 in, $0.18 out per million tokens). Same Harbor version (0.27.0), same dataset (`terminal-bench@2.0`), same per-task agent timeout (the task's own).
* Command: `opencode run --standalone --model=... --format=json --thinking --auto -- <instruction>`. `--auto` answers `once` to every permission request that is not denied by a rule, in both arms. A rule or classifier `deny` is not changed by `--auto`.
* Binaries built from source with the same script, bun 1.4.4, `OPENCODE_TARGET=linux-x64-baseline --skip-web-ui`. The task images are linux/amd64 and run under Rosetta on the Apple Silicon host, so the baseline (no AVX2) build is used. `stock`: upstream/dev at `a29a810267`, the commit molly-base last merged (there is no release at that commit; v2.4.3 is 207 commits older, v2.4.4 21 newer). `molly`: `origin/molly-base` at `3ba84a4559`. Both builds have a branch channel, so upstream's experimental flags are at release defaults (off); molly turns its five on by itself.
* `OPENCODE_DISABLE_AUTOUPDATE=1`. The key reaches the agent only as `OPENROUTER_API_KEY` in the process environment; Harbor writes `${OPENROUTER_API_KEY}` into its config and scrubs its jobs directory.

## What molly runs as in a container

Everything shipped is on (base prompt and tool prompt, `molly` as the default agent, the team roles and delegation, the
judge, routing with its empty default rules, the permission classifier, the five experimental flags including Code Mode)
except:

* **Sandbox: off** (`$MOLLY_HOME/sandbox/config.json`: `{"mode":"off"}`). It is macOS-only; on linux the default makes every shell command fail with exit 126. The task container is the sandbox. The classifier stays on and still denies things (for example any write of a `.pem` that holds a private key), which costs molly tasks whose goal is exactly that.
* **Advisor pinned to the task model.** Shipped, it resolves to `openrouter/moonshotai/kimi-k3.1-pro` (about 90x the price per output token) once OpenRouter is connected.
* **Judge pinned to `openrouter/z-ai/glm-4.7-flash`.** The judge always uses another model family; this is the cheapest one molly's own rule can pick on OpenRouter, pinned so the price is known. Judge spend is read from the routing ledger. It only reviews `implementer` children.
* **molly-learn off.** It writes candidates for the next session; every trial starts in a fresh container.
* Per-model profiles: **not in molly-base** (PR #18 is open), so they are not part of this measurement.

## Task draw

`tasks-selected.json`: seed `20261203`, 30 tasks. Frame (55 of 89 tasks): agent timeout <= 1200 s, <= 4 GB and <= 2 CPUs, not a VM-in-a-container task; then three more tasks whose reference solution fails on this machine were removed (`build-cython-ext`, `caffe-cifar-10`, `make-doom-for-mips`) and the draw was repeated; the six tasks that entered because of that were checked with the reference solution as well. Stratified by difficulty (proportional to the frame), round robin over categories inside a level. The frame leans towards medium tasks and tasks that finish quickly; it is not the whole benchmark.

## Rules fixed before the paid run

* Order: repeat 1 of all tasks, then repeat 2. Each (task, repeat) runs both arms at the same time. Harbor retries are off (`-r 0`), so nothing is re-spent.
* A trial passes when the verifier reward is 1.0. A trial that never reached the agent (container or setup failure) is dropped from the paired analysis for that repeat and listed; every agent-side outcome (error event, timeout, giving up, a classifier block) counts for its arm.
* Pairs are (task, repeat). The paired table and the exact two-sided sign test (McNemar's exact test) use the discordant pairs over all completed pairs; the pass rate per arm is the mean over repeats with the min and max.
* Spend: the OpenRouter usage counter of the key, from a baseline recorded before the first paid run, is the truth. Stop starting batches when `spent + $2 >= $19`; stop at `$19`. Per-trial costs are summed from the session databases and compared with the counter after every batch.
* Memory: a batch waits while less than about 3 GB is available.
* Sensitivity: results are also shown with the trials the molly classifier blocked taken out, since that block is by design and not a capability gap.

## Reproduce

```bash
uv tool install harbor                       # 0.27.0 was used
# bun 1.4.4 first on PATH; from a checkout of each commit:
cd packages/cli && OPENCODE_TARGET=linux-x64-baseline bun run build --skip-web-ui --outdir=/path/to/out
export BENCH_STOCK_BIN=/path/stock/cli-linux-x64-baseline/bin/opencode
export BENCH_MOLLY_BIN=/path/molly/cli-linux-x64-baseline/bin/opencode
python3 bench/harbor/run.py --out bench/results/tbench-<date>/ --tasks $(jq -r '.selected[].name' bench/harbor/tasks-selected.json | paste -sd, -) --repeats 2
python3 bench/harbor/analyze.py bench/results/tbench-<date>/
```

The key is read from `~/.config/opencode/secrets/openrouter.token` (override with `BENCH_KEY_FILE`).

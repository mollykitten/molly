# Terminal-Bench 2.0: stock OpenCode against molly

**Result: no measurement yet. The full run was not approved and has not been run.** Only a 3-task smoke run exists
(3 task pairs, one repeat). With three pairs nothing can be detected, and nothing below should be read as a difference between the
harnesses. What this change delivers is the machinery, a drawn and checked task set, and the first observations from the smoke
run. The question "does molly's harness beat upstream's on the same model" is still open.

Setup, rules and how to run it: [`bench/harbor/README.md`](../../bench/harbor/README.md). Raw smoke results:
[`bench/results/tbench-2026-12-03/`](../../bench/results/tbench-2026-12-03/).

## What was compared

Same model for both arms, `openrouter/deepseek/deepseek-v4-flash`; same Harbor (0.27.0); same command
(`opencode run --standalone --format=json --thinking --auto`); the binaries are built by the same script from upstream/dev at
`a29a810267` (stock) and from molly-base `3ba84a4559` (molly). Molly ran with its shipped defaults except: sandbox off (it is
macOS-only and blocks every shell command on linux), the advisor pinned to the task model (shipped, it goes to a much more
expensive model), the judge pinned to `z-ai/glm-4.7-flash` (the cheapest model molly's own rule can pick), learning off.
**Per-model profiles are not in molly-base** (PR #18 is open), so they were not measured at all.

## Smoke run (3 tasks, 1 repeat)

| Task | stock | molly |
| --- | --- | --- |
| fix-git (easy) | pass, $0.0051, 34 s | pass, $0.0066, 50 s |
| regex-log (medium) | pass, $0.0155, 219 s | pass, $0.0078, 96 s |
| openssl-selfsigned-cert (medium) | pass, $0.0071, 40 s | **fail**, $0.0461, 246 s |

Per arm, over these three tasks only (agent seconds are Harbor's agent execution time under amd64 emulation):

| | pass rate | cost per task | input / cache read / output+reasoning tokens (total) | agent time per task |
| --- | --- | --- | --- | --- |
| stock | 3 / 3 | $0.0092 | 43k / 225k / 32k | 98 s |
| molly | 2 / 3 | $0.0201 | 95k / 1.70M / 21k | 131 s |

Paired table: both pass 2, only molly 0, only stock 1, both fail 0. Exact sign test (McNemar) on the one discordant pair: p = 1.0.
The spread over repeats is not defined: there is one repeat.

**Smallest difference this sample can detect: none.** An exact two-sided sign test needs at least six discordant pairs, all
the same way, to reach p < 0.05. Three pairs cannot produce that. Had the planned design run (30 tasks, 2 repeats), 30 paired tasks
with about ten of them discordant would have detected a split of 9 to 1 (an 8-pair margin, about 27 points of pass rate); smaller
differences would have read as "no detectable difference". The two repeats of the same task are not independent, so they would
not have added pairs in the test's eyes in full.

**Spend:** $0.086 in total, by the OpenRouter usage counter of the key (19.443950 before the first paid run, 19.529724 after the
last; see `spend.jsonl`). The per-trial sums read from the session databases ($0.088) are $0.0024 (3%) above it; the counter was read 5 seconds after each batch and may lag the last requests. The
rest of the $20 is unspent.

## Failure taxonomy (smoke run)

One failure of six.

| Kind | Trial | Transcript |
| --- | --- | --- |
| classifier block (molly only, by design) | molly, openssl-selfsigned-cert | `bench/results/tbench-2026-12-03/jobs/molly/openssl-selfsigned-cert-r1/*/agent/opencode-v2.txt`, verifier output beside it |

Molly's permission classifier refuses any command or write on a path that holds credentials. The task asks for
`/app/ssl/server.pem`, a combined key and certificate. Every attempt to create it, including through Code Mode, `write` and
renames, was denied (18 denials in `agent/molly-home/sandbox/decisions.jsonl`), the agent spent about 40 steps on workarounds,
and the verifier failed `test_combined_pem_file`. It happens even with the sandbox off: the classifier is not part of the
sandbox. Taken at face value it is a cost of molly's safety design, not a capability gap, and the pre-registered analysis shows
results both with these trials and without them. Tasks in the security category are where molly will lose points to this.

No setup errors, timeouts or gave-up trials occurred in the smoke run.

## Other observations

* Molly never delegated in these three runs (no child sessions) and the judge never ran, so team delegation and judge were
  **not exercised**. They need harder tasks than these.
* Molly does its work through Code Mode (`execute`), stock through the individual tools; this follows from molly's five default flags.
* Molly read about 7x more cached input per task here (1.70M against 0.23M tokens in total), mostly the long openssl run. Cached input is cheap
  on this model ($0.018 per million), so it shows up as about twice the cost, not seven times.
* The stock and molly binaries run under Rosetta on an Apple Silicon host (the task images are amd64 only); absolute times are
  slower than on native x86 but equally so for both arms.

## What is not measured

* Approvals: both arms run with `--auto`, which answers every permission request that no rule denies. How molly asks and how a
  person answers is not tested.
* The macOS sandbox: it cannot run in a linux container. The molly arm runs with it off.
* Delegation quality and the judge, as above (and the judge only reviews `implementer` children).
* Learning across sessions and per-model profiles (not in molly-base).
* Anything outside this frame: 52 of the 89 tasks fit (timeout up to 20 minutes, up to 4 GB and 2 CPUs, no VM tasks), and one
  model, one amd64-emulated host.

## What is ready for the full run

`bench/harbor/tasks-selected.json` holds the 30 drawn tasks (seed 20261203, stratified by difficulty and category), all checked
with Harbor's reference solution on this machine (three tasks failed that check and were replaced, `build-cython-ext`,
`caffe-cifar-10`, `make-doom-for-mips`). The estimate for 30 tasks, two arms and two repeats is $3 to $8 expected, $17 as a
conservative cap, 8 to 12 hours of wall time with two containers. Repeat 1 alone (60 trials, 4 to 6 hours) already gives paired data.
The driver stops starting batches when the spend counter makes $19 reachable and stops at $19. A decision to run it is the
open item.

# molly self-improvement: how Hermes does it and how to port it

Status: steps 1 to 5 are implemented and step 6 partly (see section 4). Since 2026-12-16 the approval of section 3.4 is the user's choice, and the default is to apply what passed the checks without asking (`apply` in the plugin's README); the research and design below were written on 2026-12-02 against `molly-base` (`be34d99d02`), before any code, and are kept as they were. The plugin as it is now is described in `packages/plugin-molly-learn/README.md`.

## 0. How to read this document

Every claim carries one of three marks:

- **[verified in source]**: I read the file named next to it. Hermes files were read from `NousResearch/hermes-agent` `main` over `gh api` (no clone). The last `main` SHA I saw was `866750ca8ddd` (committed 2026-12-02 16:31 UTC). The files were fetched a few minutes before that check, so line numbers can drift; paths are stable. molly files were read in this repository at `be34d99d02`.
- **[verified by sibling session]**: taken from the OpenCode research note `opencode-prompts-and-agents.md`, written against upstream commit `a29a810267`. Not re-read here.
- **[assumption]**: inference, or something I did not run or open. These go to the open questions where they block a decision.

What was **not** done: nothing was run (neither Hermes nor molly). I did not see the molly mockups (Memory screen "What Molly learned", the v14→v15 prompt approval, the "Learned this session" card with Remember/Forget). They are described only in the task brief. I did not read Hermes' `memory_manager.py`, `skills_guard.py`, `skill_ledger.py` or `learning_graph.py` beyond their headers and the docs that describe them. The README's own claims ("the only agent with a built-in learning loop") are marketing; I did not find an evaluation of the loop's efficacy in the files I read (the `evals/` folders I saw test tool-schema variants, not learning quality).

## 1. How Hermes works

Hermes is a Python agent. Its learning loop is a set of small mechanisms around one idea: **a forked copy of the agent re-reads the finished turn and decides what to save**, and the main conversation never waits for it.

### 1.1 Learning loop: when and how it decides

**Triggers [verified in source]**

- Two counters decide when a review is due. Memory review counts user turns since the last memory review (`memory.nudge_interval`, default 10: `hermes_cli/config_defaults.py:1270`). Skill review counts tool-calling iterations since the last skill review (`skills.creation_nudge_interval`, default 10: set in `agent/agent_init.py`, evaluated in `agent/review_signals.py:33-40`). The skill counter resets after a review (`agent/turn_finalizer.py:899-901`).
- `docs/user-guide/features/curator.md` says "~every 10 agent turns". That is loose; the code counts tool iterations for skills and user turns for memory.
- The decision is made once per turn, after the final response is built, before `post_llm_call` hooks (`agent/turn_finalizer.py:786-797`). The spawn happens in `_spawn_background_review` (`run_agent.py:793-866`) and is skipped for interrupted or vetoed turns (`turn_finalizer.py:624-647`).
- An explicit `/learn <source or "what we just did">` command skips the counters and runs the same authoring rules in the foreground (`agent/learn_prompt.py`).
- The foreground agent is also told in its system prompt to record non-trivial workflows with `skill_manage` and to keep memory for facts that hold in every session (`agent/prompt_builder.py:196-261`). The skills line is deliberately one sentence; its comment records a bisected provider-side filter rejection of a longer phrasing.

**The review fork [verified in source: `agent/background_review.py`]**

- A daemon thread builds a copy of the agent with the parent's provider, model, credentials, cached system prompt and tool schema, replays the conversation snapshot, appends one review prompt, and runs up to 16 tool iterations (`_REVIEW_MAX_ITERATIONS`, line 249). Parity with the parent is intentional: the fork hits the parent's prompt cache (lines 1-6, 1067).
- The fork's tools are restricted at dispatch time, not in the schema (so the cached prefix stays identical): skill tools, plus the memory tool only when the memory trigger fired, plus read-only `read_file` and `search_files` (`_review_tool_whitelist`, lines 1212-1252). The reason for read tools is recorded in a comment: denying them made the fork thrash and starved the loop (a denial storm of ~140 refusals on one deployment).
- Nudge counters are zeroed inside the fork so a review never spawns a review (`background_review.py:1105`; the curator does the same at `agent/curator.py:1145`). A live user turn cancels a running review within 2 seconds and never waits for it (`cancel_background_review_for_live_turn`, line 195).
- Review can be routed to a cheaper model (`auxiliary.background_review`); then it gets a compact digest of the last 24 messages instead of the full replay (lines 246, 408). Input-token cap: 75% of the model's context window, at most 600k (lines 256-258).

**Idle-time curator [verified in source: docs `curator.md`, `config_defaults.py:1446-1461`]**

A separate weekly pass (`interval_hours` 168, only after 2 idle hours) maintains agent-made skills. Phase 1 is deterministic: unused 14 days → `stale`, 30 days → archived (recoverable). Phase 2, LLM consolidation into class-level "umbrella" skills, is off by default (`consolidate: false`). The first run is deferred by a full interval so the user can opt out.

### 1.2 Skill format [verified in source: docs `skills.md`, `agent/learn_prompt.py`]

- A skill is a directory with `SKILL.md`, optional `references/`, `templates/`, `scripts/`. The standard is the open agentskills.io format (README).
- Frontmatter: `name` (lowercase-hyphen, ≤64), one-sentence `description`, `version`, optional `platforms`, `metadata.hermes.{tags,category,...}`. The prompt-injected description is truncated to a small limit (fallback 60 characters, `learn_prompt.py:16-18`), so anything beyond it never routes.
- Body order: title and short intro, When to Use, Prerequisites, How to Run, Quick Reference, Procedure, Pitfalls, Verification. Target length ~100 lines (simple) to ~200 (complex); big sources become a lean `SKILL.md` index plus per-topic `references/` files.
- Progressive disclosure: level 0 is a list of names and descriptions (~3k tokens), level 1 loads a whole skill, level 2 loads one reference file (docs `skills.md:173-183`).
- The agent writes skills through one tool, `skill_manage` (`create`, `patch`, `edit`, `delete`, `write_file`, `remove_file`; `tools/skill_manager_tool.py`). An advisory linter warns on incident-log-shaped bodies, more than 60 reference files, and bodies over ~24k characters; it never blocks.

### 1.3 How skills are improved during use [verified in source: `background_review.py:477-603`]

The skill review prompt sets a strict **order of preference**: (1) patch a skill that was loaded in this session, (2) patch an existing class-level umbrella, (3) add a support file under an umbrella, (4) only then create a new class-level skill. Names must be class-level, never a PR number, error string or "fix-X-today".

What the prompts push (paraphrased):

- **Signals that justify an update:** the user corrected style, format, verbosity or workflow; a non-trivial technique emerged; a loaded skill turned out wrong or outdated. Frustration and "remember this" are first-class skill signals, not only memory signals.
- **Lessons, not logs:** a pitfall is one generalizable rule plus one clause of why, attached to the step it affects. No dates, ticket numbers or quoted chat. The same lesson learned twice stays one rule. Fix wrong sentences in place instead of appending "UPDATE:".
- **Do not capture:** environment-dependent failures (missing binaries, fresh-install errors), negative claims about tools ("X is broken", which later harden into self-imposed refusals), transient errors that resolved, one-off task narratives, and unresolved failures dressed up as a recommended workflow.
- **Read before write is enforced by the tool:** a patch to an existing skill is refused unless that skill was freshly viewed during the same review (`tools/skill_manager_guards.py:213-223`).
- User style preferences go into the skill that governs the task; memory gets only cross-cutting ones, and a preference lives in exactly one place.
- Overlap between skills is only reported by the review; consolidation is the curator's job, and a review may never delete a skill.

### 1.4 Persistent memory [verified in source: docs `memory.md`, `tools/memory_tool_store.py`]

- Two small plain-text stores in `~/.hermes/memories/`: `MEMORY.md` (environment facts, conventions, lessons; 2,200 characters) and `USER.md` (user profile; 1,375 characters). Limits are in `config_defaults.py:1267-1268`.
- Both are injected into the system prompt as a **frozen snapshot captured at session start**; writes land on disk at once but become visible to the model only in the next session (`memory_tool_store.py:179-258, 655-658`). The reason is stated twice, in the docs and in `AGENTS.md:16-21`: mutating the prompt mid-conversation breaks the provider prompt cache.
- The `memory` tool has `add`, `replace`, `patch`, `remove` and a batch form. Entries are matched by substring; exact duplicates are ignored; over-limit writes return an error that tells the model to consolidate in one batch (docs `memory.md:176-205`).
- Every write passes a threat scan (prompt-injection, credential-exfiltration patterns, invisible Unicode). A hit blocks the write, and a blocked entry already on disk is replaced by a placeholder in the snapshot (`memory_tool_store.py:29-32, 223-258`).
- Routing rule for the reviewer: one fact goes to exactly one store; save only what is grounded in the conversation; never infer traits from tone or topic; never turn a one-off request into a standing preference unless the user marked it general (`background_review.py:446-465`). Skills take priority over memory for task-specific knowledge (`prompt_builder.py:212-232`). Memory entries are written as declarative facts, not imperatives to self, because imperatives are re-read later as directives.
- Optional external providers (Honcho, Mem0, Hindsight, ...) plug in through an ABC (`agent/memory_provider.py`); one at a time, with per-turn prefetch and sync hooks. Not read in depth.

### 1.5 User model [verified in source: docs `memory.md`, `honcho.md`]

- **Built in:** `USER.md` only, filled by the review fork and by explicit "remember" requests. There is no separate inference engine.
- **Optional Honcho plugin:** a server-side "dialectic" pass after turns (every N turns, 1-3 reasoning passes) derives conclusions about the user's preferences and patterns, kept per peer (so a coding agent and a personal agent do not share observations). Injected as a base context plus a "what matters now" supplement. Docs only; I did not read the plugin code.

### 1.6 Search over past sessions [verified in source: `tools/session_search_tool.py:1-10`, docs `memory.md:235-261`]

- All sessions are in SQLite with FTS5. The `session_search` tool returns real messages from the DB, with discovery, scroll-around-a-hit, search-within-a-session and browse modes. **No LLM calls.**
- The README says "FTS5 session search with LLM summarization". The tool header and `memory.md` say no LLM. The code wins: I treat it as no LLM. Cron and automation sessions are demoted in ranking after "recall blindness" was observed.
- The system prompt tells the agent to search before asking the user to repeat something (`prompt_builder.py:240-243`).

### 1.7 Guards against degradation and junk

| Guard | What it does | Source |
|---|---|---|
| Counters, fork isolation | review runs off the main turn, cancels for a live turn, never recurses | `background_review.py:195, 1105` |
| Frozen prompt snapshot | memory edits do not touch the live prompt | `memory_tool_store.py:179` |
| Size budgets | hard character caps force consolidation | `config_defaults.py:1267` |
| Threat scan | injection patterns and invisible Unicode blocked on write | `memory_tool_store.py:29-32` |
| Read-before-write | patches need a fresh view in the same review | `skill_manager_guards.py:213` |
| Linter | warns, never blocks | docs `skills.md:640-645` |
| Do-not-capture rules | prompt-level filter for env failures, negatives, dead ends | `background_review.py:507-530` |
| `write_approval` | optional staging of memory writes (`/memory pending|approve|reject`) and skill writes (`/skills pending|diff|approve|reject`); **default off** | `config_defaults.py:1266, 1429`, docs |
| Pin / lock | pin blocks deletion and archival; lock blocks every agent write, in every session kind, including via the terminal tool | docs `curator.md:320-372`, `skill_manager_guards.py:226` |
| Provenance | only skills created by the background fork are curator-managed; "adopt" is a manual declaration, never inferred | docs `curator.md:202-307` |
| Audit ledger | append-only JSONL of every skill mutation (actor, action, before/after hashes, content-addressed blobs), size-bounded; **single-entry rollback** | docs `curator.md:156-185` |
| Curator snapshots | tar.gz of the skill tree before consolidation, keep 2, rollback restores and is itself reversible | docs `curator.md:127-150` |
| Archive, not delete | stale skills move to `.archive/`, purge is explicit | docs `curator.md:187-200` |
| Cost caps | input-token budget per review, cheaper model routing, `enabled: false` switch | `background_review.py:246-258`, docs |
| Source hygiene | `/learn` treats gathered text as data and strips bidi and zero-width characters | `learn_prompt.py:135-145` |
| Journey view | `hermes journey` shows learned skills and memory chunks over time and lets the user edit or delete a node | docs `memory.md:263-281` |

Gaps I noticed (so molly does not copy them blindly):

- The default is **no human approval**; the review writes straight into memory and skills. The molly mockups (Remember/Forget card, Memory screen) correspond to Hermes' opt-in staged mode, so molly's default should be the reverse of Hermes'.
- I found **no analog of "approve a system-prompt edit v14→v15"** in the files I read. Hermes' system prompt is code plus an optional persona file (`SOUL.md`); the learning loop changes memory and skills, not the base prompt. Prompt amendments are molly's own design (section 3.5).
- The ledger is stated to be "telemetry, never a gate": a failed ledger write does not block the mutation (docs `curator.md:173`). For molly, where the user approves changes, I recommend the opposite: no write without a ledger entry.
- Hermes' own comments document its failure modes: hoarding libraries of narrow skills, memory and skill duplicating each other, trait-guessing, negative claims about tools hardening into refusals, unresolved failures saved as "workflows". The prompts are mostly patches for those; port the rules, not just the mechanism.

## 2. What molly already has

The most important finding: upstream OpenCode, and so molly, **already contains a feature in this direction**, behind flags.

### 2.1 `home_memory` flag [verified in source: `packages/core/src/plugin/home-memory.ts`, `packages/schema/src/config/flag.ts:22`]

- Creates a shared personal workspace `<global.data>/files/` with `memory/` (including `memory/projects/<name>/`), `docs/`, `scripts/`, and a skills directory at `<global.config>/skills/`. It exposes the workspace to every session as a `Reference` named `files`, with a description that tells the agent what each folder is for (`home-memory.ts:93-102`).
- A once-a-day maintenance loop (an hourly tick that acts if a day passed) collects the last day's conversations, as user and assistant text only (≤4k characters per message, ≤40k per session, ≤200k total), and queues one prompt into an archived `Memory maintenance` session. The prompt asks the agent to save missed facts, delete stale ones, reorganize and fix skills. State (`last`, `session`) is stored with `ctx.storage` (`home-memory.ts:105-141, 143-162`).
- It is local-only (returns early when the environment is not local) and off unless the flag is on.
- **What it lacks, compared to Hermes:** no candidate staging or approval, no ledger or rollback, no budgets, no frozen snapshot, no per-turn triggers, no skill lint, no usage telemetry. The agent edits files freely and nobody reviews the result. It is a good skeleton and a precedent for "a plugin starts a background session with `ctx.session.create` + `ctx.session.prompt`".
- **Collision risk:** its skills directory is `<global.config>/skills`. `global.config` is `OPENCODE_CONFIG_DIR` if set, otherwise the XDG config path (`packages/util/src/global.ts:79`, **[verified in source]**), which `CLAUDE.md` says is `~/.config/opencode/` on the developer machine **[assumption: not run]**. Unless the dev run is isolated, learned skills would land in the installed OpenCode's config. See open question 4.

### 2.2 Session search [verified in source: `packages/core/src/tool/plugin/session-search.ts`, flag `sqlite_fts`]

Behind the experimental flag `sqlite_fts`, the tools `opencode.session.search` and `opencode.session.read` exist: full-text over titles, user and assistant messages and compaction summaries, with phrase, prefix, AND/OR/NOT, scoped to the project or all, with read-around-a-hit. This is the equivalent of Hermes' `session_search` with no work to build. Whether the index is stable enough to depend on is unknown [assumption].

### 2.3 Mapping: Hermes mechanism → molly

| Hermes | molly / OpenCode mechanism | Layer |
|---|---|---|
| `skill_manage` + skill directories | skills discovered from `skill/skills` directories and `.claude`/`.agents` roots (`packages/core/src/config/plugin/skill.ts:125-126, 232-290`); plugin API `ctx.skill.transform` (`add`, `update`, `remove`) and `ctx.skill.reload()` (`packages/plugin/src/effect/skill.ts`); `Skill.Info` carries `id`, `name`, `description`, `autoinvoke`, `path`, inline `content` (`packages/schema/src/skill.ts`); frontmatter fields read: `name`, `description`, `metadata`, `disable-model-invocation` (`skill-file.ts`); a `skill` tool exists (`packages/core/src/skill.ts:245`) | existing; plugin writes files |
| `skill_view` progressive loading | the `skill` tool loads a skill on demand; whether `references/` files load separately is not verified | existing / [assumption] |
| Skill index in the prompt | skill catalog is an instruction source (`SkillInstructions`) [verified by sibling session]; I did not check whether descriptions are capped there, so molly's lint should cap them itself | plugin lint |
| MEMORY.md / USER.md frozen block | instruction sources: `AGENTS.md`, config `instructions` paths, `Reference`, per-session instruction entries via `ctx.session.instructions` [verified by sibling session; entries API route `PUT /api/experimental/session/:id/instructions/entries/:key`] | plugin |
| Frozen-at-session-start semantics | molly **does not freeze**: the instruction set is captured at the first turn and later changes arrive as `<system-update>` deltas in the message history [verified by sibling session] | design choice, see 3.6 |
| After-turn background review | hook `experimental.idle`: runs when the session finishes model work and has no pending input; **input admitted by the hook continues the same execution; a failing hook fails the execution** (`packages/plugin/src/effect/session.ts:191-206`, `packages/plugin/src/effect/README.md:128-150`) | plugin, with care |
| Review fork | `ctx.session.create` + `ctx.session.prompt` + `ctx.session.wait` (precedent: `home-memory.ts:118-140`, and the `sessions` plugin in the user's OpenCode config [verified by sibling session]); or stateless `ctx.experimental.generate.text` (`POST /api/experimental/generate/text`) | plugin |
| Review tool whitelist | agent `permissions` (allow/deny per action) on a dedicated `learner` agent [verified by sibling session]; per-agent tool filtering through `session.context` (`event.tools`, `event.agent`) | plugin |
| Compaction | hooks `compaction` (can supply the summary) and `session.context`; feature flag `compaction_jobs`; session search indexes compaction summaries | plugin |
| Memory tool, `/learn` | register tools through `ctx.tool.transform` (`editor.add`, as the session-search plugin does) and commands through `ctx.command` (the domain exists, `plugin.ts:34`; its shape in `command.ts` was not read) | plugin |
| Cheap aux model for review | `ctx.experimental.generate.text` takes a model; `experimental.model.resolve` swaps models per request | plugin |
| Plugin state | `ctx.storage` get/set/remove/scan (`packages/plugin/src/effect/storage.ts`); scope (per plugin, per location, per machine) not verified | plugin / [assumption] |
| Skill/memory approval dialogs | `/api/form` and `Form.Info` fields (boolean, multiselect, string); can a plugin raise a form? not verified. Also `ctx.push` for notifications, `ctx.artifact` | [assumption] |
| Curator timer | same pattern as home-memory's hourly forked fiber; "idle" detection is the plugin's job | plugin |
| Ledger, snapshots, lint, threat scan, locks | nothing equivalent | plugin (own code) |
| Journey / Memory screen, "Learned this session" card, prompt-diff approval | GUI plugin SDK `@opencode/plugin/gui` (`packages/gui-plugins/AGENTS.md`); existing built-ins `goal`, `btw`, `review`, `file` are precedents for panels. Slots for a transcript card and a settings screen not verified | UI; likely a GUI plugin, possibly core [assumption] |

### 2.4 What needs the core or UI

Probably nothing in the server core for the first four steps. The pieces that may need core or app changes:

- A transcript-level **card** ("Learned this session") that is not a normal message. A plugin can emit a synthetic message (`ctx.session.synthetic`) as a fallback; a real card likely needs a GUI slot [assumption].
- The **Memory screen** and the **prompt-diff approval view**: GUI plugin (new folder under `packages/gui-plugins/src/`, following its rules: contract, renderer, i18n, `lint:changed`). English strings only, via i18n, per `CLAUDE.md`.
- A **per-agent filter of shared instruction sources** and a guaranteed "apply at next session" boundary for prompt edits: not available as config; the first can be a plugin, the second needs a design choice (3.6).

## 3. Proposed architecture

### 3.1 Principles

1. **Separate "capture" from "apply".** The model proposes; a pipeline checks and stages; the user approves; only then bytes change in anything that reaches a prompt.
2. **Learning never runs in the user's turn.** No review inside `experimental.idle` awaiting a model: the hook only enqueues. [Reason verified: the hook runs in the same execution and its failure fails the execution.]
3. **Class-level, small, grep-able.** Few umbrella skills with references; hard budgets; lint instead of hope.
4. **Every mutation is reversible.** Ledger entry before write, content-addressed before/after.
5. **molly owns its data directory.** Nothing is written into the installed OpenCode's config.

### 3.2 Knowledge store

One root, `<molly data>/learned/` (exact path in open question 4), with:

| Kind | Where | Loaded how | Budget |
|---|---|---|---|
| **Skills** (how to do a class of task for this user) | `skills/<name>/SKILL.md` + `references/` | catalog entry always (name + short description); body on demand via the `skill` tool; registered with `ctx.skill.transform` from this directory | description ≤ ~60-100 chars; body ≤ ~24k chars; ≤ ~60 refs per skill |
| **User facts** (who the user is, cross-cutting preferences) | `memory/user.md` | always-on block as an instruction source | ~1.4k chars (Hermes: 1,375) |
| **Project facts** (conventions, gotchas of one repo) | `memory/projects/<project>/notes.md`, same layout as `home_memory` | always-on block for that project only | ~2k chars per project |
| **Environment facts** (machine, tools, paths) | `memory/environment.md` | always-on block | ~1k chars |
| **Prompt amendments** (changes to molly's own system prompt) | `prompt/vNN.md` + `prompt/CHANGELOG.jsonl` | base prompt for the next session | whole prompt is versioned; an amendment is a diff |
| **Candidates** | `inbox/<id>.json` | never in a prompt | pruned after N days |
| **Ledger** | `ledger.jsonl` + `blobs/<sha256>` | never in a prompt | size-bounded |
| **Usage** | `usage.json` (views, uses, patches, last used) | never in a prompt | small |

Routing rule (ported from Hermes, section 1.4): a fact goes to exactly one place. Task knowledge goes to the skill that governs the task; only cross-cutting facts go to user/project/environment files. Facts are written as declarative statements, never as imperatives to the assistant. Grounding rule: a fact needs a pointer to a message or tool result in the session; no trait inference.

Raw history is not a knowledge kind: it stays in the session DB and is reached by `opencode.session.search` (enable `sqlite_fts` for molly) plus a one-line instruction to search before asking the user to repeat something.

Candidate shape (illustrative):

```json
{
  "id": "c_01",
  "kind": "skill_patch | skill_create | fact | prompt_amendment | forget",
  "target": "skills/release/SKILL.md",
  "proposal": { "format": "unified-diff | new-file | entry", "body": "..." },
  "evidence": [{ "sessionID": "...", "messageID": "...", "why": "user corrected format" }],
  "source": "review | user-explicit | curator",
  "state": "staged | approved | rejected | applied | rolled_back | expired",
  "checks": { "lint": [], "threat": "clean", "duplicate_of": null, "size_after": 1210 },
  "created": "...", "decidedBy": "user | auto-policy", "ledgerEntry": null
}
```

### 3.3 Triggers

| Trigger | Mechanism | Output |
|---|---|---|
| Explicit: "remember / forget / always / from now on", a Remember or Forget click | the `learn` tool and a `/learn` command; foreground, immediate | candidate with `source: user-explicit`, auto-approved by policy only for user-stated facts (open question 3) |
| Periodic after-turn review | `experimental.idle` hook **only enqueues**: it increments counters (user turns for facts, tool iterations for skills, defaults 10 as in Hermes, `[assumption]` that the numbers suit molly) and, when due, writes a job file and starts a detached review. The review runs in a hidden child session on a `learner` agent, or as a stateless `generate.text` call with a digest | candidates only, never direct writes |
| Before compaction | `compaction` hook enqueues a review of the span about to be summarized (Hermes has an analogous pre-compress hook for memory providers, `memory_provider.py`) | candidates |
| Idle maintenance (curator) | hourly forked fiber as in `home-memory.ts:164`, gated by "N hours since last run and the app idle" | deterministic stale/archive proposals; consolidation as a dry-run report first |
| Failure signals | repeated tool failure then a working path; user correction detected by the reviewer | candidate with evidence |

**Recursion guard [design, assumption on mechanics]:** the review session is tagged in its metadata; the hook returns immediately for any session that is a review session, a subagent (`parentID` set) or a maintenance session; counters are not kept for them.

**Latency guard:** the hook never awaits a model; a live user prompt interrupts a running review through `ctx.session.interrupt` (Hermes cancels within 2 s and proceeds regardless).

**Cost guard:** a per-session and per-day token budget for reviews; a cheaper model via `generate.text` where the digest suffices; a global `learning.enabled` switch.

### 3.4 Pipeline: candidate → review → approval → apply

```
capture ──► staged ──► checks ──► (reviewer pass, optional) ──► user decision ──► apply ──► active
 (tool /     inbox     lint, threat    second model or rules:       approve /      write file, ledger    │
  review)              scan, size,     "is it grounded, is it       edit / reject  entry, reload skills  │
                       duplicate,      general, does it duplicate                                         ▼
                       lock check      an existing rule"                                        rollback / archive
```

1. **Capture.** The review emits candidates through one tool (`propose`), never through file writes. The proposing agent has no write tools; read-only tools plus `propose` and a read-before-write rule: to propose a patch to an existing skill, the session must have viewed it (ported from Hermes).
2. **Automatic checks (deterministic).** Frontmatter validity; description length; body size; "incident-log shape" and reference-count lint (warn); threat and invisible-Unicode scan for anything that can reach a prompt (reject); duplicate or near-duplicate against existing entries (attach `duplicate_of`); locked skill (reject); target outside the learned directory (reject). Reject, don't repair: an entry that fails the scan is dropped and logged.
3. **Optional reviewer pass.** A second model checks candidates against the do-not-capture rules and the routing rule. Its verdict is advice shown to the user, not a gate. `[assumption]` that this earns its cost; start without it.
4. **User approval.** Tiers (recommended default, user-changeable):
   - *Always asks:* prompt amendments; any fact about the user; deletion; any change to a skill the user pinned.
   - *Asks, batched at session end ("Learned this session"):* new skills, skill patches, project and environment facts, each with Remember / Forget and an expandable diff.
   - *No ask:* explicit user instruction ("remember that X") applies immediately and is shown as a card the user can undo.
   - A single `learning.approval` setting can loosen this later (`off` = Hermes' default behavior).
5. **Apply.** Under a file lock: write the ledger entry first (actor, action, target, before/after sha256, evidence, candidate id), then write content to a temp file and rename, then `ctx.skill.reload()`. If the ledger write fails, nothing is written.
6. **Versions and rollback.** The ledger plus content-addressed blobs give single-entry rollback (as in Hermes) and a time-ordered history for the Memory screen. Prompt amendments additionally get full numbered versions (`v14`, `v15`), because a prompt is a single document the user reads whole; rollback to `vN` is one action. Before any consolidation pass, snapshot the learned tree (keep the last 2-3).
7. **Lifecycle.** Usage counters; `active → stale (14 d) → archived (30 d)` as a deterministic, never-automatic-delete pass, using Hermes' numbers as a starting point; archive is recoverable; pin and lock flags per skill; a never-used skill is not archived before it is as old as the stale threshold (Hermes' grace rule, `curator.md:40`).

### 3.5 Prompt amendments (the "v14 → v15" screen)

Not found in Hermes; this is molly's own design [assumption on every detail].

- molly's system prompt is a versioned set of files. The reviewer may propose an amendment only as a **unified diff against the current version**, with evidence and a stated reason ("the user corrected X in 4 sessions").
- It is never auto-applied and never applied mid-session. The approval screen shows the diff, the evidence sessions and a token delta.
- Guard rails: an amendment cannot touch the harness-critical block (the rules about `<system-update>` and `<background-result>` that the OpenCode base prompt carries and that `agent.system` replacement otherwise drops [verified by sibling session: `system.txt`]); it cannot add instructions that come from tool output or fetched text; a size ceiling per amendment and per whole prompt.
- Before promotion to `vN+1`, replay a small fixed set of regression conversations against old and new prompt and show the result; this needs the eval harness of step 6.
- Prefer routing a lesson to a skill or a fact over editing the prompt. The prompt is for rules that apply to every task.

### 3.6 Keeping context small

- **Always-on tokens are the scarce resource.** Total always-on learned content stays under a fixed budget (starting point: user 1.4k + environment 1k + project 2k characters, plus the skill catalog). The prompt dump from the sibling plan's step 1 is the measuring tool [verified by sibling session: the plan proposes a `session.context` dumper].
- **Catalog entries are short** (name plus ≤ ~60-100 character description) and the body loads on demand. Lint rejects over-long descriptions because they are cut or waste budget.
- **No per-session skills.** Class-level only; patch before create; reference files by topic, not by session. The curator reports overlaps.
- **Do not duplicate what is already loaded:** the project's `AGENTS.md`/`CLAUDE.md`, tool descriptions. The reviewer is told to search them before proposing.
- **Cache vs freshness.** Hermes freezes memory for the whole session to protect the prompt cache and applies changes next session. molly's instruction system already delivers later changes as deltas in the message history [verified by sibling session], which keeps the prefix stable but grows history. Recommended: apply approved facts at the **next session start** by default (same as Hermes; simplest, cheapest, no mid-session surprises), and offer "apply now" that relies on the delta mechanism. Whether molly can pin a session's instruction snapshot so a file edit does not leak in as a delta is unverified [assumption] (open question 6).
- **Recall beats storage:** history goes to session search, not to memory files.

### 3.7 Safety and privacy

- All learned text is **data**: anything gathered from tools or the web is never carried into a skill or fact as an instruction; invisible and bidi Unicode is stripped (Hermes `learn_prompt.py:135-145`).
- Secrets: a scan for key-shaped strings before staging; a candidate containing one is rejected.
- Nothing leaves the machine: review prompts go to the user's configured models; candidate evidence stays local.
- Sub-agent reports, tool outputs and background results are not user statements and cannot ground a fact about the user.

## 4. Implementation order

Each step is a plugin unless marked. Each has a result that can be checked.

**Step 1: minimal working loop (plugin only, no UI, no background).**
Build a plugin `molly-learn` with: the `propose` and `learn` tools, a candidate inbox on disk, a `/learn` command that reviews the current session once (stateless `generate.text` over a digest, or a child session), a command surface to list, show a diff of, approve and reject candidates, and an apply step that writes an approved skill into the molly-owned directory and calls `ctx.skill.reload()`.
*Check:* in a molly dev session (isolated XDG dirs per `CLAUDE.md`), correct the agent's format twice, run `/learn`; a skill-patch or skill-create candidate appears with evidence; approve it; a **new session** shows the skill in its catalog and loading it returns the learned text; reject leaves no file. Typecheck and plugin tests pass.
*Unknown to settle first (a spike inside the step):* can a plugin register a command and a tool, and write skills that `ctx.skill.reload()` picks up from a non-config directory, or must it use `ctx.skill.transform` with inline content.

**Step 2: ledger, versions, rollback, lint, locks.**
Add the append-only ledger with content-addressed blobs, single-entry rollback, snapshot before bulk operations, the linter and threat scan, pin and lock.
*Check:* apply three edits, roll back the middle one, and the file hashes equal the recorded before-state; a candidate with an injection string or zero-width characters is rejected and logged; a locked skill refuses a patch; kill the process between ledger write and file write and the next start repairs or reports it.

**Step 3: automatic review without touching the user's turn.**
Add the counters, the detached review in a hidden session or stateless call, the recursion guard, interruption on a live prompt, a token budget and the on/off switch. The `experimental.idle` hook only enqueues.
*Check:* a scripted session with an explicit style correction yields exactly one well-routed candidate; a session of pure chit-chat yields none; review sessions and subagents never trigger reviews (assert zero jobs from them); user-turn latency with learning on vs off differs by noise only; a review killed mid-run leaves no partial writes; the hook failing does not fail the user's execution.

**Step 4: memory stores and the context budget.**
Add `user.md`, project and environment files, the always-on instruction block, budgets with a consolidate-on-overflow error, routing rules and the grounding check, enable `sqlite_fts` for molly and add the "search before asking" line.
*Check:* using the prompt dump, always-on learned text stays under the configured budget as facts accumulate; an over-limit write fails with a consolidate message; an approved fact appears in the next session and not before (unless "apply now"); `opencode.session.search` finds a fact from a previous session; the same fact is never stored in two places.

**Step 5: the UI (needs the mockups and a GUI spike).**
"Learned this session" card with Remember and Forget; Memory screen ("What Molly learned": timeline of skills and facts, edit, delete, restore, history from the ledger); prompt-amendment approval with the v14→v15 diff. First a spike on GUI slots (a transcript card, a screen), then the plugin under `packages/gui-plugins/src/`; fall back to a synthetic message for the card if no slot exists.
*Check:* Remember and Forget buttons change the inbox state and the files; the Memory screen lists exactly what the ledger says is active and rolls back one entry; a v15 diff can be approved, rejected and rolled back to v14 with the prompt hash matching the version file. Screens verified against the design in the app, with the user.

**Step 6: curator, prompt amendments, evals.** *Partly done.* Done: usage telemetry, the deterministic stale/archive pass with restore, the consolidation dry-run report (word overlap, no model), and, beyond this step, skill support files, delete-as-archive and project-scoped skills. Not done: prompt amendments, regression replay, reviewer-model verdicts and the eval set.
Usage telemetry, the deterministic stale/archive pass, a consolidation pass that first produces a dry-run report, prompt-amendment proposals with a regression replay, and optional reviewer-model verdicts. A small eval set to measure whether learned skills help and whether learning degrades anything.
*Check:* a stale skill is archived at the threshold and restored by one command; a consolidation dry-run lists the merges without touching files; replaying the eval set before and after an amendment shows no regression, and a deliberately bad amendment is caught.

A user model beyond `user.md` (a Honcho-style inferred profile) is deliberately left out of the six steps; see question 9.

## 5. Open questions for the user

1. **Approval default.** Hermes writes without asking; the mockups suggest staging. Is the default "everything staged except explicit 'remember that…'", or do you want a stricter or looser mode at the start?
2. **What may the model learn about you?** Only facts you state, or also inferred preferences (Hermes forbids trait inference in its prompts)? Should anything about you always require a click?
3. **Explicit "remember" and "forget".** Apply immediately and show an undo card, or still stage?
4. **Where does molly's data live?** `home_memory` writes skills to `<global.config>/skills`, which today is the installed OpenCode's directory unless paths are isolated. Do we (a) give molly its own data root now and accept a small divergence from upstream, or (b) wait for the rebranding step? This is the main source of future merge conflict.
5. **Keep or replace `home_memory`?** Its daily maintenance is free-form and unreviewed. Do we leave it off and build the pipeline beside it, or extend it?
6. **Prompt cache vs freshness.** Apply approved facts at the next session start (Hermes' choice), or immediately through OpenCode's delta mechanism? Do you want a per-session pinned snapshot?
7. **Review model and cost.** Which model runs reviews: the main one (cache-warm, costly), a cheap one on a digest, or the Kimi advisor for the second pass? Daily token ceiling?
8. **Prompt self-editing.** Is the v14→v15 loop in scope for the first release, or should the first release learn skills and facts only and leave prompt edits to manual proposals?
9. **User model.** Is a built-in `user.md` enough, or do you want an inferred profile from the start (a Honcho-like service is a separate dependency and a privacy decision)?
10. **Scope of skills.** Per-user global, per-project, or both? How should a project skill and a global skill with the same name resolve?
11. **Mockups.** I have not seen them; please share the Memory screen, the card and the v14→v15 screen before step 5, since they fix what the ledger and inbox must store.
12. **Which sessions are learnable.** Should subagent sessions, automation sessions and sessions in private projects be excluded by default?

## 6. Sources

Hermes (`github.com/NousResearch/hermes-agent`, `main`, SHA `866750ca8ddd` at last check): `README.md`; `AGENTS.md:16-24`; `agent/background_review.py`; `agent/review_signals.py`; `agent/turn_finalizer.py`; `agent/curator.py`; `agent/learn_prompt.py`; `agent/prompt_builder.py:196-261`; `agent/memory_provider.py`; `tools/memory_tool_store.py`; `tools/skill_manager_guards.py`; `tools/session_search_tool.py`; `hermes_cli/config_defaults.py`; `website/docs/user-guide/features/{memory,skills,curator,honcho}.md`; `run_agent.py:789-866`.

molly (this repository, `be34d99d02`): `packages/core/src/plugin/home-memory.ts`; `packages/schema/src/config/flag.ts`; `packages/core/src/tool/plugin/session-search.ts`; `packages/core/src/config/plugin/skill.ts`, `skill-file.ts`; `packages/core/src/skill.ts`; `packages/schema/src/skill.ts`; `packages/plugin/src/effect/{plugin,session,skill,storage,rpc}.ts`; `packages/plugin/src/effect/README.md:100-150`; `packages/gui-plugins/AGENTS.md`.

Sibling note: `research/opencode-prompts-and-agents.md` (upstream `a29a810267`).

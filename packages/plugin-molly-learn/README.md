# @molly/plugin-learn

molly's self-learning plugin (steps 1 to 5 of `docs/molly/self-improvement-plan.md`, the Memory screen's data side, and the curator, support files and project skills of step 6). It is built in: core registers it in `packages/core/src/plugin/internal.ts`.

The model **proposes**; a deterministic pipeline checks and stages the proposal; bytes change only through a ledger entry, so every change can be undone. What happens to a proposal that passed every check is the user's choice (`apply`, see "Automatic changes"): by default it is applied at once and shown to the user with an Undo; with `apply: "ask"` it waits for their approval, and then the only path that applies something without a click is an explicit "remember" or "forget" in the user's own message, which the session itself (not the model) has to confirm (see `learn` below).

## Where data lives

`$MOLLY_HOME/learned` (`MOLLY_HOME` defaults to `~/.molly`). Nothing is read from or written to `~/.config/opencode` or any other directory of an installed OpenCode.

`MOLLY_HOME` must be an absolute path; a leading `~` is expanded. A relative value, `~user`, `/` or a value with a NUL byte switches the plugin off (one warning in the log, no tools, no command, nothing written) instead of guessing a directory. Every directory is created `0700` and every file `0600`, because candidates quote the user and skills shape later prompts.

```
learned/
  skills/<name>/SKILL.md   approved skills, global scope
    references/, templates/, scripts/   support files of that skill, one level deep
  projects/<slug>/skills/<name>/        skills of one project, same layout; <slug> as for project notes
  archive/                 archived skills, at the path they had (archive/skills/…, archive/projects/…)
  reports/curator.md       the last curator report, with the suggested merges
  inbox/<id>.json          candidates: staged, applied, rejected, expired, rolled_back
  ledger.jsonl             append-only log of every file change and every rejection
  blobs/<sha256>           content-addressed before/after text of every change
  snapshots/<id>.json      whole-tree manifests taken before bulk operations (newest 3 kept)
  memory/user.md           approved facts about the user (one line each, at most 1400 characters)
  memory/environment.md    approved facts about the machine and tools (1000)
  memory/projects/<slug>/notes.md   approved facts of one project (2000 each); <slug> is the folder name plus a hash of its path
  state/flags.json         per-skill pin, lock and hidden
  state/usage.json         today's estimated review tokens
  state/skill-usage.json   how many times each learned skill was loaded with the `skill` tool
  state/curator.json       when the curator first saw skills, when it last ran, which skills are stale
  state/activity.json      when the user last sent a prompt
  state/review.json        when the last review finished, and how the last one that did not run ended (budget, interrupted, failed)
  config.json              optional: { "enabled", "auto", "disabledDirectories", "reviewModel", "dailyTokens", "factInterval", "skillInterval",
                                     "curator": { "enabled", "staleDays", "archiveDays" }, "curatorIntervalHours" }
  .lock                    held while a change is made (see Guarantees)
```

## Surface

- `tools.molly.learn.propose`: stages a skill create or patch, or a `write_file` / `remove_file` of one support file. Never writes a skill. Every change requires that the skill was loaded with the `skill` tool in the same session (read before write). `scope: "project"` puts a new skill in the current project.
- `tools.molly.learn.read_file`: reads one support file of a skill loaded in the session. A load lists the files after the skill's body.
- `tools.molly.learn.learn`: the model's route for "remember …" / "forget …". Nothing it passes is trusted, so the session decides, with `Trust.explicit` (`src/trust.ts`), whether the user asked. It applies at once, with a printed rollback, only when all of this holds:
  1. a message the user typed (a `user` message in the session, never a synthetic, system or tool message; one delivered by an automation, which embeds trigger data such as a mail or webhook body, does not count, nor one with attached files or a foreign attached skill) is in this turn, and the turn runs from the last time the session went idle, so a message steered in mid-turn counts with everything before it;
  2. the model's `quote` (at least 12 characters) is inside that message, opens a sentence or line of it (after at most a few lead-in words such as "please" or "also"), is not part of a question, is not a negation ("don't remember"), and itself starts with a request to remember or forget (a forget must also name the skill) ("remember", "from now on", "going forward", "next time", "запомни", "впредь", "forget", "забудь" and a few similar phrases). A bare "always" or "never" does not count, and neither does "I can't remember where…" or "do you remember…?";
  3. since the session last went idle, nothing but the user's own learned skills has been read: no other tool has completed in this turn (a web page, a file, a command or MCP output cannot be in the context the call was written from), and a skill that is not one the plugin learned (one a repository supplies, say), whether loaded by the model or activated by the user, counts as outside content;
  4. when the call comes from a Code Mode `execute` script (the usual route, since the tool is reached as `tools.molly.learn.learn`), every text argument is written out verbatim in the source of a script running in the same assistant message. A script can fetch or read anything while it runs, but it can then only pass that on as a value; text it computed does not appear in its own source, so run-time data cannot reach the arguments. A script that cannot be seen is treated the same way;
  5. the text has no URL, shell or destructive command, encoded payload or credential path (`Scan.risky`).

  If any check fails, a `remember` is **staged** as a candidate, never applied, and the tool result says so and tells the model to send the user to `/learn show` and `/learn approve`. A `forget` that fails the checks is refused with a pointer to `/learn forget <skill>`, which is the user's own command. The ledger records these writes with `actor: "agent"` and a note, never as the user. It only ever writes skills, never facts about the user.
- `learn` also saves a **fact**: pass `fact` (one declarative sentence) and `store` (`user`, `environment` or `project`) instead of a skill. The same gate decides (`Trust.explicit`), plus the grounding rule below; a verified request is applied at once with a printed rollback, anything else is staged. A fact is forgotten by the user, on the Memory screen.
- `/learn`: reviews the current session once (a stateless `generate.text` over a digest of the last messages, with the quality rules in `src/review.ts`) and stages candidates. Subcommands: `list`, `show`, `approve <id|all>`, `reject`, `forget <skill> [into <skill>]`, `history`, `rollback <entry>`, `restore <snapshot|skill>`, `curator [status|run|dry-run]`, `skills`, `pin|unpin|lock|unlock <skill>`, `help`. A bare skill name means the current project's skill when it has one; `<slug>/<name>` reaches another project's.

Subagent sessions, automation sessions (a prompt whose metadata names an automation or marks it unattended), archived sessions (upstream's memory maintenance runs in one) and projects listed in `disabledDirectories` never learn: no counters, no review, no tools, no memory block.

## Background review (step 3)

Two counters per session, as in Hermes: the user's turns since the last fact review and the tool iterations (completed tool calls) since the last skill review, 10 each (`factInterval` and `skillInterval` in `config.json`). The `experimental.idle` hook only compares and enqueues; it never awaits a model, and a failure in it is logged and never reaches the user's execution. A detached worker (one fiber at a time, one job per session) runs each job as a stateless `generate.text` over a digest of what is new since the session's last review, with the review model, and **only stages candidates**. A due skill counter asks for skills; a due fact counter also asks for facts (a correction is a skill signal whichever counter fired).

A live prompt cancels the running review and drops the queue without waiting for either: the tokens counted for the cancelled call go back into the day's budget and the counters are restored, so it comes back at the next idle. Settings: `config.json` `enabled` (global switch; off, nothing learns), `auto` (the background review only; `/learn` and the explicit tools still work), `apply` (`auto` or `ask`), `reviewModel` (`MOLLY_LEARN_MODEL` wins) and `dailyTokens` (`MOLLY_LEARN_DAILY_TOKENS` wins). Nothing here creates a session, so a review cannot trigger a review.

## Memory stores (step 4)

Approved facts live in three small stores (see the layout above) and reach a session as an instruction entry `molly.memory` put at the session's first prompt: **applied at the next session start**. A fact approved later does not enter a session that is already running (the entry is put once, and a session that already has one, after a restart, is left alone). Subagent, automation, archived and private-project sessions get no block.

- **Routing: one fact, one place.** A fact is one declarative line of at most 240 characters. An instruction to the assistant ("always …") is refused (that is a skill); a machine fact in the user store, or a personal one in the environment store, is refused; a fact already saved in any store, already waiting, or already said by a learned skill or a staged skill is refused. A lesson offered as both a skill and a fact is staged once, as the skill.
- **Grounding.** A fact needs a `quote` that is in a message the user typed word for word (an automation's text, a tool result or the assistant's words cannot ground it), and the fact may not say more than the quote does (half of its longer words must be in it).
- **Budgets.** Enforced when a candidate is staged and again at approval, against the file as it is then; over the budget the write is refused with a message that says to remove or merge facts first. When the block is built a line that fails the safety scan now is left out and each store is cut to its budget.
- **Approval.** A fact is always read and approved on its own (never part of `/learn approve all`). Edits and removals on the Memory screen go through the ledger as the user's own change and can be rolled back, like a skill's.

## Automatic changes

`config.json` `apply` is `auto` (the default, also for a config written before the key existed) or `ask`. It is not `auto`, which switches the background review. Settings (Safety, "Self-improvement") and the first-run setup change it; `ask` is the behaviour described everywhere else in this file.

In `auto` mode a candidate from the review, `/learn`, `propose` or `learn` is applied as soon as it is staged: skills (new, patch, support file) and facts. It still waits, staged, when:

- the scan or the lint flagged it (a URL, a shell command, an encoded payload, a credential path, any script);
- the write is refused (a locked skill, a full memory store, a file that changed meanwhile);
- it removes a support file;
- the user had a say about it before: a skill they ever undid, edited, deleted or rejected something of (or one the curator archived), and a fact that was decided once already (facts are compared by their words, so one rephrased enough counts as new). Decided facts and refused candidates are kept past the 90-day clean-up for this;
- it was already waiting in the inbox, or the user edited it there;
- for a fact from `learn`: the quote is not in words the user typed.

A skill is not asked whether the user asked for it: `Trust.explicit` still guards `forget`, but in `auto` mode a skill written while outside content was in context is applied like any other unflagged proposal. The scan is a filter on known phrasings, not a security boundary, so `ask` is the safe setting for sessions that read untrusted pages.

An automatic change has `auto: true` in its ledger entry. The session it came from shows a line with Undo and a link to Memory (RPC `state` → `applied`), and Memory history marks it. Undo of a fact removes that line only, and so does `/learn rollback` of its entry, keeping the newer ones. Undo of a skill is a rollback of the entry and is refused once the skill changed again.

## Support files, the archive and project skills

A skill may have files under `references/`, `templates/` and `scripts/`: at most 20000 characters each, 10 per skill and 60000 characters together, text only. Adding, replacing or removing one is a candidate like a patch: staged, scanned, approved, ledgered. A file under `scripts/` is always flagged, so it is never part of `approve all`; nothing in the plugin runs it. The review may add a new file but never replace one, because it does not see what a file holds. Its order of preference is: patch a skill the conversation loaded, patch another skill of the same class, add a support file, create a skill.

Nothing is hard-deleted. `forget` (the user's command, the Memory screen or a verified request) moves the skill and its files to `archive/`; `/learn restore <skill>`, the Memory screen or a rollback of the ledger entry brings them back. `into <skill>` records which skill absorbed it (`absorbedInto` in the ledger). The model cannot delete or merge; it can only be asked to forget, through the gate above.

A project skill is seen only by sessions of that folder, and wins over a global skill of the same name there. A change always goes to the skill the session can load, so it cannot reach past a project skill to the global one it shadows.

## The curator

A deterministic pass over learned skills, with no model call. It runs from a 15 minute timer and after a session goes idle, never inside a user's turn, at most once per `curatorIntervalHours` (168) and only after 2 hours without a prompt; the first run waits a full interval. A skill is unused since its last load or last change: after `curator.staleDays` (14) it is marked stale, after `curator.archiveDays` (30) it is archived, after a snapshot. Pinned and locked skills are never touched. `/learn curator dry-run` writes the report, including pairs of skills that overlap, to `reports/curator.md`; merging them is the user's job.

## The Memory screen

`Learn.Definition` (`src/rpc.ts`) carries what the window needs: `overview` (waiting candidates from every session, skills with usage, flags, project and source sessions, facts, the ledger as a timeline with what each row can undo, snapshots, settings) and the decisions: `decide`, `edit` (a staged candidate; it stays staged), `skill` and `saveSkill`, `flag` (pin, lock), `forget`, `unarchive`, `dismiss`, `saveFact`, `removeFact`, `undo`, `restore`, `configure`. Each is the engine call the matching `/learn` subcommand makes, with the same refusals. A project skill is named by `name` plus `projectKey`, and is marked "Project" on the screen. Pin and lock changes are recorded in the ledger (without a target, so they never become the newest entry of a skill's file). `script/seed-memory.ts` fills a scratch `MOLLY_HOME` with the sample content of mockup 10.

**What the review model sees.** `/learn` sends the model behind `MOLLY_LEARN_MODEL` (`provider/model`; a malformed value is reported as a setting) up to the last 40 messages, at most 40000 characters, each cut to 2000, plus the text of the existing learned skills (up to 24000 characters, whole skills only). Key-shaped strings (`Scan.redact`) and invisible characters are removed first, but anything else the user typed goes with it, so point `MOLLY_LEARN_MODEL` only at a provider you are happy to show your conversations. When it is unset the host's default model resolution applies; which account pays for that in every configuration is not verified here.

**Budget.** `MOLLY_LEARN_DAILY_TOKENS` (default 200000; `0` switches review off; anything that is not a non-negative integer means the default) caps estimated tokens per day. A review is counted before the call as the prompt estimate (Latin about 4 characters a token, other scripts about 1.5) plus a flat 4000-token reserve for the answer, and given back if the request fails. These are estimates, not provider usage.

**Housekeeping.** At start and before each review, staged candidates older than 30 days become `expired` and decided ones older than 90 days are deleted from `inbox/`. `ledger.jsonl` and `blobs/` are never pruned: rollback and the audit trail depend on them.

## Guarantees

- Every file write goes through `Ledger.write`: both blobs and the ledger entry first, then an atomic temp-file rename. A failed ledger write writes nothing.
- Every finished write is followed by an `applied` marker in the ledger. On start, `Ledger.recover` finishes only a write without a marker (it crashed between its ledger entry and its file); a file that differs from a marked entry, such as a skill the user deleted by hand, is reported as drift and never restored. Recovery waits out a dead holder's lock.
- Rollback restores the state before one entry; later edits to that file are discarded with it, and the rollback is itself an entry that can be rolled back.
- Candidate text must pass the scan (prompt-injection phrases, invisible or bidi Unicode, key-shaped strings) or it is dropped and only the rule names are logged; it must pass lint (frontmatter, name, description at most 100 characters, body at most 24000 characters) or it is not staged. Incident-log shaped bodies draw warnings that travel with the candidate. The scan is a filter on known phrasings, not a security boundary: rephrased text passes it, which is why the approval step exists.
- `/learn approve all` takes only candidates from the review pass that carry no risk flag (URL, shell or destructive command, encoded payload, credential path); what the assistant put in the inbox itself, and anything flagged, must be read with `/learn show` and approved by id. `list` and `show` mark both.
- A locked skill refuses every write, including rollback. A pinned skill cannot be forgotten or archived. A locked skill also blocks `/learn restore` as a whole.
- Checking a proposal (flags, duplicates, scan, lint) and staging it happen under the tree lock, as does the guard of every write, so a `lock` set a moment earlier is honoured and concurrent identical proposals make one candidate.
- The tree lock is an in-process queue plus a lock file whose owner refreshes its mtime every 5 seconds. A lock untouched for 30 seconds is taken over with one atomic rename; a lock is released only if it still holds the releasing process's own token. This keeps a desktop service and a CLI from interleaving; it is best effort across processes, not protection against an adversary.
- A damaged candidate or usage file is skipped. A damaged `state/flags.json`, or a `config.json` that is not valid JSON or has the wrong shape (`enabled` not a boolean, `disabledDirectories` not a list of absolute paths; `~/` is expanded), stops the operation with the file's name instead of reading as defaults, because locks, pins and `disabledDirectories` must not vanish quietly.
- Approved skills reach the catalog through `ctx.skill.transform`. The catalog is per location, not per session, so it is refreshed (`ctx.skill.reload()`) on the first prompt of a root session that this process has not seen, if the ledger changed since the catalog was built (approvals from another process count). A session that is already running may see the new skill as a catalog update after that; strict per-session freezing is a later step ("apply now" is its opposite).
- Names and IDs that reach the filesystem are validated, and the ledger refuses any target outside the learned directory.
- No Bun-only API is used (`node:crypto`, `node:timers/promises`), since core also runs on Node.

## Tests

```bash
bun test                       # unit tests (auto, memory and screen tests use a scripted fake host and a fake model)
bun run typecheck
bun run script/integration.ts  # real server from source, isolated dirs, scripted model, ports 14811/14812
MOLLY_HOME=$(mktemp -d) bun run script/seed-memory.ts   # sample content for the Memory screen
```

The integration script uses a scripted OpenAI-compatible model, so it runs offline; the plugin, tools, `/learn`, inbox, apply, ledger and catalog reload are real. Override the ports with `MOLLY_IT_MODEL_PORT` and `MOLLY_IT_SERVER_PORT`.

### To run later: one check with a real model

The integration run never calls a real provider. A live check was run once (OpenRouter, a DeepSeek flash model, 14 of 14 checks, reported in a comment on PR #2); its script is a copy of `script/integration.ts` with a proxy to the provider and was not committed, and it ran before the approval changes of the review round. To repeat it, or before relying on review quality after a prompt change: start the dev server with `MOLLY_HOME` and the XDG directories isolated as in the root `CLAUDE.md`, set `MOLLY_LEARN_MODEL=provider/model`, have a real session where you correct the format twice, run `/learn`, and read the candidate with `/learn show <id>`. Check that it is a lesson (not a log), cites your messages, and does not duplicate an existing skill.

## Known limits

- The repo-local `.opencode/command/learn.md` (an upstream development command) shadows `/learn` when working inside the molly repository itself.
- `home_memory` is on by default in local and dev builds (a flag in core, untouched here); it is a separate system and the two do not share files.
- What the `learn` gate cannot see: text the user pasted into the same message that asks to remember (a pasted page can contain a "remember …" of its own), and outside content from an earlier turn that is still in the context. Risky-looking content is staged regardless, and every applied write prints a rollback; `/learn history` shows it as an agent write.
- Also outside the gate's sight: instruction files and skills a repository supplies on its own (they are in the context from the start), a project skill that reuses the id of a learned one (the project wins in the catalog), and a narrative sentence such as "Remember that bug from yesterday." which reads as a request.
- A project is the folder a session runs in: a subdirectory or another worktree of the same repository has its own project skills and notes.
- Archiving a skill again replaces the older archived copy; its text stays in the ledger.
- Snapshots and `/learn restore` cover skills only; a fact is undone with a rollback of its ledger entry.
- Tool iterations are completed tool calls, not model loop iterations as in Hermes. Skill usage counts only start with this version.
- The line that says to search past sessions before asking the user to repeat something is added only when the `session.search` tool exists (the `sqlite_fts` flag, which this plugin does not change).
- The curator's merge suggestions compare words; nothing merges skills automatically.
- Not done: prompt amendments and the eval set (step 6).
- A fact is forgotten from the Memory screen, not by the model: the `learn` tool refuses a forget of a fact.

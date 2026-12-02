# @opencode/plugin-molly-learn

molly's self-learning plugin (steps 1 and 2 of `docs/molly/self-improvement-plan.md`). It is built in: core registers it in `packages/core/src/plugin/internal.ts`.

The model never changes what reaches a prompt by itself. It **proposes**; a deterministic pipeline checks and stages the proposal; the user approves; only then bytes change, always with a ledger entry first.

## Where data lives

`$MOLLY_HOME/learned` (`MOLLY_HOME` defaults to `~/.molly`). Nothing is read from or written to `~/.config/opencode` or any other directory of an installed OpenCode.

```
learned/
  skills/<name>/SKILL.md   approved skills, global scope
  inbox/<id>.json          candidates: staged, applied, rejected, expired, rolled_back
  ledger.jsonl             append-only log of every file change and every rejection
  blobs/<sha256>           content-addressed before/after text of every change
  snapshots/<id>.json      whole-tree manifests taken before bulk operations (newest 3 kept)
  state/flags.json         per-skill pin and lock
  state/usage.json         today's estimated review tokens
  config.json              optional: { "enabled": false, "disabledDirectories": ["/work/private"] }
```

## Surface

- `tools.molly.learn.propose`: stages a skill create or patch. Never writes a skill. A patch requires that the skill was loaded with the `skill` tool in the same session (read before patch).
- `tools.molly.learn.learn`: an explicit "remember" or "forget" from the user. It must quote the user's own words (at least 12 characters), checked against the latest message the user typed. That check is a grounding aid, not a security boundary: `learn` is the one path that skips approval, so it only ever writes skills, never user facts, and every use prints a rollback command.
- `/learn`: reviews the current session once (a stateless `generate.text` over a digest of the last messages, with the quality rules in `src/review.ts`) and stages candidates. Subcommands: `list`, `show`, `approve <id|all>`, `reject`, `history`, `rollback <entry>`, `restore <snapshot>`, `skills`, `pin|unpin|lock|unlock <skill>`, `help`.

Subagent sessions and projects listed in `disabledDirectories` never learn. `MOLLY_LEARN_MODEL=provider/model` picks a cheaper model for review, and `MOLLY_LEARN_DAILY_TOKENS` (default 200000) caps the estimated review tokens per day.

## Guarantees

- Every file write goes through `Ledger.write`: both blobs and the ledger entry first, then an atomic temp-file rename. A failed ledger write writes nothing.
- On start, `Ledger.recover` finishes a write that crashed between its ledger entry and its file, and reports files that match neither side of their latest entry (hand edits) as drift without touching them.
- Rollback restores the state before one entry; later edits to that file are discarded with it, and the rollback is itself an entry that can be rolled back.
- Candidate text must pass the scan (prompt-injection phrases, invisible or bidi Unicode, key-shaped strings) or it is dropped and only the rule names are logged; it must pass lint (frontmatter, name, description at most 100 characters, body at most 24000 characters) or it is not staged. Incident-log shaped bodies draw warnings that travel with the candidate.
- A locked skill refuses every write, including rollback. A pinned skill cannot be forgotten.
- A locked skill also blocks `/learn restore` as a whole.
- Approved skills reach the catalog through `ctx.skill.transform`. The catalog is per location, not per session, so it is refreshed (`ctx.skill.reload()`) when the first prompt of a root session that has not prompted since the server started arrives. A session that is already running may see the new skill as a catalog update after that; strict per-session freezing is a later step ("apply now" is its opposite).
- Names and IDs that reach the filesystem are validated, and the ledger refuses any target outside the learned directory.

## Tests

```bash
bun test                       # unit tests
bun run typecheck
bun run script/integration.ts  # real server from source, isolated dirs, scripted model, ports 14811/14812
```

The integration script uses a scripted OpenAI-compatible model, so it runs offline; the plugin, tools, `/learn`, inbox, apply, ledger and catalog reload are real. Override the ports with `MOLLY_IT_MODEL_PORT` and `MOLLY_IT_SERVER_PORT`.

### To run later: one check with a real model

The integration run never calls a real provider. Before relying on the review quality, run this once with a model you are happy to spend on: start the dev server with `MOLLY_HOME` and the XDG directories isolated as in the root `CLAUDE.md`, set `MOLLY_LEARN_MODEL=provider/model`, have a real session where you correct the format twice, run `/learn`, and read the candidate with `/learn show <id>`. Check that it is a lesson (not a log), cites your messages, and does not duplicate an existing skill. Not done yet.

## Known limits

- The repo-local `.opencode/command/learn.md` (an upstream development command) shadows `/learn` when working inside the molly repository itself.
- `home_memory` is on by default in local and dev builds (a flag in core, untouched here); it is a separate system and the two do not share files.
- Skills are global only; project-scoped skills (project wins on a name clash) come later.
- Facts about the user (`user.md`), the background review loop, the curator and all UI are later steps.

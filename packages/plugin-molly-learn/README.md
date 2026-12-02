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
- `tools.molly.learn.learn`: an explicit "remember" or "forget" from the user. It must quote the user's own words, which are checked against messages the user typed in the session. It applies at once and prints the rollback command.
- `/learn`: reviews the current session once (a stateless `generate.text` over a digest of the last messages, with the quality rules in `src/review.ts`) and stages candidates. Subcommands: `list`, `show`, `approve <id|all>`, `reject`, `history`, `rollback <entry>`, `restore <snapshot>`, `skills`, `pin|unpin|lock|unlock <skill>`, `help`.

Subagent sessions and projects listed in `disabledDirectories` never learn. `MOLLY_LEARN_MODEL=provider/model` picks a cheaper model for review, and `MOLLY_LEARN_DAILY_TOKENS` (default 200000) caps the estimated review tokens per day.

## Guarantees

- Every file write goes through `Ledger.write`: both blobs and the ledger entry first, then an atomic temp-file rename. A failed ledger write writes nothing.
- On start, `Ledger.recover` finishes a write that crashed between its ledger entry and its file, and reports files that match neither side of their latest entry (hand edits) as drift without touching them.
- Rollback restores the state before one entry; later edits to that file are discarded with it, and the rollback is itself an entry that can be rolled back.
- Candidate text must pass the scan (prompt-injection phrases, invisible or bidi Unicode, key-shaped strings) or it is dropped and only the rule names are logged; it must pass lint (frontmatter, name, description at most 100 characters, body at most 24000 characters) or it is not staged. Incident-log shaped bodies draw warnings that travel with the candidate.
- A locked skill refuses every write, including rollback. A pinned skill cannot be forgotten.
- Approved skills reach the catalog through `ctx.skill.transform` and take effect when the first prompt of a new session arrives, not mid-session.

## Tests

```bash
bun test                       # unit tests
bun run typecheck
bun run script/integration.ts  # real server from source, isolated dirs, scripted model, ports 14811/14812
```

The integration script uses a scripted OpenAI-compatible model, so it runs offline; the plugin, tools, `/learn`, inbox, apply, ledger and catalog reload are real. Override the ports with `MOLLY_IT_MODEL_PORT` and `MOLLY_IT_SERVER_PORT`.

## Known limits

- The repo-local `.opencode/command/learn.md` (an upstream development command) shadows `/learn` when working inside the molly repository itself.
- Skills are global only; project-scoped skills (project wins on a name clash) come later.
- Facts about the user (`user.md`), the background review loop, the curator and all UI are later steps.

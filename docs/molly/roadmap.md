# Molly roadmap

What is done, what is in progress, and what is left, in priority order. Updated 2026-12-05. PR numbers are in
`mollykitten/molly`; every PR listed as done is merged into `molly-base`.

Update this file when a PR lands or a priority changes. A session that picks up an item links its PR here.

## Done

### Foundation

- Fork of OpenCode, brand "Molly by kitten.software", English-first code and UI.
- Molly is the default agent; `base.md` sits under every agent; clean-room prompts (#9, #12).
- Command sandbox with a permission classifier and "Allow once" cards (#7). See `sandbox.md`.
- Independent judge for finished work (#3). See `judge.md`.

### Models

- Claude subscription through the `claude-agent` provider; the SDK reports its own entrypoint (#21, #22). See `claude-agent.md`.
- Explicit model routing and spend caps (#20). See `routing-and-spend.md`.
- Per-model profiles for open models (#18). See `model-profiles.md`.
- Settings → Models: one screen for which model does what (#25). See `models-settings.md`.

### Team and sessions

- Brain, roles and advisor (#8). See `team.md`.
- Sub-sessions started by the brain, nested in the sidebar (#39).
- Where a session runs: a new worktree per session, safe removal on archive; notifications and the Dock badge (#37). See `session-worktrees.md`.
- Environments: named setups like Claude Desktop presets, extra writable folders with their own worktree and branch, import from Claude (#41). See `environments.md`.
- Linked repos: read many, edit one (#19). See `linked-repos.md`.

### Self-improvement

- Learning loop, background review, memory stores, the Memory screen (#2, #15). See `self-improvement-plan.md`.

### Quiet UI

- Molly's own shell, measured against the mockups (#1, #10, #11, #28, #29). See `quiet-ui-plan.md`.
- Upstream UI deleted (#23, #24, #34). See `ui-cleanup.md`.
- Markdown in assistant replies, remote images as links (#33).
- Kanban and the automations inbox (#16). See `board.md`.
- Changes tab (diff, revert file or hunk) and a user terminal (#38). See `review-and-terminal.md`.
- Settings: Appearance, Models, Providers, Extensions, Shortcuts, Environments, Safety, Bench, About (#14, #34, #36). See `extensions.md`.
- Design steps 1–4: panel, `design_*` tools, the `design` agent, comments into the composer, Design mode (#6, #17).

### Setup and import

- First-run setup (#46: six steps, skippable, "Run setup again" in About) and the import of a Claude Code setup (CLAUDE.md, agents,
  skills of the user and of enabled plugins, MCP servers, presets) as copies in `$MOLLY_HOME`. See `claude-import.md`.
  Molly no longer reads `~/.claude` live under its own brand.

### Security and privacy

- Privacy defaults: no upstream ids, no trace headers, `User-Agent: molly/<version>` (#30, #34).
- Agent processes cannot reach Molly's server API: launch secret, sandbox port deny, Code Mode route allowlist (#40). See `security-boundary.md`.

### Release

- CI/CD for a signed and notarized DMG (#26). See `release.md`. Not signed yet: the Apple secrets are pending.
- Unsigned 0.2.0 and 0.3.0 built and checked.

## In progress

- Nothing. The 0.3.0 build passed its check (11 pass, 0 fail, 1 not observable: the system notification; report in
  `~/dev/molly-smoke/0.3.0/REPORT.md`). Unsigned DMG in `~/dev/molly-dist/0.3.0-dmg/`.

## Left

### P0: daily driver

1. **Permission modes exactly as in Claude Code** (user's decision, 2026-12-05). Four modes, picked per session in the
   composer like in Claude Code, with the default set in Settings → Safety:
   - **Manual** (default): asks according to the rules, as `ask` does today.
   - **Accept edits**: file edits inside the session's folders go through without asking; everything else as Manual.
   - **Auto**: a reviewer model answers what would otherwise ask the user, judged against what the user asked for in the
     conversation. Routine work in scope goes through; risky or out-of-scope actions (sending data to an unknown host,
     force push, publishing, dotfiles, a likely prompt injection) are refused with a reason; when unsure, it asks. Every
     decision is logged and shown in the chat.
   - **Bypass permissions**: no prompts at all.

   This replaces the Off / Ask / On selector on Settings → Safety. The sandbox stays built in under every mode, and the
   hard boundaries hold in every mode, Bypass included (`~/.ssh` and other never-readable paths, `$MOLLY_HOME`, the
   server port and route allowlist of #40). Roles with nobody to answer keep "deny instead of ask" internally. Security
   area: full review, as for #40.
2. Sub-sessions inherit the parent's environment. Today a child gets a worktree of the main folder only, not of the extra folders.
3. A week of real use next to Claude Desktop, then fix what gets in the way. Owner: the user.

### P1: sharing the DMG

4. Apple setup: Developer ID `.p12`, App Store Connect API key, environment `molly-release`, five secrets, then a signed release run. Owner: the user (sessions never handle key material).
5. Disable upstream's workflows in the fork; `triage-pr-standards` rewrites our PR descriptions. Needs the user's go-ahead.
6. The Rust CLI still keeps a persistent server password (left open in #40). Check whether it ships at all.

### P2: features

7. Design: versions (step 5), Share (step 6), clean-room rewrites of the skill's reference pages (format, view-state, print, diagrams, craft, questions, shaders, brand; see `packages/plugin-design/skill/TODO.md`), a Settings entry for sending comments automatically. Scheduled after the 0.3.0 check.
8. What went with upstream's UI and is not back: interface language, servers and SSH, session tabs, mobile layout.
9. Russian localization.
10. Environments: setup script, environment variables, network policy; SSH and cloud targets.
11. Self-improvement: system prompt amendments (the "v14 → v15" screen, left out of the first version on purpose) and a measurement that the loop helps.

### P3: measurement and debt

12. Terminal-Bench run (#27, open): about $3–8 for the full run. The user starts it in that session's chat.
13. Advisor ideas: a reviewer from another model family, handoff instead of compaction, a process tray, best-of-N.
14. The classifier blocks `.pem` writes in benchmark tasks; make it an "Allow once" card instead.
15. Small findings from the checks:
    - Playwright hangs when stopping workers and exits 1 after all tests pass.
    - The sandbox decision log does not record Deny.
    - `electron-crash.test.ts` fails on macOS 27 with Electron 44 (same on upstream).
    - The built-in browser panel was blank in a CDP screenshot.

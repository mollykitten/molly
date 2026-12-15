# Experimental flags in molly

Upstream turns experimental flags on in local and dev builds and leaves them off in releases (apart from `optInOnly` flags, which always need an explicit opt-in). A packaged molly would have none of them, so molly turns a chosen set on in every build.

The set lives in one place: `packages/schema/src/config/molly-flags.ts`, with a comment per flag. It is wired in by `FlagResolve.Defaults` in `packages/core/src/flag/resolve.ts`.

## On by default in every build

| Flag | What it gives |
| --- | --- |
| `sqlite_fts` | Full-text search over past sessions, and the session search and read tools. |
| `full_codemode` | Code Mode: one script calls several tools instead of one call per step. |
| `codemode_agents` | `agent()` and `llm()` inside Code Mode scripts, for fan-out to subagents. Needs `full_codemode`. |
| `compaction_jobs` | Subagents and running background jobs are listed in compaction checkpoints. |
| `artifacts` | Artifacts the agent produces for the user. |
| `idle_compaction` | A large context is compacted while its session sits idle, shortly before the prompt cache expires, so the next turn starts short. Off when `compaction.auto` or `compaction.background` is off. Timers do not survive a server restart. |

## Left to upstream's default

| Flag | Why |
| --- | --- |
| `project_overlay` | Reads a per-project overlay from the user's config directory. The packaged app now has its own (`~/.config/molly`), so it would not read an installed OpenCode's, but 0.1 keeps it off until the overlay itself is reviewed. |
| `home_memory` | molly builds its own self-learning. Upstream's shared global memory workspace would compete with it. It stays off in releases and can still be turned on with `experimental.home_memory`. |

Every other flag keeps upstream's default, except `opencode_api`: see below.

## Off in every build

| Flag | Why |
| --- | --- |
| `opencode_api` | Code Mode's `fetch("opencode:///api/...")` calls the server's API in-process with the server's own credential, so it bypasses the launch secret and the sandbox's port rule (see `security-boundary.md`). Upstream turns it on in local and dev builds. molly keeps it off there too, and only `OPENCODE_FLAGS=opencode_api` in the server's own environment turns it on: not `experimental.opencode_api`, not `all`, not `all_flags`. It stays unavailable in releases. The description the schema carries for the flag is upstream's and still says it is on by default in local and dev builds. |

## Not flags

- **`goal`**: the goal loop (`/goal`) is always registered. There is nothing to enable.
- **`automation`**: automations are on unless the top-level `automations` setting is `false`. There is no `experimental.automation` key.

## Precedence

Highest first:

1. `OPENCODE_FLAGS` (`key`, `-key`, `all`);
2. `experimental.<key>` from the highest-priority config document that sets `experimental`, then `all_flags`;
3. molly's defaults (the table above);
4. upstream's default: on for `local` and `dev` channels, off otherwise, and off for `optInOnly` flags.

So `experimental.sqlite_fts: false` or `OPENCODE_FLAGS=-sqlite_fts` still turns a molly default off. A user's own `experimental` block does not switch the rest of molly's set off, because molly's defaults sit below config rather than being a config document of their own.

`all_flags: true` and `OPENCODE_FLAGS=all` are not used for this on purpose: they would also enable `home_memory`.

The option descriptions in the config schema still say "defaults to on in local and dev builds and off in releases". For the flags in the table that is no longer true in molly. The schema text is left alone so the generated client and the Rust CLI do not need regenerating.

## Escape hatch

`MOLLY_FLAG_DEFAULTS=0` (or `false`, `off`, `no`) turns molly's defaults off and gives upstream's back. Upstream's own tests run with it set in `packages/core/script/test.ts`, because they assert the release defaults, so run them with `bun run test`, not a bare `bun test`, in `packages/core`. `experimental.all_flags: false` does not turn molly's defaults off: it only falls through.

Two things worth knowing about the set: `full_codemode` is described upstream as work in progress, and `sqlite_fts` builds a full-text index of every session in the database in the background and keeps it after the flag is turned off.

## Changing the set

Edit `releaseDefaults` in `packages/schema/src/config/molly-flags.ts`, with a one-line reason. A test (`packages/core/test/plugin/molly/flags.test.ts`) checks that every key exists, none is opt-in or local-only, and `home_memory` stays out.

## Checking a build

The server logs the flags that are on at startup:

```
molly flags on: artifacts, codemode_agents, compaction_jobs, full_codemode, idle_compaction, sqlite_fts
```

`GET /api/experimental/flag` reports only the flags clients adapt their UI to (today `full_codemode`).

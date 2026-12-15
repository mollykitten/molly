export * as MollyFlags from "./molly-flags.js"

import type { Key } from "./flag.js"

/**
 * molly's own flag defaults, in one place. Upstream turns experimental flags on only in local and dev builds, so a
 * packaged molly would have none of them. The flags here default to on in every build instead.
 *
 * They sit below everything else: `OPENCODE_FLAGS` and `experimental.<key>` (true or false) still win, and a flag listed
 * nowhere here keeps its upstream default. `all_flags` is not used on purpose, because it would also turn on
 * `home_memory`, which molly leaves off: molly builds its own self-learning instead.
 *
 * Two features users may expect here are not flags at all. The goal loop (`/goal`) is always registered, and
 * automations are on unless the top-level `automations` setting is false, so neither needs an entry.
 */
export const releaseDefaults = {
  sqlite_fts:
    "Full-text search over past sessions, and the session search and read tools the agent uses to recall earlier work.",
  full_codemode:
    "Code Mode, where the agent writes a short script that calls several tools instead of making one call per step.",
  codemode_agents:
    "agent() and llm() inside Code Mode scripts, so one script can fan work out to subagents and verify the results. Needs full_codemode.",
  compaction_jobs:
    "Keeps the list of subagents and running background jobs in compaction checkpoints, so long sessions do not lose track of them.",
  idle_compaction:
    "Compacts a large context while its session sits idle, so the next turn starts short without waiting for a summary.",
  artifacts: "Artifacts: pages and files the agent produces for the user, kept next to the session.",
} as const satisfies Partial<Record<Key, string>>

/** Flags molly decided to leave to upstream's default, with the reason. Kept so a reader does not have to guess. */
export const leftOff = {
  project_overlay:
    "Reads a per-project overlay from the user's config directory. Molly now has its own directories in the packaged app, so it would no longer read an installed OpenCode's, but 0.1 keeps it off until the overlay itself is reviewed.",
  home_memory: "molly builds its own self-learning; upstream's shared global memory workspace would compete with it.",
} as const satisfies Partial<Record<Key, string>>

const keys: ReadonlySet<string> = new Set(Object.keys(releaseDefaults))

/** Whether molly turns this flag on by default in every build. */
export const defaultOn = (key: Key): boolean => keys.has(key)

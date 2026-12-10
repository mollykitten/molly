export * as TeamGuard from "./guard.js"

import type { Rule } from "./roles.js"

/** The hidden agent that receives exactly the global permissions, so a role's own rules can be told apart from them. */
export const PROBE = "molly-team-probe"

const same = (a: readonly Rule[], b: readonly Rule[]) =>
  a.length === b.length && a.every((rule, index) => JSON.stringify(rule) === JSON.stringify(b[index]))

/**
 * Rebuilds a read-only role's rules after the config agent plugin has appended to them.
 *
 * The config plugin appends the global `permissions` to every agent, then the agent's own `agents.<role>.permissions`.
 * Last match wins, so a global `allow` would reopen what the role denies. This puts the role's rules back after the
 * global ones, and the global `deny` rules after those, so the user's own restrictions still apply, and keeps the
 * agent's own rules last: an explicit `agents.<role>.permissions` override is the user's deliberate choice.
 *
 * `global` is what the probe agent received. When the role's rules were changed by something else before config ran
 * (so they no longer start with `role`), the split is unknown and everything counts as global.
 */
export function harden(input: {
  readonly role: readonly Rule[]
  readonly current: readonly Rule[]
  readonly global: readonly Rule[]
}): { readonly permissions: readonly Rule[]; readonly explicit: readonly Rule[] } {
  const { role, current, global } = input
  const intact = same(current.slice(0, role.length), role)
  const rest = intact ? current.slice(role.length) : current
  const split = intact && same(rest.slice(0, global.length), global)
  const inherited = split ? rest.slice(0, global.length) : rest
  const explicit = split ? rest.slice(global.length) : []
  // The user's own denies, not the role's: re-appending a role's `* deny` after its allows would shut them again.
  const own = new Set(role.map((item) => JSON.stringify(item)))
  const denies = inherited.filter((rule) => rule.effect === "deny" && !own.has(JSON.stringify(rule)))
  return {
    permissions: [
      ...(intact ? role : []),
      ...inherited,
      ...role,
      ...denies,
      ...explicit,
    ],
    explicit,
  }
}

/**
 * Programs a read-only role runs whose flags can run another program (`rg --pre`, `find -exec`, `git --output` writes).
 * The role's deny rules see the words as written, so an argument that only becomes a word when the shell runs it
 * (`rg y "$x"`, `find . {-delete,}`, `rg x *` next to a file named `--pre=sh`) is refused for them outright.
 */
const EXPANSION_GUARDED = new Set(["rg", "find", "git"])

export const EXPANSION_REFUSAL =
  "A read-only role cannot pass an expansion to rg, find or git: it could turn into a flag that runs a program. Quote a glob ('*.ts') or write the argument out."

/** Whether a shell request's `metadata.expands` (the commands with an expanding argument) names a guarded program. */
export const expandsGuarded = (metadata: Record<string, unknown> | undefined) =>
  Array.isArray(metadata?.expands) && metadata.expands.some((name) => EXPANSION_GUARDED.has(name))

/** A session's inherited rules, cut down for a read-only role: only denies stay, because an allow or an ask could reopen what it denies. */
export const inherited = (rules: readonly Rule[]) => rules.filter((rule) => rule.effect === "deny")

export * as MollyForges from "./molly-forges.js"

import type { ForgeSpec } from "./molly-forge.js"
import { github } from "./molly-forge-github.js"
import { gitlab } from "./molly-forge-gitlab.js"

/**
 * The registry of forges. A new forge is a spec file and a line here; `Host` and the wire schemas follow from this list.
 * (The IO half has its own registry, `ForgeRegistry` in core.)
 */
export const SPECS = [github, gitlab] as const

export type Host = (typeof SPECS)[number]["id"]

/** The ids, in registry order, as the non-empty tuple the wire schemas want. */
// SAFETY: `SPECS` is a non-empty tuple and `Host` is the union of its ids.
export const HOSTS = SPECS.map((spec) => spec.id) as unknown as readonly [Host, ...Host[]]

/** Every spec, as the general type the code reads them through: nothing outside the spec files names a forge. */
export const ALL: readonly ForgeSpec[] = SPECS

const BY_ID = new Map<string, ForgeSpec>(ALL.map((item) => [item.id, item]))

export const spec = (host: Host): ForgeSpec => BY_ID.get(host)!

/** The forge whose public host this is (`github.com`, `gitlab.com`). */
export const ofPublicHost = (bare: string): Host | undefined => {
  const found = ALL.find((item) => item.publicHost === bare)

  return found ? (found.id as Host) : undefined
}

/** The hosts that need no entry and are always trusted. */
export const PUBLIC_HOSTS: readonly string[] = ALL.flatMap((item) => (item.publicHost ? [item.publicHost] : []))

/** The forge a host with no entry is read as: a name that says so, else the fallback. */
export const guess = (bare: string): Host => (ALL.find((item) => item.guess?.(bare))?.id as Host | undefined) ?? FALLBACK

/** The forge a host nobody configured is read as, and the one a window with no remote speaks in: exactly one spec has `fallback`. */
export const FALLBACK: Host = (ALL.find((item) => item.fallback) ?? ALL[0]!).id as Host

/** The public hosts and their forges (`github.com` is GitHub): always there, never in the person's list. */
export const PUBLIC: readonly { readonly hostname: string; readonly forge: Host }[] = ALL.flatMap((item) => (item.publicHost ? [{ hostname: item.publicHost, forge: item.id as Host }] : []))

import type { Action, Choice, Item, Kind, Report, Scan } from "./client"

/**
 * What the import screen shows and decides, with no window in it: how the items group into tabs, what is ticked and what
 * each ticked item will do, which items cannot be ticked, and the choices `apply` is sent. Nothing is ticked at first.
 */

export const TABS = ["instructions", "agent", "skill", "mcp"] as const satisfies readonly Kind[]

/** The presets tab is not a source of this RPC: it calls the environments import that already exists. */
export type Tab = (typeof TABS)[number] | "presets"

export const ALL_TABS: readonly Tab[] = [...TABS, "presets"]

/** The order the user reads in: a project's servers after the global ones, everything else by name. */
export function itemsOf(scan: Scan | undefined, kind: Kind): Item[] {
  if (!scan) return []

  const rank = (item: Item) => (item.project ? 1 : 0)

  return scan.items
    .filter((item) => item.kind === kind)
    .toSorted((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
}

/** An item that is already in Molly as it is, or that cannot be imported, has nothing to tick. */
export function tickable(item: Item): boolean {
  return item.blocked === undefined && item.conflict !== "same"
}

/** A conflict is something the user decides; no conflict (or an earlier import of this item) is just "import". */
export function needsDecision(item: Item): boolean {
  return item.conflict === "exists" || item.conflict === "builtin" || item.conflict === "changed"
}

/** Whether "replace" is offered: not for a built-in agent, whose rules are Molly's. */
export const canReplace = (item: Item) => !(item.kind === "agent" && item.conflict === "builtin")

/** What a ticked item does unless the user says otherwise: a new one is imported, a changed import is replaced, anything else waits for a choice (`keep-both` is the safe one). */
export function defaultAction(item: Item): Action {
  if (item.conflict === "changed") return "replace"
  if (needsDecision(item)) return "keep-both"

  return "import"
}

export type Selection = {
  /** key → what to do. A key that is not here is not ticked. */
  readonly picked: Readonly<Record<string, Action>>
}

export const NOTHING: Selection = Object.freeze({ picked: Object.freeze({}) })

export function toggle(selection: Selection, item: Item): Selection {
  if (!tickable(item)) return selection

  const { [item.key]: was, ...rest } = selection.picked

  return { picked: was ? rest : { ...rest, [item.key]: defaultAction(item) } }
}

export function setAction(selection: Selection, item: Item, action: Action): Selection {
  if (!tickable(item) || !(item.key in selection.picked)) return selection

  // "import" is for an item that has nothing in the way; where something is, it is replace or keep both.
  if (action === "import" && needsDecision(item)) return selection

  // A built-in agent is never replaced by an import: it comes in beside it.
  if (action === "replace" && !canReplace(item)) return selection

  return { picked: { ...selection.picked, [item.key]: action } }
}

/** Ticks every item of the list that can be ticked, or none when all of them already are. */
export function toggleAll(selection: Selection, items: readonly Item[]): Selection {
  const list = items.filter(tickable)
  const all = list.length > 0 && list.every((item) => item.key in selection.picked)
  const next = { ...selection.picked }

  for (const item of list) {
    if (all) delete next[item.key]
    else if (!(item.key in next)) next[item.key] = defaultAction(item)
  }

  return { picked: next }
}

/** Something Molly does not have yet: nothing in its way, so ticking it cannot make a duplicate. */
export const isNew = (item: Item) => tickable(item) && item.conflict === "none"

/** Ticks only what is new in the list, or unticks those when all of them already are. Anything else the user ticked stays as it was. */
export function toggleNew(selection: Selection, items: readonly Item[]): Selection {
  const list = items.filter(isNew)
  const all = list.length > 0 && list.every((item) => item.key in selection.picked)
  const next = { ...selection.picked }

  for (const item of list) {
    if (all) delete next[item.key]
    else if (!(item.key in next)) next[item.key] = "import"
  }

  return { picked: next }
}

/** What one click does to every item that waits for a decision for the same reason (all the built-in ones, say). */
export type Bulk = "replace" | "keep-both" | "skip"

/** The items of the list that wait for a decision, grouped by why: Exists in Molly, Built in to Molly, Changed since the import. */
export function undecided(items: readonly Item[]): { readonly conflict: "exists" | "builtin" | "changed"; readonly items: Item[] }[] {
  return (["builtin", "exists", "changed"] as const).flatMap((conflict) => {
    const group = items.filter((item) => tickable(item) && item.conflict === conflict)

    return group.length > 0 ? [{ conflict, items: group }] : []
  })
}

/** Replace all, Keep both for all, Skip all on one group: skip unticks them, the others tick them with that answer (replace skips what cannot be replaced). */
export function setGroup(selection: Selection, group: readonly Item[], action: Bulk): Selection {
  const next = { ...selection.picked }

  for (const item of group) {
    if (!tickable(item)) continue

    if (action === "skip") delete next[item.key]
    else if (action === "keep-both" || canReplace(item)) next[item.key] = action
  }

  return { picked: next }
}

/** A selection that only holds items still in the scan (a scan again may have dropped or blocked some). */
export function reconcile(selection: Selection, scan: Scan): Selection {
  const byKey = new Map(scan.items.map((item) => [item.key, item] as const))
  const picked: Record<string, Action> = {}

  for (const [key, action] of Object.entries(selection.picked)) {
    const item = byKey.get(key)

    if (item && tickable(item)) picked[key] = (action === "import" && needsDecision(item)) || (action === "replace" && !canReplace(item)) ? defaultAction(item) : action
  }

  return { picked }
}

export const count = (selection: Selection) => Object.keys(selection.picked).length

export function countIn(selection: Selection, items: readonly Item[]) {
  return items.filter((item) => item.key in selection.picked).length
}

/** What `apply` is sent: each ticked item with the hash the screen showed. */
export function choicesOf(selection: Selection, scan: Scan | undefined): Choice[] {
  if (!scan) return []

  return scan.items.flatMap((item) => {
    const action = selection.picked[item.key]

    return action && tickable(item) ? [{ key: item.key, hash: item.hash, action }] : []
  })
}

/** The words of an item's state, as a key of the translations. */
export const conflictKey = (item: Item) =>
  item.blocked !== undefined ? "blocked" : item.conflict === "none" ? undefined : item.conflict

export type Summary = {
  readonly imported: number
  readonly skipped: number
  readonly byKind: Readonly<Record<Kind, number>>
}

export function summarize(report: Report): Summary {
  const byKind: Record<Kind, number> = { instructions: 0, agent: 0, skill: 0, mcp: 0 }

  for (const done of report.imported) byKind[done.kind] += 1

  return { imported: report.imported.length, skipped: report.skipped.length, byKind }
}

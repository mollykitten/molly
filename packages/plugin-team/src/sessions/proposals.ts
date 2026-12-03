export * as SubsessionProposals from "./proposals.js"

import type { Context } from "./link.js"
import type { Proposal } from "./rpc.js"

/** A proposal that nobody answers goes away after a week. */
export const TTL = 7 * 24 * 60 * 60 * 1000

export const recordKey = (id: string) => `proposal:${id}`
export const parentPrefix = (parentID: string) => `proposal-of:${parentID}:`
export const indexKey = (parentID: string, id: string) => `${parentPrefix(parentID)}${id}`

export interface Spec {
  readonly title: string
  readonly name: string
  readonly prompt: string
  readonly background?: string
  readonly context: Context
  readonly model?: string
  readonly worktree: boolean
}

/** What storage keeps for one proposal: the card's data and the whole spec to start from. */
export interface Record extends Proposal {
  readonly spec: Spec
}

export function make(input: { readonly id: string; readonly parentID: string; readonly spec: Spec; readonly now: number }): Record {
  return {
    id: input.id,
    parentID: input.parentID,
    title: input.spec.title,
    name: input.spec.name,
    prompt: input.spec.prompt,
    worktree: input.spec.worktree,
    context: input.spec.context,
    model: input.spec.model ?? null,
    created: input.now,
    expires: input.now + TTL,
    spec: input.spec,
  }
}

export const expired = (record: { readonly expires: number }, now: number) => record.expires <= now

/** A stored value as a record, or undefined when it is not one. */
export function decode(value: unknown): Record | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const record = value as { [key: string]: unknown }
  const spec = record.spec as { [key: string]: unknown } | undefined
  if (
    typeof record.id !== "string" ||
    typeof record.parentID !== "string" ||
    typeof record.expires !== "number" ||
    typeof record.created !== "number" ||
    typeof spec !== "object" ||
    spec === null ||
    typeof spec.name !== "string" ||
    typeof spec.prompt !== "string" ||
    typeof spec.title !== "string"
  )
    return undefined
  return value as Record
}

/** The card's data without the spec: what the RPC returns. */
export function card({ spec: _spec, ...proposal }: Record): Proposal {
  return proposal
}

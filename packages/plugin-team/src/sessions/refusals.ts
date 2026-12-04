export * as SubsessionRefusals from "./refusals.js"

/**
 * Which permission replies are the user's own "no". A refusal is remembered across the family of linked sessions, so it
 * must come from a request the user answered and from nothing else: the requests that fall with it (core rejects the rest
 * of a batch when one is refused) and the ones dropped when the server closes are not answers.
 */

export interface Entry {
  readonly sessionID: string
  readonly action: string
  readonly resources: readonly string[]
  /** The message whose tool calls asked: the requests of one batch share it, and one refusal ends them all. */
  readonly messageID?: string
}

interface Held extends Entry {
  readonly at: number
}

export interface Tracker {
  /** A request went to the user. */
  readonly asked: (id: string, entry: Entry, now: number) => void
  /**
   * A request was answered. Gives back what was refused when this is the user's own refusal, or what was approved
   * (an approval lifts a refusal remembered for the same thing), and nothing for a request that fell with another, one
   * that was never seen, or any reply while the server is closing.
   */
  readonly replied: (id: string, reply: string, closing: boolean) => { readonly kind: "refused" | "approved"; readonly entry: Entry } | undefined
  readonly size: () => number
}

/** How long a request may sit unanswered before the tracker lets it go. */
export const TTL = 60 * 60 * 1000
/** The most requests it keeps; the oldest go first. */
export const MAX = 500

export function make(options: { readonly ttl?: number; readonly max?: number } = {}): Tracker {
  const ttl = options.ttl ?? TTL
  const max = options.max ?? MAX
  const open = new Map<string, Held>()
  // Requests that will be rejected because their batch-mate was: their reply is not an answer.
  const fallen = new Set<string>()

  const drop = (id: string) => {
    open.delete(id)
    fallen.delete(id)
  }

  return {
    asked: (id, entry, now) => {
      for (const [other, held] of open) if (now - held.at >= ttl) drop(other)
      while (open.size >= max) {
        const oldest = open.keys().next().value
        if (oldest === undefined) break
        drop(oldest)
      }
      open.set(id, { ...entry, at: now })
    },
    replied: (id, reply, closing) => {
      const entry = open.get(id)
      const cascaded = fallen.delete(id)
      open.delete(id)
      if (closing || cascaded || entry === undefined) return undefined
      if (reply !== "reject") return { kind: "approved", entry }
      // The reply that began the refusal comes first; the rest of its batch follows it.
      for (const [other, held] of open) if (held.sessionID === entry.sessionID && held.messageID === entry.messageID) fallen.add(other)
      return { kind: "refused", entry }
    },
    size: () => open.size,
  }
}

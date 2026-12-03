export * as Auto from "./auto.js"

/**
 * The bookkeeping of the background review (step 3 of the plan): when a review is due, which sessions never trigger
 * one, and the queue of jobs. Nothing here touches a model or the disk; the plugin runs the jobs.
 */

/** Sessions remembered at most, so a long-running server does not grow a counter for every session it ever saw. */
export const TRACKED = 200
export const MAX_QUEUE = 8

/** What one review is for: a due fact counter asks for facts, a due skill counter for skills. */
export type Job = { readonly sessionID: string; readonly facts: boolean; readonly skills: boolean }

export type Limits = { readonly facts: number; readonly skills: number }

const bounded = <V>(map: Map<string, V>, key: string, value: V) => {
  map.delete(key)
  map.set(key, value)
  if (map.size > TRACKED) map.delete(map.keys().next().value!)
}

/**
 * Two counters per session, as in Hermes: the user's turns since the last fact review and the tool iterations since the
 * last skill review. They only count; `due` compares and `take` resets what a job covers.
 */
export class Counters {
  readonly #turns = new Map<string, number>()
  readonly #tools = new Map<string, number>()

  turn(sessionID: string) {
    bounded(this.#turns, sessionID, (this.#turns.get(sessionID) ?? 0) + 1)
  }

  tool(sessionID: string) {
    bounded(this.#tools, sessionID, (this.#tools.get(sessionID) ?? 0) + 1)
  }

  counts(sessionID: string) {
    return { turns: this.#turns.get(sessionID) ?? 0, tools: this.#tools.get(sessionID) ?? 0 }
  }

  due(sessionID: string, limits: Limits): Job | undefined {
    const { turns, tools } = this.counts(sessionID)
    const facts = turns >= limits.facts
    const skills = tools >= limits.skills
    return facts || skills ? { sessionID, facts, skills } : undefined
  }

  /** Starts counting again for the kinds a job covers. */
  take(job: Job) {
    if (job.facts) this.#turns.set(job.sessionID, 0)
    if (job.skills) this.#tools.set(job.sessionID, 0)
  }

  /** A review that did not finish (a live prompt interrupted it) is due again at the next idle. */
  restore(job: Job, limits: Limits) {
    if (job.facts) bounded(this.#turns, job.sessionID, limits.facts)
    if (job.skills) bounded(this.#tools, job.sessionID, limits.skills)
  }

  forget(sessionID: string) {
    this.#turns.delete(sessionID)
    this.#tools.delete(sessionID)
  }
}

/**
 * A prompt that an automation delivered (its metadata names the automation, or marks it unattended) starts an
 * unattended run, not a conversation with the user, so the session never learns.
 */
export function unattended(metadata: Readonly<Record<string, unknown>> | undefined) {
  return Boolean(metadata && ("automation" in metadata || metadata.unattended === true))
}

/** Jobs waiting for the worker: one per session (kinds merge), the oldest dropped when too many pile up. */
export class Queue {
  readonly #jobs: Job[] = []

  push(job: Job) {
    const at = this.#jobs.findIndex((item) => item.sessionID === job.sessionID)
    if (at >= 0) {
      const old = this.#jobs[at]!
      this.#jobs[at] = { sessionID: job.sessionID, facts: old.facts || job.facts, skills: old.skills || job.skills }
      return
    }
    this.#jobs.push(job)
    if (this.#jobs.length > MAX_QUEUE) this.#jobs.shift()
  }

  shift() {
    return this.#jobs.shift()
  }

  clear() {
    this.#jobs.length = 0
  }

  get size() {
    return this.#jobs.length
  }
}

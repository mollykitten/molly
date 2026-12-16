import { createMemo, createSignal, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { Learn } from "@molly/plugin-learn/rpc"
import { memoryFactKey, memoryModel, type MemoryActions, type MemoryUi } from "./map"
import type { MemoryModel } from "./model"
import type { MemoryText } from "./strings"

/** Folds a burst of learner events (a review writes several things) into one read. */
const REFRESH_MS = 250

type CallOptions = { location?: { directory: string } }

/**
 * The learner's RPC (`molly.learn`) as the screen uses it: the promise client's `rpc(Learn.Definition)` fits it. A
 * failed call rejects with `{ type, message }`; a refusal has the type `refused`.
 */
export type MemoryRpc = {
  overview: (input: Record<string, never>, options?: CallOptions) => Promise<Learn.Overview>
  decide: (input: { id: string; decision: Learn.Decision }, options?: CallOptions) => Promise<object>
  undo: (input: { entry: string }, options?: CallOptions) => Promise<object>
  edit: (input: { id: string; content: string }, options?: CallOptions) => Promise<object>
  skill: (input: { name: string; projectKey?: string }, options?: CallOptions) => Promise<{ content: string }>
  saveSkill: (input: { name: string; projectKey?: string; content: string }, options?: CallOptions) => Promise<object>
  flag: (input: { name: string; projectKey?: string; flag: "pinned" | "locked"; value: boolean }, options?: CallOptions) => Promise<object>
  dismiss: (input: { name: string; projectKey?: string }, options?: CallOptions) => Promise<object>
  unarchive: (input: { name: string; projectKey?: string }, options?: CallOptions) => Promise<object>
  saveFact: (
    input: { store: Learn.Store; projectKey?: string; old: string; text: string },
    options?: CallOptions,
  ) => Promise<object>
  removeFact: (input: { store: Learn.Store; projectKey?: string; text: string }, options?: CallOptions) => Promise<object>
  restore: (input: { snapshot: string }, options?: CallOptions) => Promise<object>
  configure: (
    input: { enabled?: boolean; auto?: boolean; reviewModel?: string; dailyTokens?: number },
    options?: CallOptions,
  ) => Promise<object>
  events: { on: (name: "changed", handler: () => void) => () => void }
}

/** The server's client, as far as the screen needs it: the promise client fits. */
export type MemoryClient = { rpc: (definition: typeof Learn.Definition) => MemoryRpc }

type Failure = { message?: string } | undefined

const reason = (error: Failure, fallback: string) => error?.message || fallback

const unit = (suffix: string) => (suffix === "k" ? 1_000 : suffix === "m" ? 1_000_000 : 1)

/** "200000", "200k" or "1.5m" as a token count; undefined when it is none. */
export function parseTokens(value: string) {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([km]?)\s*$/i.exec(value)

  if (!match) return undefined

  const count = Math.round(Number(match[1]) * unit((match[2] ?? "").toLowerCase()))

  return count > 0 ? count : undefined
}

/** The screen's key of a skill (see `skillKey`) as the RPC names it. */
function skillRef(key: string) {
  const at = key.indexOf("/")

  return at < 0 ? { name: key } : { projectKey: key.slice(0, at), name: key.slice(at + 1) }
}

/** Where a fact lives, as the RPC names it: the store and, for a project's, its key. */
type FactPlace = { store: Learn.Store; projectKey?: string }

function placeOf(fact: Learn.FactRow) {
  const place: FactPlace = { store: fact.store }

  if (fact.projectKey) place.projectKey = fact.projectKey

  return place
}

/**
 * Reads the learner's overview, follows its `changed` event (debounced, so an open editor and the scroll position
 * stay as they are), and runs the screen's actions through the RPC. A refusal (a locked skill, a candidate that went
 * stale) is kept as one line next to the action that caused it. Call it under a component: it unsubscribes when the
 * owner is disposed.
 *
 * @param input.client The client of the server the learner runs on.
 * @param input.directory The folder to ask from, when the window knows one.
 * @param input.text The screen's language.
 * @param input.now The clock, for the time labels; the system clock by default.
 */
export function createMemoryController(input: {
  client: MemoryClient
  directory?: string
  text: () => MemoryText
  now?: () => number
}) {
  // Read again on every call: a server that restarts or signs in again gets a new client.
  const rpc = () => input.client.rpc(Learn.Definition)
  const call: CallOptions | undefined = input.directory ? { location: { directory: input.directory } } : undefined

  const [overview, setOverview] = createSignal<Learn.Overview>()
  const [status, setStatus] = createSignal<"loading" | "unavailable" | "ready">("loading")
  const [ui, setUi] = createStore<MemoryUi>({ tab: "skills", filter: "all", snapshots: false, errors: {} })

  // The newest read wins: a slow answer to an older read is dropped.
  let generation = 0

  const refresh = () => {
    generation += 1
    const mine = generation

    void rpc().overview({}, call).then(
      (next) => {
        if (mine !== generation) return
        setOverview(next)
        setStatus("ready")
      },
      () => {
        if (mine !== generation) return
        setStatus(overview() ? "ready" : "unavailable")
      },
    )
  }

  // A timer of its own: the debounce of the scheduler package does nothing outside a browser build, where the tests run.
  let pending: ReturnType<typeof setTimeout> | undefined

  const stop = rpc().events.on("changed", () => {
    clearTimeout(pending)
    pending = setTimeout(refresh, REFRESH_MS)
  })

  onCleanup(() => {
    stop()
    clearTimeout(pending)
  })

  refresh()

  const setError = (place: string, message: string | undefined) =>
    setUi("errors", (errors) => {
      const next = { ...errors }

      if (message === undefined) delete next[place]
      else next[place] = message

      return next
    })

  const fail = () => input.text().t("quiet.memory.failed")

  /** Runs one action: a refusal becomes the line at `place`, success clears it, and either way the overview is read again. */
  const run = (place: string, work: () => Promise<object>, done?: () => void) =>
    void work().then(
      () => {
        setError(place, undefined)
        done?.()
        refresh()
      },
      (error: Failure) => {
        setError(place, reason(error, fail()))
        refresh()
      },
    )

  const actions: MemoryActions = {
    tab: (tab) => setUi("tab", tab),
    filter: (filter) => setUi("filter", filter),
    decide: (id, decision) =>
      run(
        `card:${id}`,
        () => rpc().decide({ id, decision }, call),
        () => {
          if (ui.card?.id === id) setUi("card", undefined)
        },
      ),
    openCard: (id, content) => {
      setError(`card:${id}`, undefined)
      setUi("card", { id, value: content })
    },
    inputCard: (value) => setUi("card", (card) => (card ? { ...card, value } : card)),
    saveCard: () => {
      const card = ui.card

      if (!card) return

      // Saving changes the staged text and re-checks it; it does not approve.
      run(
        `card:${card.id}`,
        () => rpc().edit({ id: card.id, content: card.value }, call),
        () => setUi("card", undefined),
      )
    },
    closeCard: () => setUi("card", undefined),
    openSkill: (name, mode) => {
      setError(`skill:${name}`, undefined)
      setUi("skill", { name, mode })

      void rpc().skill(skillRef(name), call).then(
        ({ content }) => {
          if (ui.skill?.name === name) setUi("skill", { name, mode, value: content })
        },
        (error: Failure) => {
          if (ui.skill?.name !== name) return
          setUi("skill", undefined)
          setError(`skill:${name}`, reason(error, fail()))
        },
      )
    },
    inputSkill: (value) => setUi("skill", (skill) => (skill ? { ...skill, value } : skill)),
    saveSkill: () => {
      const skill = ui.skill

      if (skill?.value === undefined) return

      const content = skill.value

      run(
        `skill:${skill.name}`,
        () => rpc().saveSkill({ ...skillRef(skill.name), content }, call),
        () => setUi("skill", undefined),
      )
    },
    closeSkill: () => setUi("skill", undefined),
    flag: (name, flag, value) => run(`skill:${name}`, () => rpc().flag({ ...skillRef(name), flag, value }, call)),
    undo: (entry, place) => run(place, () => rpc().undo({ entry }, call)),
    dismiss: (name) => run(`skill:${name}`, () => rpc().dismiss(skillRef(name), call)),
    unarchive: (name) => run(`skill:${name}`, () => rpc().unarchive(skillRef(name), call)),
    openFact: (key, text) => {
      setError(`fact:${key}`, undefined)
      setUi("fact", { key, value: text })
    },
    inputFact: (value) => setUi("fact", (fact) => (fact ? { ...fact, value } : fact)),
    saveFact: (fact) => {
      const edit = ui.fact

      if (!edit) return

      run(
        `fact:${edit.key}`,
        () =>
          rpc().saveFact({ ...placeOf(fact), old: fact.text, text: edit.value }, call),
        () => setUi("fact", undefined),
      )
    },
    closeFact: () => setUi("fact", undefined),
    removeFact: (fact) =>
      run(`fact:${memoryFactKey(fact)}`, () => rpc().removeFact({ ...placeOf(fact), text: fact.text }, call)),
    snapshots: () => setUi("snapshots", (open) => !open),
    restore: (snapshot) =>
      run(
        "snapshots",
        () => rpc().restore({ snapshot }, call),
        () => setUi("snapshots", false),
      ),
    openSettings: (settings) => {
      setError("settings", undefined)
      setUi("settings", { model: settings.model ?? "", cap: String(settings.dailyTokens), auto: settings.auto, enabled: settings.enabled })
    },
    inputSettings: (patch) => setUi("settings", (settings) => (settings ? { ...settings, ...patch } : settings)),
    saveSettings: () => {
      const settings = ui.settings

      if (!settings) return

      const dailyTokens = parseTokens(settings.cap)

      if (dailyTokens === undefined) return setError("settings", fail())

      run(
        "settings",
        () =>
          rpc().configure(
            { enabled: settings.enabled, auto: settings.auto, reviewModel: settings.model.trim(), dailyTokens },
            call,
          ),
        () => setUi("settings", undefined),
      )
    },
    closeSettings: () => setUi("settings", undefined),
  }

  const model = createMemo<MemoryModel>(() =>
    memoryModel({ overview: overview(), status: status(), ui, actions, text: input.text(), now: (input.now ?? Date.now)() }),
  )

  return { model, overview, status, ui, actions, refresh }
}

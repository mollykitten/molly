export * as BoardStore from "./board-store.js"

import { MollyBoard } from "@opencode/schema/molly-board"
import { Option, Schema } from "effect"

/** How many dismissed (or evicted) keys are remembered, so an automation that reports again does not bring them back. */
export const MAX_SEEN = 500
/** How many inbox items are kept. Older ones are dropped, and their keys remembered. */
export const MAX_INBOX = 200

export interface State {
  /** Newest first. */
  readonly ideas: ReadonlyArray<MollyBoard.Idea>
  /** Newest first. */
  readonly inbox: ReadonlyArray<MollyBoard.InboxItem>
  /** Keys of inbox items that were dismissed or dropped, oldest first. */
  readonly seen: ReadonlyArray<string>
}

export const emptyState: State = { ideas: [], inbox: [], seen: [] }

/**
 * Every function returns the state it was given, by reference, when nothing changed, so a caller can tell a no-op from
 * a write without comparing contents.
 */
export interface Created<A> {
  readonly state: State
  readonly value: A
}

export interface Context {
  /** Makes a new id. */
  readonly newId: () => string
  /** Epoch milliseconds. */
  readonly now: number
}

const remember = (seen: ReadonlyArray<string>, keys: ReadonlyArray<string>): ReadonlyArray<string> => {
  const fresh = keys.filter((key, index) => !seen.includes(key) && keys.indexOf(key) === index)
  return fresh.length === 0 ? seen : [...seen, ...fresh].slice(-MAX_SEEN)
}

export function addIdea(state: State, input: MollyBoard.IdeaInput, context: Context): Created<MollyBoard.Idea> {
  const idea: MollyBoard.Idea = {
    id: context.newId(),
    title: input.title,
    project: input.project,
    ...(input.directory === undefined ? {} : { directory: input.directory }),
    created: context.now,
  }
  return { state: { ...state, ideas: [idea, ...state.ideas] }, value: idea }
}

export function removeIdea(state: State, id: string): Created<boolean> {
  if (!state.ideas.some((idea) => idea.id === id)) return { state, value: false }
  return { state: { ...state, ideas: state.ideas.filter((idea) => idea.id !== id) }, value: true }
}

/** Null, and no change, when the key is stored or was seen before. */
export function addInbox(
  state: State,
  input: MollyBoard.InboxInput,
  context: Context,
): Created<MollyBoard.InboxItem | null> {
  if (state.seen.includes(input.key) || state.inbox.some((item) => item.key === input.key))
    return { state, value: null }
  const item: MollyBoard.InboxItem = {
    id: context.newId(),
    key: input.key,
    title: input.title,
    source: input.source,
    project: input.project,
    body: input.body,
    time: input.time ?? context.now,
    read: false,
  }
  // Newest first by the item's own time; an equal time keeps the later arrival on top.
  const ordered = [item, ...state.inbox].sort((a, b) => b.time - a.time)
  const kept = ordered.slice(0, MAX_INBOX)
  const dropped = ordered.slice(MAX_INBOX).map((entry) => entry.key)
  return { state: { ...state, inbox: kept, seen: remember(state.seen, dropped) }, value: kept.includes(item) ? item : null }
}

export function markRead(state: State, id: string): Created<boolean> {
  const found = state.inbox.find((item) => item.id === id)
  if (!found) return { state, value: false }
  if (found.read) return { state, value: true }
  return {
    state: { ...state, inbox: state.inbox.map((item) => (item.id === id ? { ...item, read: true } : item)) },
    value: true,
  }
}

export function dismiss(state: State, id: string): Created<boolean> {
  const found = state.inbox.find((item) => item.id === id)
  if (!found) return { state, value: false }
  return {
    state: { ...state, inbox: state.inbox.filter((item) => item.id !== id), seen: remember(state.seen, [found.key]) },
    value: true,
  }
}

export function dismissAll(state: State): Created<number> {
  if (state.inbox.length === 0) return { state, value: 0 }
  return {
    state: { ...state, inbox: [], seen: remember(state.seen, state.inbox.map((item) => item.key).reverse()) },
    value: state.inbox.length,
  }
}

const decodeIdea = Schema.decodeUnknownOption(MollyBoard.Idea)
const decodeItem = Schema.decodeUnknownOption(MollyBoard.InboxItem)

const items = <A>(value: unknown, decode: (item: unknown) => Option.Option<A>): ReadonlyArray<A> =>
  Array.isArray(value) ? value.flatMap((item) => Option.toArray(decode(item))) : []

/**
 * The state a file holds. A file that is not JSON, or not an object, is the empty state; in a file from an older or
 * newer version, the entries that still decode are kept. Never throws.
 */
export function decodeState(text: string | undefined): State {
  if (text === undefined) return emptyState
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return emptyState
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return emptyState
  const record = raw as Record<string, unknown>
  return {
    ideas: items(record.ideas, decodeIdea),
    inbox: items(record.inbox, decodeItem),
    seen: Array.isArray(record.seen)
      ? record.seen.filter((key): key is string => typeof key === "string").slice(-MAX_SEEN)
      : [],
  }
}

export function encodeState(state: State): string {
  return JSON.stringify({ version: 1, ...state }, null, 2) + "\n"
}

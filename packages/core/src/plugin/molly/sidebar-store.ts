export * as SidebarStore from "./sidebar-store.js"

import { MollySidebar } from "@opencode/schema/molly-sidebar"
import { Option, Schema } from "effect"

/** Pinned and manually unread sessions the file remembers. The oldest go first, so a file never grows without bound. */
export const MAX_MARKED = 2000
/** Sessions placed in sections. Same reason. */
export const MAX_PLACED = 5000

export type State = MollySidebar.State

export const emptyState: State = { sections: [], placement: {}, pinned: [], unread: [] }

/**
 * Every function returns the state it was given, by reference, when nothing changed, so a caller can tell a no-op from
 * a write without comparing contents.
 */
export interface Created<A> {
  readonly state: State
  readonly value: A
}

const has = (record: Readonly<Record<string, string>>, key: string) => Object.hasOwn(record, key)

const unique = (ids: ReadonlyArray<string>) => ids.filter((id, index) => ids.indexOf(id) === index)

export function createSection(state: State, name: string, id: string): Created<MollySidebar.Section | undefined> {
  if (state.sections.length >= MollySidebar.MAX_SECTIONS) return { state, value: undefined }
  const section: MollySidebar.Section = { id, name: name.trim(), collapsed: false }
  return { state: { ...state, sections: [...state.sections, section] }, value: section }
}

export function renameSection(state: State, id: string, name: string): Created<boolean> {
  const index = state.sections.findIndex((section) => section.id === id)
  const trimmed = name.trim()
  if (index < 0 || trimmed === "") return { state, value: false }
  if (state.sections[index]!.name === trimmed) return { state, value: true }
  return { state: { ...state, sections: state.sections.map((section, i) => (i === index ? { ...section, name: trimmed } : section)) }, value: true }
}

export function collapseSection(state: State, id: string, collapsed: boolean): Created<boolean> {
  const section = state.sections.find((item) => item.id === id)
  if (!section) return { state, value: false }
  if (section.collapsed === collapsed) return { state, value: true }
  return { state: { ...state, sections: state.sections.map((item) => (item.id === id ? { ...item, collapsed } : item)) }, value: true }
}

export function removeSection(state: State, id: string): Created<boolean> {
  if (!state.sections.some((section) => section.id === id)) return { state, value: false }
  const placement = Object.fromEntries(Object.entries(state.placement).filter(([, section]) => section !== id))
  return { state: { ...state, sections: state.sections.filter((section) => section.id !== id), placement }, value: true }
}

export function reorderSections(state: State, ids: ReadonlyArray<string>): State {
  const byId = new Map(state.sections.map((section) => [section.id, section] as const))
  const listed = unique(ids).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
  const rest = state.sections.filter((section) => !listed.includes(section))
  const sections = [...listed, ...rest]
  return sections.every((section, index) => section === state.sections[index]) ? state : { ...state, sections }
}

/** False, and no change, when the section does not exist. A null section takes the sessions out of every section. */
export function move(state: State, sessionIDs: ReadonlyArray<string>, sectionID: string | null): Created<boolean> {
  if (sectionID !== null && !state.sections.some((section) => section.id === sectionID)) return { state, value: false }
  const ids = unique(sessionIDs)
  const changed = ids.filter((id) => (sectionID === null ? has(state.placement, id) : state.placement[id] !== sectionID || !has(state.placement, id)))
  if (changed.length === 0) return { state, value: true }
  const placement: Record<string, string> =
    sectionID === null
      ? Object.fromEntries(Object.entries(state.placement).filter(([id]) => !changed.includes(id)))
      : { ...Object.fromEntries(Object.entries(state.placement).filter(([id]) => !changed.includes(id))), ...Object.fromEntries(changed.map((id) => [id, sectionID])) }
  const entries = Object.entries(placement)
  // The newest placements are the ones to keep when the file is full.
  return { state: { ...state, placement: entries.length > MAX_PLACED ? Object.fromEntries(entries.slice(-MAX_PLACED)) : placement }, value: true }
}

/** Newest pin first. Pinning a pinned session moves nothing; unpinning one that is not pinned changes nothing. */
export function pin(state: State, sessionIDs: ReadonlyArray<string>, pinned: boolean): State {
  const ids = unique(sessionIDs)
  if (pinned) {
    const fresh = ids.filter((id) => !state.pinned.includes(id))
    return fresh.length === 0 ? state : { ...state, pinned: [...fresh, ...state.pinned].slice(0, MAX_MARKED) }
  }
  if (!ids.some((id) => state.pinned.includes(id))) return state
  return { ...state, pinned: state.pinned.filter((id) => !ids.includes(id)) }
}

export function setUnread(state: State, sessionIDs: ReadonlyArray<string>, unread: boolean): State {
  const ids = unique(sessionIDs)
  if (unread) {
    const fresh = ids.filter((id) => !state.unread.includes(id))
    return fresh.length === 0 ? state : { ...state, unread: [...fresh, ...state.unread].slice(0, MAX_MARKED) }
  }
  if (!ids.some((id) => state.unread.includes(id))) return state
  return { ...state, unread: state.unread.filter((id) => !ids.includes(id)) }
}

/** A session that is deleted leaves no trace. */
export function forget(state: State, sessionIDs: ReadonlyArray<string>): State {
  const ids = new Set(sessionIDs)
  const placed = Object.keys(state.placement).some((id) => ids.has(id))
  const pinned = state.pinned.some((id) => ids.has(id))
  const unread = state.unread.some((id) => ids.has(id))
  if (!placed && !pinned && !unread) return state
  return {
    ...state,
    placement: placed ? Object.fromEntries(Object.entries(state.placement).filter(([id]) => !ids.has(id))) : state.placement,
    pinned: pinned ? state.pinned.filter((id) => !ids.has(id)) : state.pinned,
    unread: unread ? state.unread.filter((id) => !ids.has(id)) : state.unread,
  }
}

/** An archived session keeps its section (un-archiving puts it back where it was) but not its pin or unread mark. */
export function archived(state: State, sessionIDs: ReadonlyArray<string>): State {
  return setUnread(pin(state, sessionIDs, false), sessionIDs, false)
}

const decodeSection = Schema.decodeUnknownOption(MollySidebar.Section)
const decodeId = Schema.decodeUnknownOption(Schema.String)

const strings = (value: unknown, limit: number): ReadonlyArray<string> =>
  Array.isArray(value)
    ? unique(value.flatMap((item) => Option.toArray(decodeId(item)))).slice(0, limit)
    : []

/**
 * The state a file holds. A file that is not JSON, or not an object, is the empty state; in a file from an older or
 * newer version, the entries that still decode are kept, and a session placed in a section that is gone is dropped.
 * Never throws.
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
  const sections = (Array.isArray(record.sections) ? record.sections : [])
    .flatMap((item) => Option.toArray(decodeSection(item)))
    .filter((section, index, all) => all.findIndex((other) => other.id === section.id) === index)
    .slice(0, MollySidebar.MAX_SECTIONS)
  const known = new Set(sections.map((section) => section.id))
  const placed =
    typeof record.placement === "object" && record.placement !== null && !Array.isArray(record.placement)
      ? Object.entries(record.placement as Record<string, unknown>).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string" && known.has(entry[1]),
        )
      : []
  return {
    sections,
    placement: Object.fromEntries(placed.slice(-MAX_PLACED)),
    pinned: strings(record.pinned, MAX_MARKED),
    unread: strings(record.unread, MAX_MARKED),
  }
}

export function encodeState(state: State): string {
  return JSON.stringify({ version: 1, ...state }, null, 2) + "\n"
}

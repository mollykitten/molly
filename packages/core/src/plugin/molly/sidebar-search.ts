export * as SidebarSearch from "./sidebar-search.js"

import type { MollySidebar } from "@opencode/schema/molly-sidebar"
import { SessionSearchIndex } from "../../session/search-index.js"

/** Words that FTS5 reads as operators. They are never searched for and never highlighted. */
const OPERATORS = new Set(["and", "or", "not"])

/** The index's own folds (extra letters) and no case. Its tokenizer strips Latin accents itself, and leaves others alone: `й` stays `й`. */
const light = (value: string) => SessionSearchIndex.foldText(value).toLowerCase()

/** Also no accents at all, for comparing two texts with each other, where both sides get the same treatment. */
const fold = (value: string) => light(value).normalize("NFD").replace(/\p{Diacritic}/gu, "")

function words(value: string, folded: (text: string) => string) {
  const found = folded(value)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length > 0 && !OPERATORS.has(term))
  return found.filter((term, index) => found.indexOf(term) === index)
}

/** The words a query asks for, as the index will read them. */
export const terms = (query: string): ReadonlyArray<string> => words(query, light)

/**
 * What to hand to FTS5. A query the person wrote with quotes, `*` or an operator is theirs and goes through as it is.
 * A plain query matches sessions that hold every word, and the word being typed matches by prefix, so the results follow
 * the keystrokes. Undefined when the query has no word in it.
 */
export function expression(query: string): string | undefined {
  const trimmed = query.trim()
  if (/["*]|\b(?:AND|OR|NOT)\b/.test(trimmed)) return trimmed
  const asked = terms(trimmed)
  return asked.length === 0 ? undefined : asked.map((word) => `"${word}"*`).join(" ")
}

/** Strips common English inflection suffixes (and a doubled last consonant, as in `running`), the way the index's porter stemmer lets a word match its forms. */
function stem(term: string) {
  const stripped = term.replace(/(?:ies|ing|ed|es|s|ly|er|est|tion|ment|ness)$/, (suffix) =>
    term.length - suffix.length >= 3 ? "" : suffix,
  )
  const base = stripped.length >= 4 ? stripped.replace(/([bcdfghjklmnpqrstvwxyz])\1$/, "$1") : stripped
  return base.length >= 3 ? base : term
}

/**
 * Where the words of `query` are in `text`, as `[start, end)` offsets into `text` itself: each range is a whole word that
 * starts with a query word or its stem. The comparison folds case and accents on both sides, so `Résumé` is found by
 * `resume`, but the offsets are always the original text's.
 */
export function ranges(text: string, query: string): ReadonlyArray<MollySidebar.Range> {
  const wanted = words(query, fold)
  if (wanted.length === 0) return []
  const prefixes = wanted.map((term) => stem(term))

  let normalized = ""
  const origin: number[] = []
  let offset = 0
  for (const char of text) {
    const piece = fold(char)
    for (let index = 0; index < piece.length; index++) {
      normalized += piece[index]
      origin.push(offset)
    }
    offset += char.length
  }

  const found: [number, number][] = []
  for (const word of normalized.matchAll(/[\p{L}\p{N}]+/gu)) {
    const start = word.index ?? 0
    const end = start + word[0].length
    if (!wanted.some((term, i) => word[0] === term || word[0].startsWith(prefixes[i]!))) continue
    const from = origin[start] ?? 0
    const to = end >= origin.length ? text.length : (origin[end] ?? text.length)
    const last = found[found.length - 1]
    if (last && from < last[1]) continue
    found.push([from, to])
  }
  return found
}

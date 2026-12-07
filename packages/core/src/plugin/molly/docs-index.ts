export * as MollyDocsIndex from "./docs-index.js"

import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

/**
 * Molly Docs, the user documentation (`docs/site/{en,ru}`), as plain data: collected from disk at build time (or from
 * the repository when running from source) and searched and read offline. Nothing here touches the network.
 */

export const languages = ["en", "ru"] as const
export type Language = (typeof languages)[number]

export interface Page {
  readonly language: Language
  /** Relative to the language folder, without `.md`: `guides/rewind`, `settings`, `index`. */
  readonly path: string
  readonly title: string
  /** The page as the model reads it: Markdown without images and attribute lists. */
  readonly text: string
}

export interface Bundle {
  readonly pages: readonly Page[]
}

/** Every `*.md` under `<root>/en` and `<root>/ru`, or undefined when there is none (the docs are not installed). */
export function collect(root: string): Bundle | undefined {
  const pages: Page[] = []
  for (const language of languages) {
    const base = path.join(root, language)
    for (const file of markdownFiles(base)) {
      const relative = path.relative(base, file).split(path.sep).join("/")
      const raw = readFileSync(file, "utf8")
      const text = clean(raw)
      pages.push({ language, path: relative.replace(/\.md$/, ""), title: title(text, relative), text })
    }
  }
  if (pages.length === 0) return undefined
  pages.sort((a, b) => (a.language === b.language ? a.path.localeCompare(b.path) : a.language.localeCompare(b.language)))
  return { pages }
}

function markdownFiles(directory: string): string[] {
  let entries: string[]
  try {
    entries = readdirSync(directory)
  } catch {
    return []
  }
  return entries.flatMap((name) => {
    if (name.startsWith(".")) return []
    const full = path.join(directory, name)
    const stat = statSync(full)
    if (stat.isDirectory()) return markdownFiles(full)
    return name.endsWith(".md") ? [full] : []
  })
}

/** Zensical Markdown made readable as text: front matter, images and `{ .class }` lists go, `++cmd+k++` becomes Cmd+K. */
export function clean(markdown: string) {
  return markdown
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .split("\n")
    .filter((line) => !/^\s*!\[[^\]]*\]\([^)]*\)(\{[^}]*\})?\s*$/.test(line))
    .join("\n")
    .replace(/!\[([^\]]*)\]\([^)]*\)(\{[^}]*\})?/g, "")
    .replace(/\{\s*[.#][^}]*\}/g, "")
    .replace(/\+\+([^+\s]+(?:\+[^+\s]+)*)\+\+/g, (_, keys: string) => keys.split("+").map(key).join("+"))
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

const KEYS: Record<string, string> = {
  cmd: "Cmd",
  ctrl: "Ctrl",
  alt: "Alt",
  option: "Option",
  shift: "Shift",
  enter: "Enter",
  escape: "Escape",
  esc: "Escape",
  comma: ",",
  period: ".",
  slash: "/",
  space: "Space",
  tab: "Tab",
}
const key = (name: string) => KEYS[name.toLowerCase()] ?? (name.length === 1 ? name.toUpperCase() : name)

function title(text: string, file: string) {
  return /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? file.replace(/\.md$/, "")
}

/** The language a question is written in: any Cyrillic letter means Russian. */
export function detect(text: string | undefined): Language | undefined {
  if (!text) return undefined
  return /\p{Script=Cyrillic}/u.test(text) ? "ru" : undefined
}

/** The language to use: the one asked for, else the question's, else English. */
export function pick(requested: string | undefined, query?: string): Language {
  const asked = requested?.toLowerCase().slice(0, 2)
  if (asked === "ru" || asked === "en") return asked
  return detect(query) ?? "en"
}

export const tokens = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => t.length > 1)

/**
 * A query word matches a document word that starts with its stem: Russian is inflected ("настроек" and "Настройки"),
 * so the last two letters of a longer word are dropped before comparing. Short words must match from the start.
 */
export function stem(word: string) {
  return word.length > 5 ? word.slice(0, word.length - 2) : word
}

interface Section {
  readonly heading: string
  readonly text: string
}

export function sections(page: Page): Section[] {
  const result: Section[] = []
  let heading = page.title
  let buffer: string[] = []
  const flush = () => {
    const text = buffer.join("\n").trim()
    if (text) result.push({ heading, text })
    buffer = []
  }
  let fenced = false
  for (const line of page.text.split("\n")) {
    // A `## ` inside a fenced code block is code, not a heading.
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const match = !fenced && /^#{2,3}\s+(.+)$/.exec(line)
    if (match) {
      flush()
      heading = match[1]!.trim()
    }
    buffer.push(line)
  }
  flush()
  return result
}

export interface Hit {
  readonly language: Language
  readonly path: string
  readonly title: string
  readonly section: string
  readonly snippet: string
  readonly score: number
}

const count = (words: readonly string[], stems: readonly string[]) =>
  stems.reduce((sum, s) => sum + words.filter((word) => word.startsWith(s)).length, 0)

export function search(bundle: Bundle, query: string, language: Language, limit = 5): Hit[] {
  const stems = [...new Set(tokens(query).map(stem))]
  if (stems.length === 0) return []
  const hits: Hit[] = []
  for (const page of bundle.pages) {
    if (page.language !== language) continue
    const titleWords = tokens(page.title)
    const pathWords = tokens(page.path)
    let best: Hit | undefined
    for (const section of sections(page)) {
      const headingWords = tokens(section.heading)
      const body = tokens(section.text)
      // Words of the query the section has at all count most, so a section with every word wins over one that repeats one.
      const covered = stems.filter((s) => [...titleWords, ...pathWords, ...headingWords, ...body].some((w) => w.startsWith(s)))
      if (covered.length === 0) continue
      const score =
        covered.length * 10 +
        count(titleWords, stems) * 4 +
        count(pathWords, stems) * 2 +
        count(headingWords, stems) * 3 +
        Math.min(count(body, stems), 6)
      if (!best || score > best.score)
        best = {
          language,
          path: page.path,
          title: page.title,
          section: section.heading,
          snippet: snippet(section.text, stems),
          score,
        }
    }
    if (best) hits.push(best)
  }
  return hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, limit)
}

function snippet(text: string, stems: readonly string[]) {
  const lines = text.split("\n").filter((line) => line.trim() && !/^#{1,6}\s/.test(line))
  const line = lines.find((item) => tokens(item).some((word) => stems.some((s) => word.startsWith(s)))) ?? lines[0] ?? ""
  const trimmed = line.trim()
  return trimmed.length > 280 ? `${trimmed.slice(0, 277)}...` : trimmed
}

/** `guides/rewind`, `/en/guides/rewind.md`, `guides/rewind/` and `rewind` all name the same page. */
export function normalize(input: string) {
  return input
    .trim()
    .replace(/^https?:\/\/[^/]+\//, "")
    .replace(/^\/+/, "")
    .replace(/^(en|ru)\//, "")
    .replace(/\.(md|html)$/, "")
    .replace(/\/(index)?$/, "")
    .toLowerCase()
}

export function find(bundle: Bundle, input: string, language: Language): Page | undefined {
  // Only bundled pages are ever read, but a path that climbs, is encoded or names a drive is not a page name either.
  if (/(^|[/\\])\.\.([/\\]|$)|%|\\|^[a-z]:/i.test(input.trim())) return undefined
  const wanted = normalize(input) || "index"
  const pages = bundle.pages.filter((page) => page.language === language)
  const key = (page: Page) => page.path.toLowerCase()
  const exact = pages.find((page) => key(page) === wanted || key(page) === `${wanted}/index`)
  if (exact) return exact
  // A bare page name, when only one page has it.
  const named = pages.filter((page) => key(page).split("/").at(-1) === wanted.split("/").at(-1))
  return named.length === 1 ? named[0] : undefined
}

/** A section of a page by its heading, the whole page without one, or the page's headings when none matches. */
export function excerpt(page: Page, heading?: string): { readonly text: string } | { readonly headings: string[] } {
  if (!heading?.trim()) return { text: page.text }
  const wanted = heading.trim().toLowerCase()
  const all = sections(page)
  const section =
    all.find((item) => item.heading.toLowerCase() === wanted) ??
    all.find((item) => item.heading.toLowerCase().includes(wanted))
  return section ? { text: section.text } : { headings: all.map((item) => item.heading) }
}

export function contents(bundle: Bundle, language: Language) {
  return bundle.pages.filter((page) => page.language === language).map((page) => `- ${page.path}: ${page.title}`)
}

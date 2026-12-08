/** A run of plain text, or a link: `href` is where it goes, `text` is what the reader sees (the address as written). */
export type LinkRun = { text: string; href?: string }

// An address with its scheme, or a bare host with a path ("claude.ai/settings/usage"). A bare host alone ("index.ts",
// "v1.2") is left as text: too many words of a log look like one.
const ADDRESS = /\bhttps?:\/\/[^\s<>"'`]+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"'`]*/gi

// Sentence punctuation and closing brackets after an address are almost never part of it.
const TRAILING = /[),.;:!?\]}]+$/

/** Splits plain text into runs, marking each web address with where it goes; a bare host gets `https://`. */
export function linkRuns(text: string): LinkRun[] {
  const runs: LinkRun[] = []
  let last = 0

  for (const match of text.matchAll(ADDRESS)) {
    const written = match[0].replace(TRAILING, "")
    // A host right after "@" is the domain of an email address, not a page.
    if (text[match.index - 1] === "@") continue
    const href = /^https?:\/\//i.test(written) ? written : `https://${written}`

    if (!URL.canParse(href)) continue

    if (match.index > last) runs.push({ text: text.slice(last, match.index) })
    runs.push({ text: written, href })
    last = match.index + written.length
  }

  if (last < text.length) runs.push({ text: text.slice(last) })

  return runs
}

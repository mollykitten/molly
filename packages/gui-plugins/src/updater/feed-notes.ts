const LIMIT = 1500

/** Turns the release notes of an update feed (GitHub's are HTML) into plain text for a dialog, at most ~1500 characters. */
export function feedNotesText(
  notes: string | { readonly version: string; readonly note: string | null }[] | null | undefined,
) {
  const html = Array.isArray(notes)
    ? notes.flatMap((item) => (item.note ? [`${item.version}\n${item.note}`] : [])).join("\n\n")
    : (notes ?? "")

  const text = html
    .replace(/<br\s*\/?>|<\/(p|li|div|ul|ol|h[1-6])>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (entity, code: string) => fromCodePoint(Number(code), entity))
    .replace(/&#x([\da-f]+);/gi, (entity, code: string) => fromCodePoint(Number.parseInt(code, 16), entity))
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

  if (!text) return undefined

  if (text.length <= LIMIT) return text

  return `${text.slice(0, LIMIT).trimEnd()}…`
}

// A numeric entity outside Unicode stays as written.
function fromCodePoint(code: number, entity: string) {
  return code <= 0x10ffff ? String.fromCodePoint(code) : entity
}

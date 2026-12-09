const LIMIT = 1500

// Only these tags are taken for HTML; any other `<…>` (`a < b`, `<version>`) is text.
const TAG = /<\/?(?:p|br|li|ul|ol|div|h[1-6]|a|strong|em|b|i|code|pre|span|blockquote|hr|img)(?:\s[^>]*)?\/?>/gi

/**
 * Turns the release notes of an update feed into plain text for a dialog, at most ~1500 characters. Molly's feed carries
 * markdown, GitHub's atom feed HTML.
 */
export function feedNotesText(
  notes: string | { readonly version: string; readonly note: string | null }[] | null | undefined,
) {
  const html = Array.isArray(notes)
    ? notes.flatMap((item) => (item.note ? [`${item.version}\n${item.note}`] : [])).join("\n\n")
    : (notes ?? "")

  const text = html
    .replace(/<br\s*\/?>|<\/(p|li|div|ul|ol|h[1-6]|pre|blockquote)>/gi, "\n")
    .replace(/<li(?:\s[^>]*)?>/gi, "• ")
    .replace(TAG, "")
    .replace(/^```.*$/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[ \t]*[-*+][ \t]+/gm, "• ")
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, "$1$2")
    .replace(/\*(?!\s)([^*\n]+?)(?<!\s)\*/g, "$1")
    .replace(/(^|\W)_([^_\n]+)_(?=\W|$)/gm, "$1$2")
    .replace(/`([^`\n]+)`/g, "$1")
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

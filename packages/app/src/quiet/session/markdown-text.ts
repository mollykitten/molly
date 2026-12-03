// What Quiet hands the shared Markdown component. The component keeps a remote `<img>` browser-owned (its own spec
// asserts that), so the page would fetch it, and the address of a tracking pixel in a reply would learn the reader's IP
// and the time they opened the message. Quiet shows no images in a reply yet, so none reaches the component: an image
// becomes the link it would have loaded, and a media tag is dropped. Code stays as written.

type Chunk = { code: boolean; text: string }

const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})/

const CLOSING_FENCE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/

const INLINE_CODE = /(`+[^`]*`+)/

const MEDIA_TAG = /<\/?(?:img|picture|source|video|audio|track)\b[^>]*>?/gi

/** The text split into the fenced code (an unclosed fence runs to the end, as a streaming reply's last one does) and the rest. */
function chunks(text: string) {
  const out: Chunk[] = []
  let fence: string | undefined

  for (const line of text.split("\n")) {
    const code = fence !== undefined
    const opens = fence === undefined ? FENCE.exec(line)?.[1] : undefined
    const closes = fence !== undefined ? CLOSING_FENCE.exec(line)?.[1] : undefined

    if (opens) fence = opens
    else if (closes && closes[0] === fence?.[0] && closes.length >= fence.length) fence = undefined

    const isCode = code || opens !== undefined
    const last = out.at(-1)

    if (last && last.code === isCode) last.text += `\n${line}`
    else out.push({ code: isCode, text: out.length ? `\n${line}` : line })
  }

  return out
}

function withoutImages(prose: string) {
  return prose
    .split(INLINE_CODE)
    .map((part, index) => (index % 2 ? part : part.replace(/(?<!\\)!(?=\[)/g, "").replace(MEDIA_TAG, "")))
    .join("")
}

/** The reply's markdown with every image turned into a link and every media tag dropped, outside code. */
export function withoutRemoteImages(text: string) {
  if (!text.includes("![") && !/<(?:img|picture|source|video|audio|track)\b/i.test(text)) return text

  return chunks(text)
    .map((chunk) => (chunk.code ? chunk.text : withoutImages(chunk.text)))
    .join("")
}

import { setMarkdownMedia } from "@opencode/session-ui/markdown-cache"

/**
 * Molly shows no remote image or media from a message: an image in a reply (markdown or raw HTML) is a tracking pixel
 * waiting for a model to write it, so every one becomes a link to the same address and nothing loads until the reader
 * follows it. The mode is global to the page, on purpose: the transcript, the artifact viewer and the panels of plugins
 * all render through the same sanitizer. The app calls this once when it starts, before any Markdown renders; blocks
 * rendered under another mode are not served from the cache afterwards.
 */
export function installMarkdownMedia() {
  setMarkdownMedia("link")
}

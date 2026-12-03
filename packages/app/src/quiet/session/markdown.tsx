import { Markdown } from "@opencode/session-ui/markdown"
import { setMarkdownMedia } from "@opencode/session-ui/markdown-cache"
import type { QuietBlock } from "./model"
import "./markdown.css"

// A reply must not make the page contact a host just by being shown: an image in it (markdown or raw HTML) is a tracking
// pixel waiting for a model to write it. The sanitizer turns every image and media element into a link to the same
// address, on the parsed HTML, so no way of writing one gets around it. Quiet is the app's only shell, so it is set for
// every Markdown in the window, and before the first one renders: this module loads with the screen.
setMarkdownMedia("link")

/**
 * A reply's text, rendered by the shared Markdown component of the session UI: links, headings, lists, quotes, tables
 * and highlighted code blocks, also while the text still streams. Quiet only dresses it (`markdown.css`); it brings no
 * parser of its own. Links open through the app's own handling (a plain click goes where the app sends conversation
 * links, a Cmd+click to the system browser). The component asks no favicon service, and with media set to links
 * (above) rendering a reply makes no request.
 */
export function QuietMarkdown(props: { block: Extract<QuietBlock, { type: "markdown" }> }) {
  return (
    <div class="q-md" data-quiet="markdown">
      <Markdown text={props.block.text} cacheKey={props.block.id} streaming={props.block.streaming} deferUntilReady />
    </div>
  )
}

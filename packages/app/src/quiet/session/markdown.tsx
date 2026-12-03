import { Markdown } from "@opencode/session-ui/markdown"
import { withoutRemoteImages } from "./markdown-text"
import type { QuietBlock } from "./model"
import "./markdown.css"

/**
 * A reply's text, rendered by the shared Markdown component of the session UI: links, headings, lists, quotes, tables
 * and highlighted code blocks, also while the text still streams. Quiet only dresses it (`markdown.css`); it brings no
 * parser of its own. Links open through the window's own policy (a `target="_blank"` anchor goes to the system browser),
 * the component asks no favicon service, and `withoutRemoteImages` keeps any image out of it, so rendering a reply makes no
 * request.
 */
export function QuietMarkdown(props: { block: Extract<QuietBlock, { type: "markdown" }> }) {
  return (
    <div class="q-md" data-quiet="markdown">
      <Markdown text={withoutRemoteImages(props.block.text)} cacheKey={props.block.id} streaming={props.block.streaming} deferUntilReady />
    </div>
  )
}

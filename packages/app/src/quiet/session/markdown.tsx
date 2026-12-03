import { Markdown } from "@opencode/session-ui/markdown"
import type { QuietBlock } from "./model"
import "./markdown.css"

/**
 * A reply's text, rendered by the shared Markdown component of the session UI: links, headings, lists, quotes, tables
 * and highlighted code blocks, also while the text still streams. Quiet only dresses it (`markdown.css`); it brings no
 * parser of its own. Links open through the app's own handling (a plain click goes where the app sends conversation
 * links, a Cmd+click to the system browser). The component asks no favicon service, and under the app's media mode
 * (`runtime/markdown-media.ts`: every image is a link) rendering a reply makes no request.
 */
export function QuietMarkdown(props: { block: Extract<QuietBlock, { type: "markdown" }> }) {
  return (
    <div class="q-md" data-quiet="markdown">
      <Markdown text={props.block.text} cacheKey={props.block.id} streaming={props.block.streaming} deferUntilReady />
    </div>
  )
}

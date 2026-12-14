import { Markdown } from "@opencode/session-ui/markdown"
import { createSmoothText, Prose } from "@molly/quiet-kit"
import type { QuietBlock } from "./model"

/**
 * A reply's text, rendered by the shared Markdown component of the session UI: links, headings, lists, quotes, tables
 * and highlighted code blocks, also while the text still streams. Quiet only dresses it (`Prose` in the kit); it brings no
 * parser of its own. Links open through the app's own handling (a plain click goes where the app sends conversation
 * links, a Cmd+click to the system browser). The component asks no favicon service, and under the app's media mode
 * (`runtime/markdown-media.ts`: every image is a link) rendering a reply makes no request.
 *
 * While the text streams, it comes in at a reader's pace (`createSmoothText` in the kit): a few words at a time, about half
 * a second behind the provider, never inside a word, a code fence's line or a table row. A finished reply shows whole.
 */
export function QuietMarkdown(props: { block: Extract<QuietBlock, { type: "markdown" }> }) {
  const text = createSmoothText(
    () => props.block.text,
    () => props.block.streaming,
  )

  return (
    // The block's id is its message's and the part's place in it: a link to a message of a long turn lands on its text.
    <Prose quiet="markdown" message={props.block.id.split(":")[0]}>
      <Markdown text={text()} cacheKey={props.block.id} streaming={props.block.streaming} deferUntilReady />
    </Prose>
  )
}

/**
 * The element a message is drawn by: a reply's own text, or the turn that took its id. A message that draws nothing (tool
 * calls alone, a compaction) is shown by the nearest one before it that does.
 */
export function messageElement(column: Element, messages: readonly { id: string }[], messageID: string) {
  for (let at = messages.findIndex((message) => message.id === messageID); at >= 0; at--) {
    const id = CSS.escape(messages[at].id)

    const found =
      column.querySelector<HTMLElement>(`[data-message-id="${id}"]`) ??
      column.querySelector<HTMLElement>(`[data-turn-id="${id}"]`)

    if (found) return found
  }

  return undefined
}

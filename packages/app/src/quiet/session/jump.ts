/**
 * The element a message is drawn by: a reply's own text, or the turn that took its id. A message that draws nothing (tool
 * calls alone, a compaction) is shown by the nearest one before it that does, or the first after it.
 */
export function messageElement(column: Element, messages: readonly { id: string }[], messageID: string) {
  const at = messages.findIndex((message) => message.id === messageID)

  if (at === -1) return undefined

  const drawn = (message: { id: string }) => {
    const id = CSS.escape(message.id)

    return (
      column.querySelector<HTMLElement>(`[data-message-id="${id}"]`) ??
      column.querySelector<HTMLElement>(`[data-turn-id="${id}"]`) ??
      undefined
    )
  }

  for (let before = at; before >= 0; before--) {
    const found = drawn(messages[before])

    if (found) return found
  }

  for (let after = at + 1; after < messages.length; after++) {
    const found = drawn(messages[after])

    if (found) return found
  }

  return undefined
}

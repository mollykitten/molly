import type { SessionMessageInfo } from "@opencode/client/promise"

/**
 * What a rewind to a message puts back on disk, as far as the client can tell before asking: the files that the turns
 * after the message changed, from the snapshots those turns recorded. The server decides the same way, and it leaves out
 * a file that a sub-session in the same folder also changed (`revert.kept` says which, once it has run), so this is an
 * upper bound. A turn with no snapshot recorded nothing, and an empty list means only the conversation goes back.
 */
export function rewindFiles(messages: readonly SessionMessageInfo[], messageID: string): readonly string[] {
  const files = new Set<string>()

  for (const message of messages) {
    if (message.type !== "assistant" || message.id <= messageID || !message.snapshot?.start) continue

    for (const file of message.snapshot.files ?? []) files.add(file)
  }

  return Array.from(files).sort()
}

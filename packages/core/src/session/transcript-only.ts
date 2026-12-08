export * as SessionTranscriptOnly from "./transcript-only.js"

/**
 * molly: the metadata key that keeps a synthetic message out of every model request. The transcript shows it like any
 * other synthetic message, but no prompt, compaction summary or kept text includes it. For notes that are meant for the
 * user only, such as a routing decision: read as user input, a note like that misleads the model.
 */
export const KEY = "transcriptOnly"

/** Whether a synthetic message is for the transcript only. */
export const is = (message: {
  readonly type: string
  readonly metadata?: { readonly [key: string]: unknown } | undefined
}) => message.type === "synthetic" && message.metadata?.[KEY] === true

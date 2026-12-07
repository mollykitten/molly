// What the person is told about a rewind: the question before it (what comes back) and the line after it (what happened).
// Pure: the caller passes the dictionary, so the wording is testable without the i18n runtime.

export type RewindTextKey =
  | "quiet.rewind.title"
  | "quiet.rewind.conversation"
  | "quiet.rewind.noFiles"
  | "quiet.rewind.scope"
  | "quiet.rewind.running"
  | "quiet.rewind.more"
  | "quiet.rewound.title"
  | "quiet.rewound.noFiles"
  | "quiet.rewound.final"

/** Keys with a `.one` / `.other` form (and `.few` / `.many` in Russian). */
export type RewindPluralKey = "quiet.rewind.files" | "quiet.rewound.files" | "quiet.rewound.kept"

export type RewindSay = {
  t: (key: RewindTextKey, params?: Record<string, string | number>) => string
  plural: (key: RewindPluralKey, count: number, params?: Record<string, string | number>) => string
}

/** How many file names the question lists before it says "and N more". */
export const LISTED_FILES = 5

export type RewindAsk = {
  title: string
  /** One paragraph: what goes, what comes back, and what stays. */
  description: string
  /** The files that go back, as many as are listed, then "and N more". */
  files: readonly string[]
  more?: string
}

/**
 * The question before a rewind. It says what goes back: the conversation always, the files when the later turns changed
 * some, and when none did it says so, so "only the conversation" is never a surprise. The client's list is an upper bound:
 * the server leaves a file alone when a sub-session in the same folder also changed it. The scope sentence says that, and
 * that nothing outside the session's folder is touched; the line after the rewind gives the exact counts.
 */
export function rewindAsk(input: { files: readonly string[]; working: boolean }, say: RewindSay): RewindAsk {
  const parts = [say.t("quiet.rewind.conversation")]

  if (input.files.length) {
    parts.push(say.plural("quiet.rewind.files", input.files.length, { count: input.files.length }))
    parts.push(say.t("quiet.rewind.scope"))
  } else parts.push(say.t("quiet.rewind.noFiles"))

  if (input.working) parts.push(say.t("quiet.rewind.running"))
  const left = input.files.length - LISTED_FILES

  return {
    title: say.t("quiet.rewind.title"),
    description: parts.join(" "),
    files: input.files.slice(0, LISTED_FILES),
    more: left > 0 ? say.t("quiet.rewind.more", { count: left }) : undefined,
  }
}

/**
 * The line a staged rewind leaves in the conversation: the files that were put back (or that none changed), the files left
 * as they are because a sub-session also changed them, and that a new message makes it final.
 */
export function rewoundLines(input: { files?: number; kept?: number }, say: RewindSay): readonly string[] {
  const lines = [
    input.files ? say.plural("quiet.rewound.files", input.files, { count: input.files }) : say.t("quiet.rewound.noFiles"),
  ]

  if (input.kept) lines.push(say.plural("quiet.rewound.kept", input.kept, { count: input.kept }))
  lines.push(say.t("quiet.rewound.final"))

  return lines
}

// What the person is told about a rewind: the question before it (what comes back) and the line after it (what happened).
// Pure: the caller passes the dictionary, so the wording is testable without the i18n runtime.

export type RewindTextKey =
  | "quiet.rewind.title"
  | "quiet.rewind.conversation"
  | "quiet.rewind.noFiles"
  | "quiet.rewind.scope"
  | "quiet.rewind.running"
  | "quiet.rewind.more"
  | "quiet.rewind.listBack"
  | "quiet.rewind.listKept"
  | "quiet.rewound.title"
  | "quiet.rewound.noFiles"
  | "quiet.rewound.final"

/** Keys with a `.one` / `.other` form (and `.few` / `.many` in Russian). */
export type RewindPluralKey = "quiet.rewind.files" | "quiet.rewind.kept" | "quiet.rewound.files" | "quiet.rewound.kept"

export type RewindSay = {
  t: (key: RewindTextKey, params?: Record<string, string | number>) => string
  plural: (key: RewindPluralKey, count: number, params?: Record<string, string | number>) => string
}

/** How many file names the question lists before it says "and N more". */
export const LISTED_FILES = 5

export type RewindList = {
  /** Set when two lists are shown, to tell them apart. */
  caption?: string
  /** As many names as are listed, then "and N more". */
  files: readonly string[]
  more?: string
}

export type RewindAsk = {
  title: string
  /** One paragraph: what goes, what comes back, and what stays. */
  description: string
  /** The files that go back. */
  back: RewindList
  /** The files that stay as they are because a sub-session changed them too. */
  stays: RewindList
}

const list = (files: readonly string[], caption: string | undefined, say: RewindSay): RewindList => {
  const left = files.length - LISTED_FILES

  return {
    caption,
    files: files.slice(0, LISTED_FILES),
    more: left > 0 ? say.t("quiet.rewind.more", { count: left }) : undefined,
  }
}

/**
 * The question before a rewind. The server previews the plan, so the counts here are the ones the line after the rewind
 * repeats: what goes back (the conversation always, the files the later turns changed), and what stays as it is because a
 * sub-session working in the same folder changed it too. When no file is involved the question says so, so "only the
 * conversation" is never a surprise.
 */
export function rewindAsk(
  input: { files: readonly string[]; kept: readonly string[]; working: boolean },
  say: RewindSay,
): RewindAsk {
  const parts = [say.t("quiet.rewind.conversation")]

  if (input.files.length) parts.push(say.plural("quiet.rewind.files", input.files.length, { count: input.files.length }))

  if (input.kept.length) parts.push(say.plural("quiet.rewind.kept", input.kept.length, { count: input.kept.length }))

  if (input.files.length || input.kept.length) parts.push(say.t("quiet.rewind.scope"))
  else parts.push(say.t("quiet.rewind.noFiles"))

  if (input.working) parts.push(say.t("quiet.rewind.running"))
  const both = input.files.length > 0 && input.kept.length > 0

  return {
    title: say.t("quiet.rewind.title"),
    description: parts.join(" "),
    back: list(input.files, both ? say.t("quiet.rewind.listBack") : undefined, say),
    stays: list(input.kept, input.kept.length ? say.t("quiet.rewind.listKept") : undefined, say),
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

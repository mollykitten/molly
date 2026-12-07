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
  | "quiet.rewind.listEdited"
  | "quiet.rewind.blockedTitle"
  | "quiet.rewind.blocked"
  | "quiet.rewind.blockedNamed"
  | "quiet.rewind.blockedBackground"
  | "quiet.rewind.blockedBackgroundNamed"
  | "quiet.rewind.stopBackground"
  | "quiet.rewind.listBackground"
  | "quiet.rewound.title"
  | "quiet.rewound.noFiles"
  | "quiet.rewound.final"
  | "quiet.undone.title"

/** Keys with a `.one` / `.other` form (and `.few` / `.many` in Russian). */
export type RewindPluralKey =
  | "quiet.rewind.files"
  | "quiet.rewind.kept"
  | "quiet.rewind.edited"
  | "quiet.rewound.files"
  | "quiet.rewound.kept"
  | "quiet.rewound.edited"
  | "quiet.undone.kept"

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
  /** The files that stay as they are because the person changed them after the agent's turn. */
  edited: RewindList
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
 * sub-session working in the same folder changed it too or the person changed it after the agent's turn. When no file is
 * involved the question says so, so "only the conversation" is never a surprise.
 */
export function rewindAsk(
  input: { files: readonly string[]; kept: readonly string[]; edited: readonly string[]; working: boolean },
  say: RewindSay,
): RewindAsk {
  const parts = [say.t("quiet.rewind.conversation")]
  const stays = input.kept.length + input.edited.length

  if (input.files.length) parts.push(say.plural("quiet.rewind.files", input.files.length, { count: input.files.length }))

  if (input.kept.length) parts.push(say.plural("quiet.rewind.kept", input.kept.length, { count: input.kept.length }))

  if (input.edited.length)
    parts.push(say.plural("quiet.rewind.edited", input.edited.length, { count: input.edited.length }))

  if (input.files.length || stays) parts.push(say.t("quiet.rewind.scope"))
  else parts.push(say.t("quiet.rewind.noFiles"))

  if (input.working) parts.push(say.t("quiet.rewind.running"))

  return {
    title: say.t("quiet.rewind.title"),
    description: parts.join(" "),
    back: list(input.files, stays ? say.t("quiet.rewind.listBack") : undefined, say),
    stays: list(input.kept, input.kept.length ? say.t("quiet.rewind.listKept") : undefined, say),
    edited: list(input.edited, input.edited.length ? say.t("quiet.rewind.listEdited") : undefined, say),
  }
}

/**
 * Why a rewind cannot start: a sub-session of the same folder is still writing files. With `background` the sub-session itself
 * is done and a task it started keeps running, which the person can stop (`stop` is the label of that button).
 */
export function rewindBlocked(input: { title?: string; background?: boolean }, say: RewindSay) {
  if (input.background)
    return {
      title: say.t("quiet.rewind.blockedTitle"),
      description: input.title
        ? say.t("quiet.rewind.blockedBackgroundNamed", { name: input.title })
        : say.t("quiet.rewind.blockedBackground"),
      stop: say.t("quiet.rewind.stopBackground"),
      caption: say.t("quiet.rewind.listBackground"),
    }
  return {
    title: say.t("quiet.rewind.blockedTitle"),
    description: input.title
      ? say.t("quiet.rewind.blockedNamed", { name: input.title })
      : say.t("quiet.rewind.blocked"),
  }
}

/**
 * The line a staged rewind leaves in the conversation: the files that were put back (or that none changed), the files left
 * as they are because a sub-session also changed them or the person did after the agent's turn, and that a new message
 * makes it final.
 */
export function rewoundLines(
  input: { files?: number; kept?: number; edited?: number },
  say: RewindSay,
): readonly string[] {
  const lines = [
    input.files ? say.plural("quiet.rewound.files", input.files, { count: input.files }) : say.t("quiet.rewound.noFiles"),
  ]

  if (input.kept) lines.push(say.plural("quiet.rewound.kept", input.kept, { count: input.kept }))

  if (input.edited) lines.push(say.plural("quiet.rewound.edited", input.edited, { count: input.edited }))
  lines.push(say.t("quiet.rewound.final"))

  return lines
}

/** What Undo says when it left files alone because the person changed them after the rewind: how many, and which. */
export function undoneNotice(kept: readonly string[], say: RewindSay) {
  const left = kept.length - LISTED_FILES
  const names = kept.slice(0, LISTED_FILES).join(", ")

  return {
    title: say.t("quiet.undone.title"),
    description: [
      say.plural("quiet.undone.kept", kept.length, { count: kept.length }),
      left > 0 ? `${names} ${say.t("quiet.rewind.more", { count: left })}` : names,
    ].join(" "),
  }
}

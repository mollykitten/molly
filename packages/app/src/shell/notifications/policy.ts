// molly: when a system notification is shown and what it says. Pure, so both are tested without a window.

export type NotifyDecision = {
  /** The category's switch in settings. */
  enabled: boolean
  /** The session is muted by the user. */
  muted: boolean
  /** The server is hidden, so it plays no sounds and shows no notifications. */
  hidden: boolean
  /** This window has focus. */
  windowFocused: boolean
  /** The session is the one on screen in this window. */
  sessionVisible: boolean
}

/**
 * A notification is worth showing unless the person is already looking at the session: a focused window with the
 * session on screen is silent. Any other window, or another session in the focused one, still gets it.
 */
export function shouldNotify(input: NotifyDecision) {
  if (!input.enabled || input.muted || input.hidden) return false

  return !(input.windowFocused && input.sessionVisible)
}

export type NotificationKind = "finished" | "approval" | "question" | "failed" | "ci-failed" | "conflict" | "review-comments"

const TITLES = {
  finished: "notification.molly.finished.title",
  approval: "notification.molly.approval.title",
  question: "notification.molly.question.title",
  failed: "notification.molly.failed.title",
  // A pull request the session is tied to: its CI fails, it stops merging cleanly, or it gets review comments.
  "ci-failed": "notification.molly.pr.ci.title",
  conflict: "notification.molly.pr.conflict.title",
  "review-comments": "notification.molly.pr.comments.title",
} as const satisfies Record<NotificationKind, string>

/**
 * What a notification says: the status as the title and the session's name as the body, nothing else. The name is a title
 * the server made and it can echo the first prompt, so it can be switched off (`showNames`): the body is then a neutral
 * line. Prompt text, replies, commands and paths never reach the notification center, and a session without a name gets a
 * neutral line, not its id.
 */
export function notificationContent(
  kind: NotificationKind,
  sessionTitle: string | undefined,
  t: (key: (typeof TITLES)[NotificationKind] | "notification.molly.untitled" | "notification.molly.hidden") => string,
  showNames = true,
) {
  return {
    title: t(TITLES[kind]),
    description: showNames ? sessionTitle?.trim() || t("notification.molly.untitled") : t("notification.molly.hidden"),
  }
}

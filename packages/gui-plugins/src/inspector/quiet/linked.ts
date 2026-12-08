import type { Subsessions } from "@molly/plugin-team/sessions/rpc"
import type { Translate } from "../view"
import type { PermissionMode } from "../permission-event"
import type { QuietInspectorModel, QuietLinkedRow } from "./model"

// The Linked sessions section of the Quiet inspector, from what the sub-sessions plugin says of a session's family.

const row = (t: Translate, linked: Subsessions.Linked, open?: (sessionID: string) => void): QuietLinkedRow => ({
  sessionID: linked.sessionID,
  name: linked.name,
  title: linked.title,
  status: linked.status,
  label: t(`linked.status.${linked.status}`),
  branch: linked.branch ?? undefined,
  pr: linked.pr ? t("linked.pr", { number: linked.pr.number }) : undefined,
  onOpen: open ? () => open(linked.sessionID) : undefined,
})

const MODE_LABELS = {
  manual: "status.permission.manual",
  acceptEdits: "status.permission.acceptEdits",
  plan: "status.permission.plan",
  auto: "status.permission.auto",
  bypass: "status.permission.bypass",
} as const

/**
 * Whose worktrees the sub-session works in. A session that shares the parent's folders started in Plan mode, but the user can
 * change its mode, so the text follows the mode it has now; while that is unknown it says whose folders they are and no more.
 */
const worktreesText = (t: Translate, folders: Subsessions.Environment, permission: PermissionMode | undefined) => {
  if (!folders.shared) return t("linked.worktrees.own")

  if (permission === undefined) return t("linked.worktrees.shared")

  if (permission === "plan") return t("linked.worktrees.shared.plan")

  return t("linked.worktrees.shared.mode", { mode: t(MODE_LABELS[permission]).toLocaleLowerCase() })
}

/** What a sub-session took from the folders of the session that started it, and the project it runs in, in the words of the Inspector. */
const setupOf = (
  t: Translate,
  folders: Subsessions.Environment,
  permission: PermissionMode | undefined,
  project: string | undefined,
): NonNullable<NonNullable<QuietInspectorModel["linked"]>["setup"]> => {
  const details = [{ label: t("linked.worktrees"), value: worktreesText(t, folders, permission) }]

  if (project) details.unshift({ label: t("linked.project"), value: project })

  if (folders.skipped.length === 0) return { details }

  const names = folders.skipped.map((item) => item.directory.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || item.directory)

  return { details, skipped: t("linked.skipped", { folders: names.join(", ") }) }
}

/**
 * The section for a session, or nothing:
 * - a session another started shows who started it;
 * - a session that started others lists them;
 * - one whose sub-sessions are all gone says so, but only if it ever had some (`hadChildren`), so that every other session
 *   has no section and its inspector stays as it was.
 */
export function quietLinkedSection(input: {
  t: Translate
  family: Subsessions.Family | undefined
  /** This session has had sub-sessions at some point in this window. */
  hadChildren: boolean
  /** The permission mode this session has now, once known. */
  permission?: PermissionMode
  /** The name of the session's project. */
  project?: string
  onOpen?: (sessionID: string) => void
}): QuietInspectorModel["linked"] {
  const { t, family } = input

  if (!family) return undefined

  const title = t("linked.title")

  if (family.parent) {
    const parent = { label: t("linked.parent"), row: row(t, family.parent, input.onOpen) }

    if (!family.environment) return { title, parent, items: [] }

    return { title, parent, setup: setupOf(t, family.environment, input.permission, input.project), items: [] }
  }

  if (family.children.length > 0) return { title, items: family.children.map((child) => row(t, child, input.onOpen)) }

  return input.hadChildren ? { title, items: [], empty: t("linked.empty") } : undefined
}

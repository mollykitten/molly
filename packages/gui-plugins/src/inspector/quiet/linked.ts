import type { Subsessions } from "@molly/plugin-team/sessions/rpc"
import type { Translate } from "../view"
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

/** What a sub-session took from the environment of the session that started it, in the words of the Inspector. */
const environmentOf = (t: Translate, environment: Subsessions.Environment): NonNullable<NonNullable<QuietInspectorModel["linked"]>["environment"]> => {
  const details = [{ label: t("linked.worktrees"), value: t(environment.shared ? "linked.worktrees.shared" : "linked.worktrees.own") }]

  if (environment.name) details.unshift({ label: t("linked.environment"), value: environment.name })

  if (environment.skipped.length === 0) return { details }

  const names = environment.skipped.map((item) => item.directory.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || item.directory)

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
  onOpen?: (sessionID: string) => void
}): QuietInspectorModel["linked"] {
  const { t, family } = input

  if (!family) return undefined

  const title = t("linked.title")

  if (family.parent) {
    const parent = { label: t("linked.parent"), row: row(t, family.parent, input.onOpen) }

    if (!family.environment) return { title, parent, items: [] }

    return { title, parent, environment: environmentOf(t, family.environment), items: [] }
  }

  if (family.children.length > 0) return { title, items: family.children.map((child) => row(t, child, input.onOpen)) }

  return input.hadChildren ? { title, items: [], empty: t("linked.empty") } : undefined
}

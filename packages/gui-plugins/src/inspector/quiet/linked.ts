import type { Subsessions } from "@opencode/plugin-team/sessions/rpc"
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

  if (family.parent) return { title, parent: { label: t("linked.parent"), row: row(t, family.parent, input.onOpen) }, items: [] }

  if (family.children.length > 0) return { title, items: family.children.map((child) => row(t, child, input.onOpen)) }

  return input.hadChildren ? { title, items: [], empty: t("linked.empty") } : undefined
}

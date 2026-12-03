import type { InboxStatus } from "@/shell/titlebar/inbox-model"

/**
 * What the Dock badge counts: the sessions that wait on the person, a permission to decide or a question to answer
 * (`approval` and `input`, the sessions the nav marks as waiting). Working, finished and failed ones do not count.
 */
export function waitingCount(entries: readonly { status: InboxStatus }[]) {
  return entries.filter((entry) => entry.status === "approval" || entry.status === "input").length
}

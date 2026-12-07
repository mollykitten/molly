import { expect, test } from "bun:test"
import type { SessionInfo } from "@opencode/client/promise"
import { mergeRootSessionIndex } from "@/runtime/server/session-index"
import { moveInboxSession } from "@/shell/titlebar/inbox-archive"
import { listed } from "./listed"

const session = (id: string, archived?: number) =>
  // SAFETY: the index merge and `listed` read only id, parentID and time; the rest of SessionInfo is not touched.
  ({ id, time: { created: 1, updated: 2, archived } }) as SessionInfo

const entries = (sessions: readonly SessionInfo[]) => sessions.map((item) => ({ key: item.id, session: item }))

const ids = (list: readonly { key: string }[]) => list.map((item) => item.key)

test("an archived session is not listed, and the order of the rest stays", () => {
  expect(ids(listed(entries([session("a"), session("b", 50), session("c")])))).toEqual(["a", "c"])
})

// The bug: the cached index drops the session on `session.archived`, but the window's loaded copy of it is merged back
// in with `time.archived` stamped, so without the filter its row stayed in the sidebar until a reload.
test("a loaded session leaves the list on its archive event and comes back on unarchive", () => {
  const index = [session("a"), session("b"), session("c")]

  const archivedAt = 50
  const moved = moveInboxSession({ active: index, archived: undefined, sessionID: "b", archivedAt })

  expect(ids(entries(moved.active ?? []))).toEqual(["a", "c"])

  // The loaded copy of `b`, as the data store hands it after the event.
  const merged = mergeRootSessionIndex(moved.active ?? [], [session("b", archivedAt)])

  expect(ids(entries(merged))).toContain("b")
  expect(ids(listed(entries(merged)))).toEqual(["a", "c"])

  const back = moveInboxSession({ active: moved.active, archived: undefined, sessionID: "b", archivedAt: undefined, known: session("b") })

  expect(ids(listed(entries(mergeRootSessionIndex(back.active ?? [], [session("b")]))))).toEqual(["b", "a", "c"])
})

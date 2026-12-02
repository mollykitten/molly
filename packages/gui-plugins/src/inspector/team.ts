import type { Team } from "@opencode/plugin-team/rpc"
import type { TeamRow } from "./model"

const shortModel = (model: string | null, fallback: string) => model?.split("/").at(-1) ?? fallback

const ROW_STATE = {
  idle: { state: "pending", word: "notCalled" },
  running: { state: "running", word: "working" },
  done: { state: "done", word: "done" },
  failed: { state: "failed", word: "failed" },
} as const satisfies Record<Team.RoleState, Pick<TeamRow, "state" | "word">>

/**
 * The inspector's Team rows from the team plugin's data: the brain, every role that has run (or is running), and the
 * advisor, which always shows so "not called" is visible. A role that never ran stays out of the list.
 */
export function teamRows(state: Team.State): TeamRow[] {
  // An ordinary session (not the brain's) with nobody called has no team to show.
  const worked = state.roles.some((role) => role.kind === "role" && role.runs > 0) || state.advisor.calls > 0

  if (state.agent !== "molly" && !worked) return []

  return state.roles.flatMap((role): TeamRow[] => {
    if (role.kind === "role" && role.runs === 0 && role.state === "idle") return []

    const name = shortModel(role.model, role.name)

    if (role.kind === "advisor") {
      if (!role.available) return [{ name, role: role.id, state: "warning", word: "unavailable" }]

      const live = ROW_STATE[state.advisor.state]

      return [{ name, role: role.id, ...(state.advisor.calls === 0 ? ROW_STATE.idle : live) }]
    }

    // The brain is idle between turns: ready, not "not called" and not "done".
    const row = role.kind === "brain" && role.state === "idle" ? ({ state: "pending", word: "ready" } as const) : ROW_STATE[role.state]

    return [{ name, role: role.id, ...row }]
  })
}

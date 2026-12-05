import type { Sandbox } from "@opencode/plugin-molly-sandbox/rpc"

/** What the user chose for a session, as in Claude Code. The server's sandbox plugin owns the meaning of each (`molly.sandbox` RPC). */
export type PermissionMode = Sandbox.PermissionMode

/** In the order Shift+Tab walks them. */
export const PERMISSION_MODES: readonly PermissionMode[] = ["manual", "acceptEdits", "plan", "auto", "bypass"]

export const PERMISSION_LABEL_KEYS = {
  manual: "composer.permission.manual",
  acceptEdits: "composer.permission.acceptEdits",
  plan: "composer.permission.plan",
  auto: "composer.permission.auto",
  bypass: "composer.permission.bypass",
} as const satisfies Record<PermissionMode, string>

export const PERMISSION_HINT_KEYS = {
  manual: "composer.permission.manual.hint",
  acceptEdits: "composer.permission.acceptEdits.hint",
  plan: "composer.permission.plan.hint",
  auto: "composer.permission.auto.hint",
  bypass: "composer.permission.bypass.hint",
} as const satisfies Record<PermissionMode, string>

/**
 * The mode Shift+Tab moves to. Bypass permissions is a choice made on purpose, as in Claude Code: the walk passes it by
 * until it was picked from the menu once, and from Bypass it goes on to Manual.
 */
export function nextPermissionMode(current: PermissionMode, bypassChosen: boolean): PermissionMode {
  const walk = bypassChosen ? PERMISSION_MODES : PERMISSION_MODES.filter((mode) => mode !== "bypass")
  const at = walk.indexOf(current)

  return walk[(at + 1) % walk.length] ?? "manual"
}

/** The permission mode in a `molly.sandbox` status, when there is a status. */
export const permissionModeOf = (status: { readonly permissionMode: PermissionMode } | undefined): PermissionMode | undefined =>
  status?.permissionMode

/** Sessions (or drafts) in which Bypass permissions was chosen from the menu, for as long as this window lives. */
const bypassChosen = new Set<string>()

export const chooseBypass = (key: string) => void bypassChosen.add(key)

export const hasChosenBypass = (key: string) => bypassChosen.has(key)

/** A draft's choice of Bypass becomes the session's when the draft starts one. */
export const carryBypass = (from: string, to: string) => {
  if (bypassChosen.has(from)) bypassChosen.add(to)
}

/** For tests. */
export const resetBypass = () => bypassChosen.clear()

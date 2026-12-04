import { Option, Schema } from "effect"
import { Sandbox } from "@opencode/plugin-molly-sandbox/rpc"

export type PermissionMode = Sandbox.PermissionMode

/**
 * The window announces a changed permission mode of a session on `window`, so the header badge shows it at once instead
 * of waiting for its next poll. The composer's picker (in the app) and the header (this plugin) are separate bundles of one
 * window: this event is all they share.
 */
export const PERMISSION_MODE_EVENT = "molly:permission-mode"

const Detail = Schema.Struct({ sessionID: Schema.String, mode: Sandbox.PermissionMode })

export type PermissionModeDetail = typeof Detail.Type

const decode = Schema.decodeUnknownOption(Detail)

/** Tells every listener in this window that the session is now in `mode` (the server has already accepted it). */
export function announcePermissionMode(sessionID: string, mode: PermissionMode) {
  window.dispatchEvent(new CustomEvent<PermissionModeDetail>(PERMISSION_MODE_EVENT, { detail: { sessionID, mode } }))
}

/** The event's detail when it is well formed. */
export function readPermissionModeEvent(event: Event): PermissionModeDetail | undefined {
  return event instanceof CustomEvent ? Option.getOrUndefined(decode(event.detail)) : undefined
}

/** Calls `listener` for every announced change; returns the function that stops it. */
export function onPermissionMode(listener: (detail: PermissionModeDetail) => void) {
  const handle = (event: Event) => {
    const detail = readPermissionModeEvent(event)

    if (detail) listener(detail)
  }

  window.addEventListener(PERMISSION_MODE_EVENT, handle)

  return () => window.removeEventListener(PERMISSION_MODE_EVENT, handle)
}

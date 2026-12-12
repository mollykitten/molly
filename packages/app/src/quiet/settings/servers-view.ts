// What Settings → Servers says about a server and offers for it. Pure: the page draws the words and the buttons.

import type { ConnectionState } from "@molly/quiet-kit"
import type { SettingsServer } from "@/settings/servers/inventory"

export type ServerStatus = {
  state: ConnectionState
  /** The server's version, once it is connected and has told it. */
  version?: string
}

export function serverStatus(server: Pick<SettingsServer, "availability" | "source">): ServerStatus {
  const availability = server.availability

  if (availability.status === "ready") {
    const health = availability.health

    // Nothing is known until the first health check answers.
    if (health?.type !== "healthy") return { state: "connecting" }

    return { state: "connected", version: health.version }
  }

  if (availability.status === "starting") return { state: "connecting" }

  if (availability.status === "unauthorized") return { state: "signIn" }

  if (availability.reason === "incompatible") return { state: "incompatible" }

  // A contributed server that was never started is not broken; its plugin says when an attempt failed.
  if (server.source && server.source.entry.state !== "failed") return { state: "disconnected" }

  return { state: "failed" }
}

export type ServerAction = "retry" | "signIn" | "remove"

/** The actions of a row the host draws itself: this computer and the HTTP servers. A contributed server's plugin draws its own. */
export function serverActions(input: { state: ConnectionState; http: boolean; removable: boolean }): ServerAction[] {
  const actions: ServerAction[] = []

  if (input.state === "failed" || input.state === "disconnected" || input.state === "incompatible") actions.push("retry")

  // Only an HTTP server has saved credentials to edit; the desktop app's own server signs in by itself.
  if (input.state === "signIn" && input.http) actions.push("signIn")

  if (input.removable) actions.push("remove")

  return actions
}

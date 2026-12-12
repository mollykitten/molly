// What Settings → Servers says about a server and offers for it. Pure: the page draws the words and the buttons.

import type { ConnectionState } from "@molly/quiet-kit"
import type { ServerConnection } from "@/runtime/server/registry"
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

export type ServerPageGate =
  | { type: "ready"; connection: ServerConnection.Any }
  | { type: "connecting" }
  | { type: "unavailable"; status: ServerStatus }

/**
 * What a page that shows one server's settings draws: the page, a line that the server is on its way, or where the server
 * stands with a way to reach it. No server listed yet counts as on its way.
 */
export function serverPageGate(server: Pick<SettingsServer, "availability" | "source"> | undefined): ServerPageGate {
  if (!server) return { type: "connecting" }

  // A server that has not answered a health check yet is still asked for its settings.
  if (server.availability.status === "ready") return { type: "ready", connection: server.availability.connection }

  if (server.availability.status === "starting") return { type: "connecting" }

  return { type: "unavailable", status: serverStatus(server) }
}

/**
 * The state a plugin's row asks the host to draw, from what the plugin knows: a sign-in outranks everything, then an attempt
 * or a health check on its way, then what the last health check said.
 */
export function indicatorState(input: {
  health?: { healthy: boolean; incompatible?: boolean; checking?: boolean }
  connecting?: boolean
  auth?: boolean
}): ConnectionState {
  if (input.auth) return "signIn"

  if (input.connecting || input.health?.checking) return "connecting"

  if (input.health?.incompatible) return "incompatible"

  if (!input.health) return "disconnected"

  return input.health.healthy ? "connected" : "failed"
}

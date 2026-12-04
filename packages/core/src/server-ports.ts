export * as ServerPorts from "./server-ports.js"

import { publishedPorts, registeredPorts } from "@opencode/plugin-molly-sandbox/boundary"
import os from "node:os"

/**
 * molly: code that runs in the server's own process (the `webfetch` tool, Code Mode's `fetch`) is outside the sandbox
 * profile, so the profile's port rule cannot stop it from calling the server's API over HTTP. This does the same on the
 * URL: any host on a port of a live molly server is refused, the way the profile refuses `*:PORT`.
 * See docs/molly/security-boundary.md.
 */
// The registration files are read at most this often: every fetch asks, and a server that starts or stops is picked up
// within a few seconds. The ports the running server published are read fresh, since that costs nothing.
const REGISTRY_TTL_MS = 2_000
let registry: { readonly at: number; readonly ports: readonly number[] } | undefined

/** Forgets what was read from the registration files. */
export function resetCache() {
  registry = undefined
}

function closed(port: number) {
  if (publishedPorts().includes(port)) return true
  const now = Date.now()
  if (registry === undefined || now - registry.at > REGISTRY_TTL_MS)
    registry = { at: now, ports: registeredPorts({ env: process.env, home: os.homedir() }) }
  return registry.ports.includes(port)
}

export function assertNotServer(url: URL): void {
  const port = Number(url.port || (url.protocol === "https:" ? 443 : url.protocol === "http:" ? 80 : NaN))
  if (!Number.isInteger(port)) return
  if (closed(port))
    throw new Error(`fetch cannot reach port ${port}: molly's own server listens there, and its API is not available to tools.`)
}

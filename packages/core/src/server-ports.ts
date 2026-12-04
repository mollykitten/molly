export * as ServerPorts from "./server-ports.js"

import { isServerPort } from "@opencode/plugin-molly-sandbox/boundary"
import os from "node:os"

/**
 * molly: code that runs in the server's own process (the `webfetch` tool, Code Mode's `fetch`) is outside the sandbox
 * profile, so the profile's port rule cannot stop it from calling the server's API over HTTP. This does the same on the
 * URL: any host on a port of a live molly server is refused, the way the profile refuses `*:PORT`.
 * See docs/molly/security-boundary.md.
 */
export function assertNotServer(url: URL): void {
  const port = Number(url.port || (url.protocol === "https:" ? 443 : url.protocol === "http:" ? 80 : NaN))
  if (!Number.isInteger(port)) return
  if (isServerPort(port, { env: process.env, home: os.homedir() }))
    throw new Error(`fetch cannot reach port ${port}: molly's own server listens there, and its API is not available to tools.`)
}

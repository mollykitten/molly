import { readFileSync } from "node:fs"
import path from "node:path"
import { app } from "electron"
import type { Endpoint } from "@opencode/client/service"
import { envFingerprint } from "@opencode/client/service-env"
import { mollyServiceEnv } from "../../shared/molly-identity"
import { CHANNEL } from "../constants"

// The main thread idles between showing the first window and evaluating the main bundle, waiting
// for the renderer's asset requests. That slot is long enough to find out whether a compatible
// background service is already running, so the renderer's first data request is not the first
// moment anyone asks. The probe only looks; a service that has to be started waits for the layers,
// which set the environment the CLI expects.
let probe: Promise<Endpoint | undefined> | undefined

export function startSidecarProbe() {
  if (!app.isPackaged) return
  const bundled = CHANNEL === "beta" ? undefined : bundledVersion()

  if (bundled === "") return
  // molly: a service must also run with the privacy settings this app will give it (`mollyServiceEnv`, applied only
  // after this probe), or it is not compatible and `ensure` replaces it.
  const version = bundled === undefined ? undefined : bundled + envFingerprint(mollyServiceEnv())
  probe = import("@opencode/client/service").then(({ Service }) => Service.discover({ version })).catch(() => undefined)
}

/** The probe's result, once: a later connect must not adopt a service that may have exited since boot. */
export function takeSidecarProbe() {
  const result = probe ?? Promise.resolve(undefined)
  probe = undefined

  return result
}

function bundledVersion() {
  try {
    return readFileSync(path.join(process.resourcesPath, "opencode-cli.version"), "utf8").trim()
  } catch {
    return ""
  }
}

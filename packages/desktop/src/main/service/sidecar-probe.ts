import { readFileSync } from "node:fs"
import path from "node:path"
import { app } from "electron"
import type { Endpoint } from "@opencode/client/service"
import { mollyServiceEnv } from "../../shared/molly-identity"
import { CHANNEL } from "../constants"
import { meetsRequirement, serviceRequirement } from "./cli-version"

// The main thread idles between showing the first window and evaluating the main bundle, waiting
// for the renderer's asset requests. That slot is long enough to find out whether a compatible
// background service is already running, so the renderer's first data request is not the first
// moment anyone asks. The probe only looks; a service that has to be started waits for the layers,
// which set the environment the CLI expects.
let probe: Promise<Endpoint | undefined> | undefined

export function startSidecarProbe() {
  if (!app.isPackaged) return
  const bundled = bundledVersion()

  // A release needs the bundled CLI's version; a Beta takes any version (see `serviceRequirement`).
  if (bundled === "" && CHANNEL !== "beta") return

  // The test `ensure` applies, on the settings this app will give the service: `mollyServiceEnv`, which a packaged app
  // writes into `process.env` (`applyMollyServiceEnv`, again in `prepare` after the login-shell environment is merged
  // over it) once the bundle runs, which is after this probe. The same two keys end up there, so the fingerprint is the
  // same. A service that does not meet the test is not adopted here: the connect that follows waits for it with the
  // notice showing.
  const requirement = serviceRequirement({
    channel: CHANNEL,
    isolated: false,
    mode: "initial",
    version: bundled,
    env: mollyServiceEnv(),
  })

  probe = import("@opencode/client/service")
    .then(({ Service }) => Service.discover({ version: (registered) => meetsRequirement(requirement, registered) }))
    .catch(() => undefined)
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

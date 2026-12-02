import { mkdirSync } from "node:fs"
import path from "node:path"
import { app } from "electron"
import { MOLLY_IDENTITY, mollyServiceEnv } from "../shared/molly-identity"
import { seedServiceConfig } from "./molly-service-config"

// Points the bundled server's data, config, cache and registration directories at the packaged app's own user data
// (`mollyServiceEnv`), so Molly never reads or writes `~/.local/share/opencode`, `~/.config/opencode` or the service
// registration of an installed OpenCode.app. Call it again after anything that may rewrite these variables (the
// login-shell environment is merged over `process.env` after the entry module ran). Unpackaged dev runs keep the
// documented isolation of `script/dev.ts` and `OPENCODE_DESKTOP_TEST_ROOT`.
export function applyMollyServiceEnv() {
  if (!app.isPackaged) return
  const env = mollyServiceEnv(app.getPath("userData"), path.join)
  Object.assign(process.env, env)

  for (const key of ["XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"] as const)
    mkdirSync(env[key], { recursive: true })

  seedServiceConfig(path.join(env.XDG_CONFIG_HOME, "opencode", "service.json"), MOLLY_IDENTITY.servicePort)
}

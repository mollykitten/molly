import { homedir } from "node:os"
import path from "node:path"
import { app } from "electron"
import { dropHostSession, MOLLY_IDENTITY, mollyConfigDir, mollyServiceEnv } from "../shared/molly-identity"
import { seedServiceConfig } from "./molly-service-config"

// Makes the packaged app and the server it starts use `molly` directories (`mollyServiceEnv`), so Molly never reads or
// writes `~/.local/share/opencode`, `~/.config/opencode` or the service registration of an installed OpenCode.app.
// Call it again after anything that may rewrite the environment (the login-shell environment is merged over
// `process.env` after the entry module ran). Unpackaged dev runs keep the documented isolation of `script/dev.ts` and
// `OPENCODE_DESKTOP_TEST_ROOT`.
export function applyMollyServiceEnv() {
  // Packaged or not: a Molly started from inside a Claude Code or Claude Desktop session must not pass that session on to
  // its service (and through it to Claude Agent). `ANTHROPIC_*` stays: the server decides what to do with it and warns.
  dropHostSession(process.env)

  if (!app.isPackaged) return
  Object.assign(process.env, mollyServiceEnv())

  seedServiceConfig(path.join(mollyConfigDir(process.env, homedir(), path.join), "service.json"), MOLLY_IDENTITY.servicePort)
}

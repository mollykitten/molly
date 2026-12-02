import path from "node:path"
import { MOLLY_IDENTITY, mollyAppId, mollyProductName, type MollyChannel } from "../shared/molly-identity"

export type Channel = MollyChannel

// Molly's names and bundle ids live in `shared/molly-identity.ts`, so they differ from an installed OpenCode.app.
const appNames: Record<Channel, string> = {
  local: mollyProductName("local"),
  dev: mollyProductName("dev"),
  beta: mollyProductName("beta"),
  prod: mollyProductName("prod"),
}

const appIDs: Record<Channel, string> = {
  local: mollyAppId("local"),
  dev: mollyAppId("dev"),
  beta: mollyAppId("beta"),
  prod: mollyAppId("prod"),
}

// Unpackaged dev runs keep the dev profile directory (`appID`), but use a separate Windows
// AppUserModelID: Electron writes a Start Menu `Electron.lnk` with the active AUMID on the first
// toast, which would otherwise shadow the installed OpenCode Dev shortcut and route its toast
// clicks to bare `electron.exe`.
const LOCAL_APP_USER_MODEL_ID = `${MOLLY_IDENTITY.appId}.local`

export function resolveIdentity(channel: Channel, packaged: boolean) {
  return {
    appName: packaged ? appNames[channel] : appNames.local,
    appID: packaged ? appIDs[channel] : appIDs.local,
    appUserModelID: packaged ? appIDs[channel] : LOCAL_APP_USER_MODEL_ID,
  }
}

export function isCollidingDevShortcut(
  shortcut: { readonly appUserModelId?: string; readonly target: string },
  appUserModelID: string,
  execPath: string,
) {
  if (!shortcut.appUserModelId) return false

  if (shortcut.appUserModelId.toLowerCase() !== appUserModelID.toLowerCase()) return false

  return path.win32.normalize(shortcut.target).toLowerCase() !== path.win32.normalize(execPath).toLowerCase()
}

import { compose } from "@opencode/plugin/gui/host"
import context from "./context"
import btw from "./btw"
import debug from "./debug"
import terminal from "./terminal"
import file from "./file"
import review from "./review"
import details from "./details"
import browser from "./browser"
import pairing from "./pairing"
import updater from "./updater"
import ssh from "./ssh"
import wsl from "./wsl"
import microsoftOffice from "./microsoft-office"
import sources from "./sources"
import goal from "./goal"
import design from "./design"
import team from "./team"
import { remoteAccess, sshRemote, wslRemote } from "./molly-gates"

/** Built-in plugins with their main entries, by id. Lists every built-in so their ids stay reserved. */
export const builtins = compose({
  context,
  btw,
  debug: { ...debug, mainEntry: () => import("./debug/main") },
  terminal,
  file,
  review,
  details,
  browser: { ...browser, mainEntry: () => import("./browser/main") },
  // molly: not loaded, so nothing turns remote access on. See `molly-gates.ts`.
  pairing: remoteAccess ? { ...pairing, mainEntry: () => import("./pairing/main") } : pairing,
  updater: { ...updater, mainEntry: () => import("./updater/main") },
  // molly: SSH installs Molly's CLI; WSL is not loaded, so nothing installs upstream's there. See `molly-gates.ts`.
  ssh: sshRemote ? { ...ssh, mainEntry: () => import("./ssh/main") } : ssh,
  wsl: wslRemote ? { ...wsl, mainEntry: () => import("./wsl/main") } : wsl,
  "microsoft-office": microsoftOffice,
  sources,
  goal,
  design: { ...design, mainEntry: () => import("./design/main") },
  team,
})

// The sample content of the Quiet mockups, verbatim. It seeds the fixture mode that the fidelity suite measures, so the
// app and the artboards show the same words. Nothing here is used on real data.
import type { QuietNav } from "../shell/model"

export const homeNav: QuietNav = {
  type: "home",
  projects: [
    { key: "sota-client", name: "sota-client", count: 12 },
    { key: "kittencore", name: "kittencore", count: 7 },
    { key: "lumea-app", name: "lumea-app", count: 9 },
    { key: "rkn-atlas", name: "rkn-atlas", count: 3 },
  ],
  recent: [
    { key: "r1", title: "Tunnel drops on network switch" },
    { key: "r2", title: "Review MR !212: split tunneling" },
    { key: "r3", title: "sing-box 1.13 migration" },
    { key: "r4", title: "Kimi abliterated: prompt test" },
    { key: "r5", title: "Blocking atlas: new ASNs" },
  ],
}

export const homeQuickActions = [
  { key: "continue", label: "↻ Continue: Android tunnel" },
  { key: "mr", label: "Review MR !212" },
  { key: "triage", label: "Triage Lumea tickets" },
]

export const homeStatus = ["opencode 1.19", "5 models ready", "local kimi-k3.1-abliterated", "23 skills in memory"]

export const sessionNav: QuietNav = {
  type: "groups",
  groups: [
    {
      key: "sota-client",
      name: "sota-client",
      sessions: [
        { key: "s1", title: "Tunnel on network switch", mark: "active" },
        { key: "s2", title: "Review MR !212", mark: "waiting" },
        { key: "s3", title: "Windows tray icons", mark: "none" },
      ],
    },
    { key: "kittencore", name: "kittencore", sessions: [{ key: "s4", title: "sing-box 1.13 migration", mark: "none" }] },
    { key: "lumea-app", name: "lumea-app", sessions: [{ key: "s5", title: "Tickets from the shift", mark: "none" }] },
  ],
}

export const settingsNav: QuietNav = {
  type: "settings",
  items: [
    { key: "models", label: "Models", active: false },
    { key: "appearance", label: "Appearance", active: true },
    { key: "team", label: "Agent team", active: false },
    { key: "memory", label: "Memory and skills", active: false },
    { key: "permissions", label: "Permissions", active: false },
    { key: "shortcuts", label: "Keyboard shortcuts", active: false },
  ],
}

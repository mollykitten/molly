// The sample content of the Quiet mockups, verbatim. It seeds the fixture mode that the fidelity suite measures, so the
// app and the artboards show the same words. Nothing here is used on real data.
import type { QuietAppNav, QuietNav } from "../shell/model"

/** The start screen's sidebar: the recent sessions of one project, none of them on screen. */
export const homeNav: QuietAppNav = {
  type: "groups",
  groups: [
    {
      key: "sota-client",
      name: "sota-client",
      kind: "project",
      sessions: [
        { key: "r1", title: "Tunnel drops on network switch", mark: "none" },
        { key: "r2", title: "Review MR !212: split tunneling", mark: "none" },
        { key: "r3", title: "sing-box 1.13 migration", mark: "none" },
        { key: "r4", title: "Kimi abliterated: prompt test", mark: "none" },
        { key: "r5", title: "Blocking atlas: new ASNs", mark: "none" },
      ],
    },
  ],
}

export const homeQuickActions = [
  { key: "continue", label: "↻ Continue: Android tunnel" },
  { key: "mr", label: "Review MR !212" },
  { key: "triage", label: "Triage Lumea tickets" },
]

export const homeStatus = ["opencode 1.19", "5 models ready", "local kimi-k3.1-abliterated", "23 skills in memory"]

export const sessionNav: QuietAppNav = {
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

/** The session screen's sidebar with sub-sessions: one parent open with all four states, one folded with a child that waits. */
export const subsessionsNav: QuietNav = {
  type: "groups",
  groups: [
    {
      key: "sota-client",
      name: "sota-client",
      sessions: [
        { key: "s1", title: "Tunnel on network switch", mark: "active" },
        {
          key: "s6",
          title: "Release 2.4",
          mark: "none",
          children: [
            { key: "s6a", title: "Changelog and version bump", status: "working" },
            { key: "s6b", title: "Fix tray icon on Windows", status: "idle", pr: { number: 42, url: "https://example.com/pull/42" } },
            { key: "s6c", title: "Review MR !212", status: "waiting" },
            { key: "s6d", title: "Windows installer signing and notarization checks", status: "failed" },
          ],
        },
        { key: "s3", title: "Windows tray icons", mark: "none" },
      ],
    },
    {
      key: "kittencore",
      name: "kittencore",
      sessions: [
        {
          key: "s4",
          title: "sing-box 1.13 migration",
          mark: "waiting",
          collapsed: true,
          children: [
            { key: "s4a", title: "Reconnect on config reload", status: "working" },
            { key: "s4b", title: "Probe timeouts", status: "waiting", pr: { number: 118, url: "https://example.com/pull/118" } },
            { key: "s4c", title: "Fallback outbounds", status: "idle" },
          ],
        },
      ],
    },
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

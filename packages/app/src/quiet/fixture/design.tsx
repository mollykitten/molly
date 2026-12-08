// Screen 11 (QuietDesign.dc.html): the Design mode on the mockup's sample content, verbatim. The stage draws the mockup's
// boards by hand; in the app the live viewer fills it.
import type { JSX } from "solid-js"
import type { QuietDesignModel } from "@opencode/gui-plugins/design/quiet"
import type { QuietTurn } from "../session/model"

export const designTitle = "Landing hero"

export const designProject = "acme-app"

export const designTurns: readonly QuietTurn[] = [
  { type: "user", id: "u1", text: "Calm the hero down. One accent, a softer second button, and the headline smaller on phones." },
  {
    type: "assistant",
    id: "a1",
    blocks: [
      {
        type: "text",
        segments: [
          "I cut the hero to one accent and softened the second button. The headline now drops one size below 600 px. Two boards changed, Pricing is untouched.",
        ],
      },
      { type: "row", label: "design", detail: ["write Hero.dc.html ", { text: "+14", tone: "accent" }, " ", { text: "−9", tone: "del" }] },
      { type: "row", label: "design", detail: ["check Hero.dc.html ", { text: "· 0 issues", tone: "muted" }] },
      { type: "row", label: "design", detail: ["resolve comment 2 ", { text: "· button contrast 4.6:1", tone: "muted" }] },
      { type: "text", segments: ["Comment 1 is still open. Select it in the canvas and send it when you are ready."] },
    ],
    stats: { outcome: "done", startedAt: 0, endedAt: 23_000, tokens: 960 },
  },
]

export const designModel: QuietDesignModel = {
  label: "Design panel",
  title: "Design",
  boards: {
    label: "Hero",
    value: "Hero.dc.html",
    description: "Artboard",
    options: [
      { value: "Hero.dc.html", label: "Hero" },
      { value: "Pricing.dc.html", label: "Pricing" },
      { value: "Footer.dc.html", label: "Footer" },
    ],
    onSelect() {},
  },
  version: { label: "Version 6" },
  play: { label: "Play" },
  share: { label: "Share" },
  exporting: {
    title: "Export",
    format: {
      label: "Format",
      value: "png",
      options: [
        { value: "png", label: "PNG" },
        { value: "pdf", label: "PDF" },
        { value: "html", label: "HTML" },
        { value: "zip", label: "ZIP" },
      ],
      onChange() {},
    },
    scope: {
      label: "Artboards",
      value: "current",
      options: [
        { value: "current", label: "This one" },
        { value: "all", label: "All" },
      ],
      onChange() {},
    },
    scale: {
      label: "Scale",
      value: "2",
      options: [
        { value: "1", label: "1×" },
        { value: "2", label: "2×" },
      ],
      onChange() {},
    },
    transparent: { label: "Transparent background", value: false, onChange() {} },
    note: "A PNG of the artboard on the stage.",
    action: { label: "Export…", busy: false, onSelect() {} },
  },
  tweaks: {
    title: "Tweaks",
    empty: "Select an artboard to see its tweaks.",
    controls: [
      {
        type: "swatches",
        id: "accent",
        label: "Accent",
        value: "#9FE3C1",
        options: ["#9FE3C1", "#F2B8A0", "#B9C4FF", "#F4E3A1"],
        onChange() {},
      },
      { type: "range", id: "radius", label: "Corner radius", value: 14, min: 0, max: 14 / 0.45, step: 1, unit: "px", onChange() {} },
      { type: "range", id: "density", label: "Density", value: 0.35, min: 0, max: 1, step: 0.05, onChange() {} },
    ],
  },
  comments: {
    title: "Comments",
    summary: "1 open",
    empty: "No comments yet. Click an element on an artboard to add one.",
    sendLabel: "Send to agent",
    deleteLabel: "Delete",
    items: [
      {
        id: "c1",
        pin: 1,
        meta: "You, 12:04",
        status: "open",
        statusLabel: "Not sent",
        text: "Make the headline smaller on mobile.",
        onSend() {},
        onDelete() {},
      },
      {
        id: "c2",
        pin: 2,
        meta: "You, 11:52",
        status: "resolved",
        statusLabel: "Resolved",
        text: "Second button is too faint.",
        reply: "Agent: raised the contrast to 4.6:1.",
      },
    ],
  },
}

const bar = (width: number, height: number, opacity: number, radius = 3) => (
  <div
    style={{
      width: `${width}px`,
      "max-width": "100%",
      height: `${height}px`,
      "border-radius": `${radius}px`,
      background: "#1E1C19",
      opacity,
    }}
  />
)

const pin = (left: number, top: number, n: number) => (
  <span
    style={{
      position: "absolute",
      left: `${left}px`,
      top: `${top}px`,
      width: "22px",
      height: "22px",
      "border-radius": "50%",
      display: "flex",
      "align-items": "center",
      "justify-content": "center",
      background: "var(--inv)",
      color: "var(--inv-t)",
      "font-family": "'JetBrains Mono', monospace",
      "font-size": "11px",
    }}
  >
    {n}
  </span>
)

const label = (name: string, size: string, current: boolean) => (
  <div style={{ "font-family": "'JetBrains Mono', monospace", "font-size": "11.5px", color: current ? "var(--text)" : "var(--muted)" }}>
    {name} <span style={{ color: "var(--muted)" }}>{size}</span>
  </div>
)

const card = (width: number, height: number, ring: string, children: JSX.Element) => (
  <div
    style={{
      position: "relative",
      width: `${width}px`,
      height: `${height}px`,
      "border-radius": "6px",
      background: "#F6F3EE",
      color: "#1E1C19",
      overflow: "hidden",
      "box-shadow": ring,
    }}
  >
    {children}
  </div>
)

const column = (gap: number) => ({ display: "flex", "flex-direction": "column", gap: `${gap}px`, flex: "0 0 auto" }) as const

/** The mockup's three boards: Hero with two pins and the accent ring, Pricing, Footer. */
export function DesignStage() {
  return (
    <>
      <div style={column(8)}>
        {label("Hero", "1440 × 900", true)}
        {card(
          340,
          210,
          "0 0 0 2px var(--q-accent, var(--ok))",
          <>
            <div style={{ position: "absolute", inset: "0", padding: "22px 24px", display: "flex", "flex-direction": "column", gap: "10px" }}>
              {bar(110, 8, 0.5)}
              {bar(250, 22, 1)}
              {bar(210, 22, 1)}
              {bar(170, 8, 0.45)}
              <div style={{ display: "flex", gap: "8px", "padding-top": "8px" }}>
                <div style={{ width: "78px", height: "24px", "border-radius": "8px", background: "#1E1C19" }} />
                <div style={{ width: "70px", height: "24px", "border-radius": "8px", "box-shadow": "inset 0 0 0 1px #1E1C19", opacity: 0.6 }} />
              </div>
            </div>
            {pin(18, 36, 1)}
            {pin(24, 130, 2)}
          </>,
        )}
      </div>
      <div style={{ display: "flex", "flex-direction": "column", gap: "28px" }}>
        <div style={column(8)}>
          {label("Pricing", "1440 × 900", false)}
          {card(
            220,
            140,
            "0 0 0 1px var(--line)",
            <div style={{ position: "absolute", inset: "0", padding: "18px", display: "flex", gap: "10px" }}>
              {[0, 1].map(() => (
                <div
                  style={{
                    flex: 1,
                    "border-radius": "6px",
                    "box-shadow": "inset 0 0 0 1px rgba(30,28,25,0.25)",
                    padding: "10px",
                    display: "flex",
                    "flex-direction": "column",
                    gap: "8px",
                  }}
                >
                  {bar(50, 7, 0.5)}
                  {bar(60, 16, 1)}
                  {bar(80, 6, 0.4)}
                </div>
              ))}
            </div>,
          )}
        </div>
        <div style={column(8)}>
          {label("Footer", "1440 × 240", false)}
          {card(
            220,
            70,
            "0 0 0 1px var(--line)",
            <div style={{ position: "absolute", inset: "0", padding: "14px 18px", display: "flex", "flex-direction": "column", gap: "8px" }}>
              {bar(90, 8, 0.5)}
              {bar(150, 6, 0.35)}
              {bar(120, 6, 0.35)}
            </div>,
          )}
        </div>
      </div>
    </>
  )
}

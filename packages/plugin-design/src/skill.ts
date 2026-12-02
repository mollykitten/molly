export * as DesignSkill from "./skill.js"

import content from "../skill/SKILL.md" with { type: "text" }

export const id = "molly-design"
export const name = "Molly Design"
export const description =
  "Molly Design: design on a live canvas. Use when the user asks to design, mock up, prototype, lay out or restyle anything visual (poster, menu, flyer, social post, landing page, app or dashboard screen, flow, diagram), when they talk about the canvas, the Design panel or an artboard, and when a message contains a <canvas-comments> block."
export { content }

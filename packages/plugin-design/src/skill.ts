/// <reference path="./markdown.d.ts" />
export * as DesignSkill from "./skill.js"

import file from "../skill/SKILL.md" with { type: "text" }

export const id = "molly-design"
export const name = "Molly Design"
export const description =
  "Molly Design: design on a live canvas. Use when the user asks to design, mock up, prototype, lay out or restyle anything visual (poster, menu, flyer, social post, landing page, app or dashboard screen, flow, diagram), and when they talk about the canvas, the Design panel, an artboard or comments they left on it."
/**
 * What reaches the model: the body only (the registry takes the name and description separately) and no HTML comments,
 * which hold notes for the people who maintain the pages, such as the clean-room TODOs.
 */
export const prompt = (text: string) =>
  text
    .replace(/^---\n[\s\S]*?\n---\n+/, "")
    .replace(/<!--[\s\S]*?-->\n?/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .concat("\n")

export const content = prompt(file)

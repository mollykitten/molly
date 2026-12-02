/// <reference path="./markdown.d.ts" />
export * as Docs from "./docs.js"

import { DesignSkill } from "./skill.js"
import taste from "../skill/references/taste.md" with { type: "text" }
import canvasIndex from "../skill/references/canvas-index.md" with { type: "text" }
import examplesReadme from "../skill/examples/README.md" with { type: "text" }
import posterIndex from "../skill/examples/poster/canvas.json" with { type: "text" }
import posterMain from "../skill/examples/poster/Main.dc.html" with { type: "text" }
import posterPost from "../skill/examples/poster/Post.dc.html" with { type: "text" }
import mobileIndex from "../skill/examples/mobile-app/canvas.json" with { type: "text" }
import mobileMain from "../skill/examples/mobile-app/Main.dc.html" with { type: "text" }
import mobileChapters from "../skill/examples/mobile-app/Chapters.dc.html" with { type: "text" }
import mobilePlayer from "../skill/examples/mobile-app/Player.dc.html" with { type: "text" }
import landingIndex from "../skill/examples/landing/canvas.json" with { type: "text" }
import landingMain from "../skill/examples/landing/Main.dc.html" with { type: "text" }
import landingStart from "../skill/examples/landing/Start.dc.html" with { type: "text" }

/**
 * `@types/bun` types an `*.html` import as an `HTMLBundle` and TypeScript types a `.json` import as its parsed value; with `type: "text"` both are the file's text.
 */
// SAFETY: the import attribute `type: "text"` makes the runtime value the file's text, whatever the ambient type says.
const text = (value: unknown) => value as string

/** A canvas of the skill's examples as one document: every file under its name. */
const example = (dir: string, files: Readonly<Record<string, string>>) =>
  Object.entries(files)
    .map(([file, text]) => `===== ${dir}/${file} =====\n${DesignSkill.prompt(text)}`)
    .join("\n\n")

// Embedded like SKILL.md, so a compiled binary carries them. The agent pays for a page only when it asks for it.
const documents = {
  taste: () => DesignSkill.prompt(taste),
  "canvas-index": () => DesignSkill.prompt(canvasIndex),
  examples: () => DesignSkill.prompt(examplesReadme),
  "example-poster": () => example("poster", { "canvas.json": text(posterIndex), "Main.dc.html": text(posterMain), "Post.dc.html": text(posterPost) }),
  "example-mobile-app": () =>
    example("mobile-app", {
      "canvas.json": text(mobileIndex),
      "Main.dc.html": text(mobileMain),
      "Chapters.dc.html": text(mobileChapters),
      "Player.dc.html": text(mobilePlayer),
    }),
  "example-landing": () => example("landing", { "canvas.json": text(landingIndex), "Main.dc.html": text(landingMain), "Start.dc.html": text(landingStart) }),
} as const satisfies Record<string, () => string>

export const names = Object.keys(documents) as [keyof typeof documents, ...(keyof typeof documents)[]]

export function read(name: string) {
  if (!Object.hasOwn(documents, name)) return `ERROR unknown reference "${name}". Available: ${names.join(", ")}`
  return documents[name as keyof typeof documents]()
}

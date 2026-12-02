export * as Docs from "./docs.js"

import { readFileSync } from "node:fs"

const skill = (path: string) => readFileSync(new URL(`../skill/${path}`, import.meta.url), "utf8")

/** A canvas of the skill's examples, as one document: every file under its name. */
const example = (dir: string, files: readonly string[]) =>
  files.map((file) => `===== ${dir}/${file} =====\n${skill(`examples/${dir}/${file}`)}`).join("\n\n")

// The files live beside the skill and are read on demand, so the agent pays for them only when it asks.
// TODO(packaging): embed these like the other skill text when the viewer assets are embedded in the binary.
const documents = {
  taste: () => skill("references/taste.md"),
  "canvas-index": () => skill("references/canvas-index.md"),
  examples: () => skill("examples/README.md"),
  "example-poster": () => example("poster", ["canvas.json", "Main.dc.html", "Post.dc.html"]),
  "example-mobile-app": () => example("mobile-app", ["canvas.json", "Main.dc.html", "Chapters.dc.html", "Player.dc.html"]),
  "example-landing": () => example("landing", ["canvas.json", "Main.dc.html", "Start.dc.html"]),
} as const satisfies Record<string, () => string>

export const names = Object.keys(documents) as [keyof typeof documents, ...(keyof typeof documents)[]]

export function read(name: string) {
  if (!Object.hasOwn(documents, name)) return `ERROR unknown reference "${name}". Available: ${names.join(", ")}`
  return documents[name as keyof typeof documents]()
}

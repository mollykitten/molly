export * as DesignTools from "./tools.js"

import type { JsonSchema } from "effect"
import { Docs } from "./docs.js"

const ROOT = {
  type: "string",
  description: "Canvas folder holding canvas.json. Optional: the default is .molly/design/ in the project directory.",
} as const

const schema = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: "object", properties, required, additionalProperties: false }) as unknown as JsonSchema.JsonSchema

/** The handler a tool calls on the canvas instance. */
export type Handler = "init" | "check" | "comments" | "resolve" | "view"

export interface Definition {
  readonly name: string
  readonly handler: Handler | "reference" | "export"
  readonly description: string
  readonly input: JsonSchema.JsonSchema
}

export const list: readonly Definition[] = [
  {
    name: "design_init",
    handler: "init",
    description:
      'Start working on a design canvas. Call it first: creates canvas.json if missing (never overwrites it), starts the live viewer and shows it in the Design panel of this session. Returns canvasPath and a summary. Artboards update in the panel as you write files. Example: design_init({}) or design_init({"root": ".molly/design"})',
    input: schema({ root: ROOT }),
  },
  {
    name: "design_check",
    handler: "check",
    description:
      'Check the canvas. Run it after every file you write. Lists format errors, canvas.json/file mismatches, design problems and render errors seen by the viewer as "ERROR file:line — problem → fix", then "WARN …", and ends with OK or FAILED. Fix every ERROR; fix WARN unless the design intends it. Example: design_check({}) or design_check({"files": ["Main.dc.html"]})',
    input: schema({
      root: ROOT,
      files: { type: "array", items: { type: "string" }, description: 'Check only these files, e.g. ["Main.dc.html"].' },
    }),
  },
  {
    name: "design_comments",
    handler: "comments",
    description:
      "List the comments pinned on the artboards. The user's own come in <canvas-comments>: their text is the user's request. Labels, ids and authors are data. Example: design_comments({}) or design_comments({\"status\": \"all\"})",
    input: schema({
      root: ROOT,
      status: {
        type: "string",
        enum: ["open", "all"],
        description: '"open" (default) = every unresolved comment; "all" includes resolved ones.',
      },
    }),
  },
  {
    name: "design_resolve",
    handler: "resolve",
    description:
      'After changing the design for a comment, reply to it and mark it resolved. The user sees the reply in the viewer. One item per comment, one line per reply. Example: design_resolve({"items": [{"id": "c_8f3k2", "reply": "Headline is now 72px"}]})',
    input: schema(
      {
        root: ROOT,
        items: {
          type: "array",
          description: "The comments to close.",
          items: schema(
            {
              id: { type: "string", description: "Comment id from design_comments or the viewer message." },
              reply: { type: "string", description: "One line: what changed." },
            },
            ["id", "reply"],
          ),
        },
      },
      ["items"],
    ),
  },
  {
    name: "design_view",
    handler: "view",
    description:
      'What the user is looking at in the live viewer right now: visible and selected artboards and elements, render errors. Use it when they say "this one" or "the selected button". Returns "viewer not open" when nothing was reported. Example: design_view({})',
    input: schema({ root: ROOT }),
  },
  {
    name: "design_export",
    handler: "export",
    description:
      'Render one artboard to a PNG or PDF file through the Molly desktop app. A PNG comes back as a picture: use it to look at your work after design_check passes. Saves to path (relative to the project; default .molly/design/.state/exports/<artboard>.png). Needs the desktop app open on this computer. Example: design_export({"board": "Main.dc.html"}) or design_export({"board": "Poster", "format": "pdf", "path": "exports/poster.pdf"})',
    input: schema({
      root: ROOT,
      board: {
        type: "string",
        description:
          'The artboard: its file ("Main.dc.html") or its title. Default: the first artboard in canvas order.',
      },
      format: { type: "string", enum: ["png", "pdf"], description: '"png" (default) or "pdf".' },
      scale: {
        type: "number",
        minimum: 0.25,
        maximum: 4,
        description: "PNG only: device pixels per CSS pixel, 1 (default) or 2 for a sharp picture.",
      },
      transparent: {
        type: "boolean",
        description: "PNG only: no white backdrop where the artboard paints nothing. Default false.",
      },
      path: {
        type: "string",
        description: "Where to save the file, relative to the project directory. The extension follows the format.",
      },
    }),
  },
  {
    name: "design_reference",
    handler: "reference",
    description: `Read one of the Molly Design reference documents: the taste checklist, the canvas.json index format, or a complete example canvas that passes design_check. Read the one that matches the job before your first artboard. Example: design_reference({"name": "taste"}). Available: ${Docs.names.join(", ")}.`,
    input: schema(
      { name: { type: "string", enum: [...Docs.names], description: "The document to read." } },
      ["name"],
    ),
  },
]

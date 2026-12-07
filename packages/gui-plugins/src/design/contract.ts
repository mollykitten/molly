import { Schema } from "effect"
import { Ipc } from "@opencode/plugin/gui"

/** One artboard as the server's `export` method gives it: its render document and its size. */
export const ExportPage = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  width: Schema.Finite,
  height: Schema.Finite,
  paper: Schema.optionalKey(Schema.Literals(["a4", "letter"])),
  flow: Schema.Boolean,
  html: Schema.String,
})

export type ExportPage = Schema.Schema.Type<typeof ExportPage>

export const ExportKind = Schema.Literals(["png", "pdf", "html", "zip"])

export type ExportKind = Schema.Schema.Type<typeof ExportKind>

/** What the window hands main to save. An absent key stays absent: `viewer: undefined` does not decode. */
export const SaveInput = Schema.Struct({
  kind: ExportKind,
  /** The canvas's title, the default file name. */
  title: Schema.String,
  boards: Schema.Array(ExportPage),
  /** The standalone viewer, for `html` and `zip`. */
  viewer: Schema.optionalKey(Schema.String),
  scale: Schema.Finite,
  transparent: Schema.Boolean,
})

export type SaveInput = Schema.Schema.Type<typeof SaveInput>

/**
 * Renders Molly Design artboards in the main process (`render.ts`) and saves them. Rendering needs Electron, so it lives
 * in main; the window gets the documents from the server and hands them over.
 */
export const DesignExport = Ipc.define({
  id: "design.export",
  methods: {
    /**
     * Renders one artboard for the agent's `design_export`: the file's bytes in base64, the scale used (lowered for a
     * very large artboard) and the errors the artboard showed.
     */
    render: {
      input: Schema.Struct({
        page: ExportPage,
        format: Schema.Literals(["png", "pdf"]),
        scale: Schema.Finite,
        transparent: Schema.Boolean,
      }),
      output: Schema.Struct({ data: Schema.String, scale: Schema.Finite, errors: Schema.Array(Schema.String) }),
    },
    /**
     * Asks where to save with the system dialog, then renders and writes: one PNG, or a folder of them for several
     * artboards; one PDF with a page per artboard; the HTML viewer; or a ZIP of all three. Null when the user cancels.
     */
    save: {
      input: SaveInput,
      output: Schema.NullOr(
        Schema.Union([
          Schema.Struct({
            /** What was written: a file, or the folder of several PNGs. */
            path: Schema.String,
            /** Errors the artboards showed while they rendered, each with its artboard. */
            errors: Schema.Array(Schema.String),
          }),
          /** Nothing was written: something the user did not agree to replace already has this name. */
          Schema.Struct({ taken: Schema.String }),
        ]),
      ),
    },
  },
})

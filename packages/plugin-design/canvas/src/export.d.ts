/** One artboard of an export, with the document the desktop renders. */
export interface ExportBoard {
  /** The artboard's file, its key in canvas.json. */
  key: string
  title: string
  /** Size in CSS pixels. */
  width: number
  height: number
  paper?: "a4" | "letter"
  /** A printed artboard of running text that takes several pages. */
  flow: boolean
  /** The render document: runtime and local assets inline, strict CSP. */
  html: string
}

export interface ExportIssue {
  path: string
  message: string
}

export function renderDocument(input: { source: string; support: string; filename: string; props?: object }): string

export function exportBoards(input: { canvasDir: string; support: string; boards?: readonly string[] }): {
  title: string
  boards: ExportBoard[]
  warnings: ExportIssue[]
}

export function exportHtml(input: { canvasDir: string; assets?: object }): {
  html: string
  title: string
  warnings: ExportIssue[]
}

export function exportName(title: string): string

export function exportErrors(error: unknown): string[]

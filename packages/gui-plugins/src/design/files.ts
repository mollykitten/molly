// What an export writes, apart from Electron: the names, and the files built from rendered artboards. `main.ts` asks for a
// path, renders with `render.ts` and writes what this returns.

import type { ExportKind, ExportPage } from "./contract"
import { zip } from "./zip"

/** Names Windows keeps for devices, with any extension. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

/** A name that is safe as a file name on every system; the same rule as `exportName` of the canvas engine. */
export function fileName(title: string, fallback = "Design") {
  const name = title
    .normalize("NFC")
    .replace(/\.dc\.html$/i, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 80)
    .replace(/[\s.]+$/, "")

  // `CON.png` cannot be written on Windows.
  return RESERVED.test(name) ? `${name}_` : name || fallback
}

/** What the save dialog proposes: a file with its extension, or a folder for several PNGs. */
export function target(kind: ExportKind, title: string, boards: readonly Pick<ExportPage, "key">[]) {
  if (kind === "png" && boards.length > 1) return { name: fileName(title), folder: true as const }
  const single = kind === "png" || (kind === "pdf" && boards.length === 1)
  const name = single && boards[0] ? fileName(boards[0].key) : fileName(title)

  return { name: `${name}.${kind}`, extension: kind, folder: false as const }
}

export interface Rendered {
  readonly data: Uint8Array
  readonly errors: readonly string[]
}

/** How main renders: `render.ts` in the app, stubs in tests. */
export interface Renderer {
  png(page: ExportPage): Promise<Rendered>
  pdf(page: ExportPage): Promise<Rendered>
  merge(parts: readonly Uint8Array[], title: string): Promise<Uint8Array>
}

/** The export: one file, or the files of a folder. */
export type Output =
  | { readonly type: "file"; readonly data: Uint8Array }
  | { readonly type: "folder"; readonly files: readonly { readonly name: string; readonly data: Uint8Array }[] }

/** `name`, or `name 2`, `name 3`… when an earlier file took it; two artboards can share a name once it is made safe. */
function unique(taken: Set<string>, name: string, extension: string) {
  let candidate = `${name}.${extension}`

  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${name} ${n}.${extension}`
  taken.add(candidate.toLowerCase())

  return candidate
}

/**
 * Renders the artboards one after another (one hidden window at a time) and packs them. The errors the artboards showed
 * come back with the artboard's title; they do not stop the export.
 */
export async function build(
  input: {
    readonly kind: ExportKind
    readonly title: string
    readonly boards: readonly ExportPage[]
    readonly viewer?: string
  },
  render: Renderer,
): Promise<{ output: Output; errors: string[] }> {
  const errors: string[] = []

  const note = (page: ExportPage, rendered: Rendered) => {
    for (const error of rendered.errors) errors.push(`${page.title}: ${error}`)

    return rendered.data
  }

  const viewer = () => {
    if (input.viewer === undefined) throw new Error("The HTML viewer is missing.")

    return new TextEncoder().encode(input.viewer)
  }

  const pngs = async () => {
    const taken = new Set<string>()
    const files: { name: string; data: Uint8Array }[] = []

    for (const page of input.boards) files.push({ name: unique(taken, fileName(page.key), "png"), data: note(page, await render.png(page)) })

    return files
  }

  const pdf = async () => {
    const parts: Uint8Array[] = []

    for (const page of input.boards) parts.push(note(page, await render.pdf(page)))

    return parts.length === 1 ? parts[0]! : render.merge(parts, input.title)
  }

  if (input.kind !== "html" && input.boards.length === 0) throw new Error("There are no artboards to export.")

  if (input.kind === "html") return { output: { type: "file", data: viewer() }, errors }

  if (input.kind === "pdf") return { output: { type: "file", data: await pdf() }, errors }

  if (input.kind === "png") {
    const files = await pngs()

    return { output: files.length === 1 ? { type: "file", data: files[0]!.data } : { type: "folder", files }, errors }
  }

  // ZIP: a folder named after the canvas, with a PNG per artboard, the PDF and the viewer.
  const root = fileName(input.title)

  const entries = [
    ...(await pngs()).map((file) => ({ name: `${root}/${file.name}`, data: file.data })),
    { name: `${root}/${root}.pdf`, data: await pdf() },
    { name: `${root}/${root}.html`, data: viewer() },
  ]

  return { output: { type: "file", data: zip(entries) }, errors }
}

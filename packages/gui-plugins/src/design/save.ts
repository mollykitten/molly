import { lstat, mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { Option, Schema } from "effect"
import type { Output } from "./files"

// Where an export lands, and how it is written. The Save dialog asks before it replaces a file the user picked by name;
// anything the dialog never asked about (a name the extension was added to, the PNGs inside a folder) is only created,
// never replaced.

/** The place the user picked. */
export interface Place {
  /** The file, or the folder of several PNGs. */
  readonly path: string
  /** A folder of files rather than one file. */
  readonly folder: boolean
  /** The dialog asked about replacing this file and the user agreed. */
  readonly replace: boolean
}

/**
 * The place for what the dialog answered. The dialog asked about replacing the name as typed; a name the extension is
 * added to afterwards was never asked about, so it is only created, never replaced.
 */
export function placeFor(picked: string, proposed: { readonly folder: true } | { readonly folder: false; readonly extension: string }): Place {
  if (proposed.folder) return { path: picked, folder: true, replace: false }
  const ext = `.${proposed.extension}`

  if (path.extname(picked).toLowerCase() === ext) return { path: picked, folder: false, replace: true }

  return { path: picked + ext, folder: false, replace: false }
}

/** Written to `path`, or not written because something is already there under the name the user picked. */
export type Written = { readonly path: string } | { readonly taken: string }

/** The `code` of a failed file system call (`ENOENT`, `EEXIST`, ...), read from whatever was thrown. */
const failure = Schema.decodeUnknownOption(Schema.Struct({ code: Schema.String }))

const code = (thrown: Option.Option<{ readonly code: string }>) => Option.getOrUndefined(thrown)?.code

async function kind(file: string) {
  const stat = await lstat(file).catch((error) => {
    if (code(failure(error)) === "ENOENT") return undefined
    throw error
  })

  if (!stat) return "none"

  return stat.isDirectory() ? "folder" : "other"
}

/**
 * Whether the place can take the export, checked before anything renders: a file nobody agreed to replace, or a
 * folder name that is a file, stops the export at once instead of after a long render.
 */
export async function free(place: Place) {
  const found = await kind(place.path)

  if (place.folder) return found !== "other"

  return found === "none" || (place.replace && found === "other")
}

/** `Main.png`, then `Main 2.png`, `Main 3.png`, ...; a folder's name is counted whole (`v1.2 Menu 2`). */
export function numbered(name: string, n: number, folder = false) {
  if (n < 2) return name
  const ext = folder ? "" : path.extname(name)

  return `${name.slice(0, name.length - ext.length)} ${n}${ext}`
}

/**
 * The name the Save dialog proposes for a folder export: the first one not in `dir`. Proposing a folder that exists
 * opens the dialog inside it, and the export would land in a new "Untitled" folder there.
 */
export async function freeFolderName(dir: string, name: string) {
  for (let n = 1; n < 1000; n++) {
    const candidate = numbered(name, n, true)

    if ((await kind(path.join(dir, candidate))) === "none") return candidate
  }

  return name
}

/** Creates `name` in `dir` under the first number nobody has taken. */
async function createIn(dir: string, name: string, data: Uint8Array) {
  for (let n = 1; ; n++) {
    const file = path.join(dir, numbered(name, n))

    try {
      await writeFile(file, data, { flag: "wx" })

      return
    } catch (error) {
      if (code(failure(error)) !== "EEXIST" || n >= 999) throw error
    }
  }
}

/** Writes the export. Something that appeared under the picked name meanwhile is answered as taken, never replaced. */
export async function write(place: Place, output: Output): Promise<Written> {
  const taken = { taken: path.basename(place.path) }

  try {
    if (output.type === "file") {
      await writeFile(place.path, output.data, { flag: place.replace ? "w" : "wx" })

      return { path: place.path }
    }

    await mkdir(place.path, { recursive: true })

    for (const file of output.files) await createIn(place.path, file.name, file.data)

    return { path: place.path }
  } catch (error) {
    const why = code(failure(error))

    if (why === "EEXIST" || why === "ENOTDIR" || why === "EISDIR") return taken
    throw error
  }
}

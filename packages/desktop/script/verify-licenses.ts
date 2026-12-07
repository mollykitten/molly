import { readFile, stat } from "node:fs/promises"
import path from "node:path"

// The files a Molly build has to carry in Contents/Resources/licenses, and what each must at least say. afterPack runs
// this on the app before it is signed; script/molly-release/check-licenses.sh makes the same check on the app in the DMG.
type Need = { file: string; mentions?: string }

const OWN: Need[] = [
  { file: "LICENSE", mentions: "MIT License" },
  { file: "THIRD_PARTY_NOTICES.txt", mentions: "Copyright (c) 2025 opencode" },
]

const ELECTRON: Need[] = [{ file: "LICENSE.electron.txt" }, { file: "LICENSES.chromium.html" }]

/**
 * Throws when a license file is missing or empty. `electron` is false where the Electron zip keeps its own license files
 * outside Resources/licenses (Windows and Linux).
 */
export async function verifyLicenses(dir: string, electron = true) {
  const problems: string[] = []

  for (const item of [...OWN, ...(electron ? ELECTRON : [])]) {
    const file = path.join(dir, item.file)
    const info = await stat(file).catch(() => undefined)

    if (!info?.isFile()) problems.push(`${item.file} is missing`)
    else if (info.size === 0) problems.push(`${item.file} is empty`)
    else if (item.mentions && !(await readFile(file, "utf8")).includes(item.mentions))
      problems.push(`${item.file} does not contain "${item.mentions}"`)
  }

  if (problems.length > 0) throw new Error(`License files in ${dir}: ${problems.join("; ")}`)
}

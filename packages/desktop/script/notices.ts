import { copyFile, mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { getCurrentCli } from "./utils"

// The license files Molly ships in Contents/Resources/licenses (next to the other resources on Windows and Linux):
//   LICENSE                 Molly and OpenCode, MIT
//   THIRD_PARTY_NOTICES.txt the bundled resources (fonts, BetterOffice, Rust crates), the Bun runtime and every npm
//                           package the desktop app and the CLI can bundle, with name, version, license and text
// LICENSE.electron.txt and LICENSES.chromium.html come from the Electron zip, see afterPack in electron-builder.config.ts.
// docs/molly/release.md describes the whole set.
const desktopDir = path.resolve(import.meta.dir, "..")

const repoRoot = path.resolve(desktopDir, "../..")

export const LICENSES_DIR = path.join(desktopDir, "resources", "licenses")

// Build and test tooling that a workspace package lists in devDependencies. Nothing here ends up in a bundle, and
// neither does what only it depends on, so the walk does not enter these.
const BUILD_ONLY = [
  /^@types\//,
  /^@tsconfig\//,
  /^@typescript\//,
  /^@vitejs\//,
  /^@happy-dom\//,
  /^@playwright\//,
  /^@opencode\/script$/,
  /^@sentry\/vite-plugin$/,
  /^@tailwindcss\/vite$/,
  /^@brendonovich\/vite-plugin-opencode$/,
  /^@hona\/strobe$/,
  /^(typescript|vite|electron|electron-vite|electron-builder|app-builder-lib|drizzle-kit|happy-dom|playwright|tailwindcss)$/,
  /^vite-plugin-/,
]

// What each walk starts from. The renderer and main bundles are built by Vite, the CLI by Bun, so both closures are
// walked from the package.json files instead of read back from a bundler.
const ROOTS = ["packages/desktop", "packages/cli"]

const LICENSE_FILE = /^(licen[cs]e|licen[cs]es|copying|notice|patents)(\.[^.]+)?$/i

export type Package = {
  name: string
  version: string
  license: string
  repository: string | undefined
  texts: Array<{ file: string; text: string }>
}

type Manifest = {
  name?: string
  version?: string
  license?: string | { type?: string }
  licenses?: Array<{ type?: string }>
  repository?: string | { url?: string }
  os?: string[]
  cpu?: string[]
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

async function manifestOf(dir: string): Promise<Manifest | undefined> {
  try {
    // SAFETY: a package.json is JSON of this shape; every field is optional and read defensively below.
    return JSON.parse(await readFile(path.join(dir, "package.json"), "utf8")) as Manifest
  } catch {
    return undefined
  }
}

// Node resolution from a real directory: the nearest node_modules/<name> going up. Bun's isolated installs keep a
// package's dependencies beside it in .bun/<pkg>@<version>/node_modules, so this finds them from the real path.
async function resolveFrom(dir: string, name: string): Promise<string | undefined> {
  for (let current = dir; ; current = path.dirname(current)) {
    const candidate = path.join(current, "node_modules", name)
    const real = await realpath(candidate).catch(() => undefined)

    if (real && (await manifestOf(real))) return real

    if (path.dirname(current) === current) return undefined
  }
}

const isWorkspace = (dir: string) => !dir.split(path.sep).includes("node_modules")

function licenseId(manifest: Manifest) {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- npm allows a string or a { type } object here, and nothing else says which
  if (typeof manifest.license === "string") return manifest.license

  if (manifest.license?.type) return manifest.license.type

  const types = manifest.licenses?.flatMap((item) => (item.type ? [item.type] : []))

  return types?.length ? types.join(" OR ") : "UNKNOWN"
}

function repositoryOf(manifest: Manifest) {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- npm allows a URL string or a { url } object here
  const value = typeof manifest.repository === "string" ? manifest.repository : manifest.repository?.url

  return value?.replace(/^git\+/, "").replace(/\.git$/, "")
}

async function textsOf(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name)).map((entry) => entry.name)

  return Promise.all(
    files.sort().map(async (file) => ({ file, text: (await readFile(path.join(dir, file), "utf8")).trim() })),
  )
}

/**
 * Every npm package the desktop app (main, preload, renderer, node_modules in the asar) and the CLI can bundle, found by
 * walking dependencies from `packages/desktop` and `packages/cli`. Workspace packages are Molly's own code and are
 * walked but not listed; they also contribute their devDependencies, because the renderer's bundled libraries sit in
 * devDependencies there. A package built for another platform than the one packaged is skipped. The result is a superset
 * of what ends up in the bundle: a license notice for software that is not shipped does no harm, a missing one does.
 */
export async function collectPackages(options?: { root?: string; roots?: string[]; os?: string; cpu?: string }) {
  const root = options?.root ?? repoRoot
  const target = getCurrentCli()
  const platform = options?.os ?? target.os
  const arch = options?.cpu ?? target.cpu
  const seen = new Set<string>()
  const found = new Map<string, Package>()

  const visit = async (dir: string): Promise<void> => {
    if (seen.has(dir)) return
    seen.add(dir)

    const manifest = await manifestOf(dir)

    if (!manifest) return

    if (!isWorkspace(dir)) {
      // `os` and `cpu` hold allow lists, or deny entries with a leading "!".
      const allows = (list: string[] | undefined, value: string) =>
        !list || (list.some((item) => !item.startsWith("!")) ? list.includes(value) : !list.includes(`!${value}`))

      if (!allows(manifest.os, platform) || !allows(manifest.cpu, arch)) return
      const version = manifest.version ?? "0.0.0"
      const name = manifest.name ?? path.basename(dir)

      found.set(`${name}@${version}`, {
        name,
        version,
        license: licenseId(manifest),
        repository: repositoryOf(manifest),
        texts: await textsOf(dir),
      })
    }

    const names = Object.keys({
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
      ...(isWorkspace(dir) ? manifest.devDependencies : undefined),
    }).filter((name) => !BUILD_ONLY.some((pattern) => pattern.test(name)))

    const children = await Promise.all(names.map((name) => resolveFrom(dir, name)))

    // Sequential: `seen` must see a directory before another branch walks into it.
    for (const child of children) if (child) await visit(child)
  }

  for (const item of options?.roots ?? ROOTS) await visit(await realpath(path.join(root, item)))

  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

const rule = "=".repeat(80)

export function renderPackages(packages: Package[]) {
  const out = [`${rule}\nnpm packages (${packages.length})\n${rule}`]

  for (const item of packages) {
    const head = [`${item.name}@${item.version}`, `License: ${item.license}`]

    if (item.repository) head.push(`Source: ${item.repository}`)
    out.push(
      [
        head.join("\n"),
        ...(item.texts.length
          ? item.texts.map((entry) => entry.text)
          : [`(this package ships no license file; its package.json declares ${item.license})`]),
      ].join("\n\n"),
    )
  }

  return out.join("\n\n" + "-".repeat(80) + "\n\n")
}

/** Names of the packages that ship no license text at all, so a release can see how many there are. */
export const withoutText = (packages: Package[]) => packages.filter((item) => item.texts.length === 0)

// The About page keeps its curated notices (OpenCode, fonts, BetterOffice, Rust crates) in the app package. They are
// read from there so the file in the bundle and the dialog never differ. Vite resolves `?raw`, Bun does not.
async function loadAppNotices() {
  const { plugin } = await import("bun")

  plugin({
    name: "molly-notices:raw",
    setup(build) {
      build.onResolve({ filter: /\?raw$/ }, (args) => ({
        path: path.resolve(path.dirname(args.importer), args.path.replace(/\?raw$/, "")),
        namespace: "raw",
      }))
      build.onLoad({ filter: /.*/, namespace: "raw" }, async (args) => ({
        contents: `export default ${JSON.stringify(await readFile(args.path, "utf8"))}`,
        loader: "js",
      }))
    },
  })

  const dir = path.join(repoRoot, "packages/app/src/settings/about/notices")

  const [{ notices, crateNotices }, { fonts }] = await Promise.all([
    import(`${dir}/notices.ts`),
    import(`${dir}/fonts.ts`),
  ])

  return { notices, crateNotices, fonts }
}

type Loaded = Awaited<ReturnType<typeof loadAppNotices>>

export function renderBundled({ notices, crateNotices, fonts }: Loaded) {
  const shown = new Set<string>()

  const entry = (item: Loaded["notices"][number]) => {
    const head = [item.name, `License: ${item.license}`]

    if (item.url) head.push(`Source: ${item.url}`)
    const text = shown.has(item.text) ? "(the license text is printed above)" : item.text.trim()
    shown.add(item.text)

    return [head.join("\n"), item.notice, text].join("\n\n")
  }

  const families = fonts.families.map((item: Loaded["fonts"]["families"][number]) =>
    [`${item.name} (${item.url})`, ...item.copyright].join("\n"),
  )

  const crates = crateNotices.crates.map((item: Loaded["crateNotices"]["crates"][number]) =>
    [
      `${item.name} ${item.version}`,
      `License: ${item.license}`,
      item.repository,
      ...item.copyright,
      `License text: ${item.texts.join(", ")}`,
    ].join("\n"),
  )

  const texts = crateNotices.texts.map(
    (item: Loaded["crateNotices"]["texts"][number]) => `${item.id}: ${item.title}\n\n${item.text.trim()}`,
  )

  return [
    `${rule}\nBundled resources\n${rule}`,
    ...notices.map(entry),
    `Office preview fonts, each under the SIL Open Font License 1.1 printed above\n\n${families.join("\n\n")}`,
    `${rule}\nRust crates compiled into the Office engines (${crates.length})\n${rule}`,
    crates.join("\n\n"),
    `${rule}\nLicense texts of the Rust crates\n${rule}`,
    texts.join("\n\n" + "-".repeat(80) + "\n\n"),
  ].join("\n\n")
}

// Bun's license file, kept in the repository; the compiled CLI embeds the Bun runtime.
const BUN_LICENSE = path.join(desktopDir, "licenses", "bun-LICENSE.md")

export async function generateNotices(dir = LICENSES_DIR) {
  const [packages, loaded, bun] = await Promise.all([
    collectPackages(),
    loadAppNotices(),
    readFile(BUN_LICENSE, "utf8"),
  ])

  const body = [
    "Molly includes the software below. Each project's license text is reproduced as it ships.",
    "Molly is a fork of OpenCode and ships under its MIT License, see the LICENSE file next to this one.",
    "Electron and Chromium: LICENSE.electron.txt and LICENSES.chromium.html in this folder.",
    renderBundled(loaded),
    `${rule}\nBun runtime (embedded in the opencode CLI)\n${rule}\n\n${bun.trim()}`,
    renderPackages(packages),
  ].join("\n\n")

  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  await copyFile(path.join(repoRoot, "LICENSE"), path.join(dir, "LICENSE"))
  await writeFile(path.join(dir, "THIRD_PARTY_NOTICES.txt"), body + "\n")

  return { packages, bytes: Buffer.byteLength(body) }
}

if (import.meta.main) {
  const { packages, bytes } = await generateNotices()
  const missing = withoutText(packages)

  console.log(`licenses: ${packages.length} npm packages, ${(bytes / 1024).toFixed(0)} KiB, ${LICENSES_DIR}`)

  if (missing.length > 0)
    console.log(`licenses: ${missing.length} without a license file: ${missing.map((item) => item.name).join(", ")}`)
}

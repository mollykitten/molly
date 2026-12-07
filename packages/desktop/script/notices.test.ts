import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { collectPackages, generateNotices, renderPackages, withoutText } from "./notices"
import { verifyLicenses } from "./verify-licenses"

async function pkg(
  root: string,
  dir: string,
  manifest: Record<string, string | string[] | Record<string, string>>,
  files: Record<string, string> = {},
) {
  await mkdir(path.join(root, dir), { recursive: true })
  await writeFile(path.join(root, dir, "package.json"), JSON.stringify(manifest))
  await Promise.all(Object.entries(files).map(([file, text]) => writeFile(path.join(root, dir, file), text)))
}

test("collects what a workspace package can bundle and nothing else", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "molly-notices-"))

  try {
    await pkg(root, "packages/app", {
      name: "@opencode/app",
      version: "1.0.0",
      dependencies: { a: "1.0.0" },
      devDependencies: { b: "1.0.0", vite: "1.0.0", "@types/node": "1.0.0", mac: "1.0.0", win: "1.0.0" },
    })
    const modules = "packages/app/node_modules"
    await pkg(
      root,
      `${modules}/a`,
      { name: "a", version: "1.0.0", license: "MIT", dependencies: { c: "1.0.0" } },
      {
        LICENSE: "Copyright (c) A authors\n",
        "NOTICE.md": "a notice\n",
        "README.md": "not a license\n",
      },
    )
    await pkg(root, `${modules}/b`, { name: "b", version: "2.0.0", licenses: [{ type: "ISC" }] })
    await pkg(
      root,
      `${modules}/c`,
      { name: "c", version: "3.0.0", license: { type: "Apache-2.0" } },
      { COPYING: "c text" },
    )
    await pkg(root, `${modules}/vite`, { name: "vite", version: "1.0.0", license: "MIT", dependencies: { c: "1.0.0" } })
    await pkg(root, `${modules}/@types/node`, { name: "@types/node", version: "1.0.0" })
    await pkg(root, `${modules}/mac`, { name: "mac", version: "1.0.0", license: "MIT", os: ["darwin"], cpu: ["arm64"] })
    await pkg(root, `${modules}/win`, { name: "win", version: "1.0.0", license: "MIT", os: ["win32"] })

    const packages = await collectPackages({ root, roots: ["packages/app"], os: "darwin", cpu: "arm64" })

    expect(packages.map((item) => `${item.name}@${item.version}`)).toEqual([
      "a@1.0.0",
      "b@2.0.0",
      "c@3.0.0",
      "mac@1.0.0",
    ])
    expect(packages.map((item) => item.license)).toEqual(["MIT", "ISC", "Apache-2.0", "MIT"])
    expect(packages[0]?.texts.map((entry) => entry.file)).toEqual(["LICENSE", "NOTICE.md"])
    // A package without a license file is counted, and its entry says so instead of printing an empty text.
    expect(withoutText(packages).map((item) => item.name)).toEqual(["b", "mac"])
    expect(renderPackages(packages)).toContain("b@2.0.0\nLicense: ISC\n\n(this package ships no license file")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the generated notices carry OpenCode's license and the packages the apps bundle", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "molly-licenses-"))

  try {
    const { packages } = await generateNotices(dir)
    const names = new Set(packages.map((item) => item.name))
    const notices = await readFile(path.join(dir, "THIRD_PARTY_NOTICES.txt"), "utf8")

    expect(packages.length).toBeGreaterThan(100)

    // The renderer's libraries are devDependencies of the workspace packages; the main process and CLI use effect.
    for (const name of ["effect", "solid-js", "@kobalte/core", "electron-log"]) expect(names.has(name)).toBe(true)

    // Tooling and Molly's own packages are not listed.
    for (const name of ["vite", "typescript", "electron", "electron-builder", "@opencode/app"])
      expect(names.has(name)).toBe(false)

    expect(await readFile(path.join(dir, "LICENSE"), "utf8")).toContain("Copyright (c) 2025 opencode")
    expect(notices).toContain("Copyright (c) 2025 opencode")
    expect(notices).toContain("Bun runtime")
    expect(notices).toContain("Nerd Fonts")
    expect(notices).toContain("effect@")
    // Electron's own two files are added by afterPack, so only Molly's are required here.
    await verifyLicenses(dir, false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)

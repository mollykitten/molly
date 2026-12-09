#!/usr/bin/env bun
// Writes <zip>.blockmap, the block map electron-updater uses to download only the changed parts of the next update,
// with electron-builder's own builder. script/molly-release.sh runs it in its `feed` stage, after signing: it loads
// app-builder-lib from node_modules, so it must not run while the Developer ID key is in an unlocked keychain. It also
// checks that latest-mac.yml beside the zip describes this zip, so the feed never points at another build.
//
//   bun script/molly-release/blockmap.ts <dir with latest-mac.yml and the zip it names>
import { createRequire } from "node:module"
import path from "node:path"

const dir = process.argv[2]

if (!dir) throw new Error("usage: blockmap.ts <dir with latest-mac.yml>")
const feed = await Bun.file(path.join(dir, "latest-mac.yml")).text()
const field = (name: string) => feed.match(new RegExp(`^\\s*${name}: (.+)$`, "m"))?.[1]
const name = field("path")

if (!name) throw new Error(`latest-mac.yml in ${dir} names no zip`)
const zip = path.join(dir, name)
// app-builder-lib is a dependency of the desktop package; resolve it from there.
const { buildBlockMap } = createRequire(path.join(import.meta.dir, "../../packages/desktop/package.json"))(
  "app-builder-lib/out/targets/blockmap/blockmap",
)
const info: { sha512: string; size: number } = await buildBlockMap(zip, "gzip", `${zip}.blockmap`)

if (info.sha512 !== field("sha512") || String(info.size) !== field("size"))
  throw new Error(`latest-mac.yml does not describe ${name}: sha512 ${info.sha512}, size ${info.size}`)
console.error(`molly-release: wrote ${name}.blockmap`)
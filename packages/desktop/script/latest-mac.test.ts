import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"

const script = path.resolve(import.meta.dir, "../../../script/molly-release/latest-mac.sh")

// The parser electron-updater itself reads latest-mac.yml with, so the test reads the feed as installed apps do.
const { load } = createRequire(import.meta.resolve("electron-updater"))("js-yaml")

// Notes whose first line is indented and that hold blank lines: without an explicit indentation indicator the block
// scalar takes its indentation from the first line and the rest of the notes break the YAML.
const notes = ["    indented first line", "", "- **Updates.** `x: y` & \"quotes\" #not-a-comment", "", "  - nested"].join("\n")

test.each([
  { name: "with notes", notes: `${notes}\n`, expected: notes },
  { name: "without notes", notes: undefined, expected: undefined },
])("latest-mac.sh writes a feed electron-updater can read, $name", async (row) => {
  const dir = await mkdtemp(path.join(tmpdir(), "molly-feed-"))

  try {
    const zip = path.join(dir, "Molly-0.4.0-arm64-mac.zip")
    await writeFile(zip, "not really a zip")
    const args = row.notes === undefined ? [] : [path.join(dir, "notes.md")]

    if (row.notes !== undefined) await writeFile(path.join(dir, "notes.md"), row.notes)
    const run = Bun.spawn(["bash", script, zip, "0.4.0", ...args], { stderr: "pipe" })
    expect({ code: await run.exited, stderr: await new Response(run.stderr).text() }).toEqual({ code: 0, stderr: "" })
    const feed = load(await Bun.file(path.join(dir, "latest-mac.yml")).text())
    const sha512 = new Bun.CryptoHasher("sha512").update(await Bun.file(zip).arrayBuffer()).digest("base64")

    expect(feed).toMatchObject({
      version: "0.4.0",
      path: "Molly-0.4.0-arm64-mac.zip",
      sha512,
      files: [{ url: "Molly-0.4.0-arm64-mac.zip", sha512, size: 16 }],
    })
    expect(feed.releaseNotes).toBe(row.expected)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
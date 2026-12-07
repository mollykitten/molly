import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { verifyLicenses } from "./verify-licenses"

const gate = path.resolve(import.meta.dir, "../../../script/molly-release/check-licenses.sh")

const complete = {
  LICENSE: "MIT License\n\nCopyright (c) 2025 opencode\n",
  "THIRD_PARTY_NOTICES.txt": "Copyright (c) 2025 opencode\n",
  "LICENSE.electron.txt": "Electron\n",
  "LICENSES.chromium.html": "<html></html>\n",
}

async function folder(files: Record<string, string>) {
  const dir = await mkdtemp(path.join(tmpdir(), "molly-gate-"))
  await Promise.all(Object.entries(files).map(([file, text]) => writeFile(path.join(dir, file), text)))

  return dir
}

async function shell(dir: string, ...args: string[]) {
  const run = Bun.spawn(["bash", gate, dir, ...args], { stdout: "pipe", stderr: "pipe" })
  const [stderr, code] = await Promise.all([new Response(run.stderr).text(), run.exited])

  return { stderr, code }
}

const cases = [
  { name: "a complete folder", files: complete, problem: undefined },
  {
    name: "a missing file",
    files: { ...complete, "THIRD_PARTY_NOTICES.txt": undefined },
    problem: "THIRD_PARTY_NOTICES.txt is missing",
  },
  {
    name: "an empty file",
    files: { ...complete, "LICENSES.chromium.html": "" },
    problem: "LICENSES.chromium.html is empty",
  },
  {
    name: "notices without OpenCode",
    files: { ...complete, "THIRD_PARTY_NOTICES.txt": "x\n" },
    problem: "does not contain",
  },
]

test.each(cases)(
  "the license gate in the build and in the release script agree on $name",
  async ({ files, problem }) => {
    const present = Object.fromEntries(
      Object.entries(files).flatMap(([file, text]) => (text === undefined ? [] : [[file, text]])),
    )

    const dir = await folder(present)

    try {
      const built = await verifyLicenses(dir).then(
        () => undefined,
        (error: Error) => error.message,
      )

      const released = await shell(dir)

      if (!problem) {
        expect(built).toBeUndefined()
        expect(released.code).toBe(0)

        return
      }

      expect(built).toContain(problem)
      expect(released.code).toBe(1)
      expect(released.stderr).toContain(problem)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
)

test("Windows and Linux builds keep Electron's files elsewhere", async () => {
  const { "LICENSE.electron.txt": _a, "LICENSES.chromium.html": _b, ...own } = complete
  const dir = await folder(own)

  try {
    await expect(verifyLicenses(dir)).rejects.toThrow("LICENSE.electron.txt is missing")
    await verifyLicenses(dir, false)
    expect((await shell(dir, "--no-electron")).code).toBe(0)
    expect((await shell(dir)).code).toBe(1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("the release gate fails on a missing folder", async () => {
  const result = await shell(path.join(tmpdir(), "molly-no-such-licenses"))

  expect(result.code).toBe(1)
  expect(result.stderr).toContain("LICENSE is missing")
})

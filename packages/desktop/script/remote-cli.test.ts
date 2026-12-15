import { expect, test } from "bun:test"
import { chmod, mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

const script = path.resolve(import.meta.dir, "../../../script/molly-release/remote-cli.sh")

const names = ["linux-x64-baseline", "linux-arm64", "linux-x64-baseline-musl", "linux-arm64-musl", "darwin-arm64"]

async function run(args: string[]) {
  const child = Bun.spawn(["bash", script, ...args], { stdout: "pipe", stderr: "pipe" })

  return {
    code: await child.exited,
    stdout: await new Response(child.stdout).text(),
    stderr: await new Response(child.stderr).text(),
  }
}

async function sha256(file: string) {
  return new Bun.CryptoHasher("sha256").update(await Bun.file(file).arrayBuffer()).digest("hex")
}

// The app's license files, as script/notices.ts writes them.
async function licenses(dir: string) {
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, "LICENSE"), "MIT License\n")
  await writeFile(path.join(dir, "THIRD_PARTY_NOTICES.txt"), "Copyright (c) 2025 opencode\n")

  return dir
}

// A CLI package as build.ts lays it out, with a shell script standing in for the binary.
async function cliPackage(dir: string, version: string) {
  await mkdir(path.join(dir, "bin"), { recursive: true })
  await writeFile(path.join(dir, "bin", "opencode"), `#!/bin/sh\necho ${version}\n`)
  await chmod(path.join(dir, "bin", "opencode"), 0o700)
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "@opencode/cli-linux-arm64", version }))

  return dir
}

// The script runs on the macOS machine that builds the release: bsdtar, BSD stat and plutil.
test.skipIf(process.platform !== "darwin")("remote-cli.sh names the targets the app installs", async () => {
  expect((await run(["targets"])).stdout.trim().split(" ")).toEqual(names)
})

test.skipIf(process.platform !== "darwin")("remote-cli.sh archives, writes the manifest and checks it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "molly-remote-cli-test-"))

  try {
    const source = await cliPackage(path.join(dir, "cli"), "0.5.0")
    const texts = await licenses(path.join(dir, "licenses"))
    const file = "molly-cli-0.5.0-linux-arm64.tgz"
    const archive = path.join(dir, file)
    expect(await run(["archive", source, archive, texts])).toEqual({ code: 0, stdout: "", stderr: "" })

    // The same input gives the same bytes, whatever the files' times and modes were.
    await utimes(path.join(source, "bin", "opencode"), new Date(0), new Date(0))
    await chmod(path.join(source, "bin", "opencode"), 0o755)
    const again = path.join(dir, "again.tgz")
    expect((await run(["archive", source, again, texts])).code).toBe(0)
    expect(await sha256(again)).toBe(await sha256(archive))

    // Exactly these files: no AppleDouble `._*` entries, the binary executable for everyone, owned by nobody special.
    const listing = Bun.spawnSync(["tar", "--numeric-owner", "-tvzf", archive]).stdout.toString().trim().split("\n")
    expect(listing.map((line) => line.split(/\s+/).filter((_, index) => index === 0 || index === 2 || index === 3))).toEqual(
      [
        ["-rwxr-xr-x", "0", "0"],
        ["-rw-r--r--", "0", "0"],
        ["-rw-r--r--", "0", "0"],
        ["-rw-r--r--", "0", "0"],
      ],
    )
    expect(Bun.spawnSync(["tar", "-tzf", archive]).stdout.toString().trim().split("\n")).toEqual([
      "package/bin/opencode",
      "package/package.json",
      "package/LICENSE",
      "package/THIRD_PARTY_NOTICES",
    ])

    // An unpacked archive is a package directory too: the signing step makes the darwin one again from it.
    const unpacked = path.join(dir, "unpacked")
    await mkdir(unpacked)
    expect(Bun.spawnSync(["tar", "-xzf", archive, "-C", unpacked]).exitCode).toBe(0)
    expect((await run(["archive", path.join(unpacked, "package"), again])).code).toBe(0)
    expect(await sha256(again)).toBe(await sha256(archive))

    expect((await run(["manifest", dir, "0.5.0", "linux-arm64"])).code).toBe(0)
    const manifest = path.join(dir, "remote-cli.json")
    expect(await Bun.file(manifest).json()).toEqual({
      version: "0.5.0",
      baseUrl: "https://github.com/mollykitten/molly/releases/download/molly-v0.5.0/",
      targets: { "linux-arm64": { file, sha256: await sha256(archive), size: Bun.file(archive).size } },
    })

    const check = (version: string, ...targets: string[]) => run(["check", manifest, dir, version, ...targets])
    expect(await check("0.5.0", "linux-arm64")).toEqual({ code: 0, stdout: "", stderr: "" })
    expect((await check("0.5.1", "linux-arm64")).stderr).toContain("is for version '0.5.0'")
    expect((await check("0.5.0", "linux-arm64", "darwin-arm64")).stderr).toContain("does not list")

    // A changed archive, and one whose CLI reports another version than the app's.
    await cliPackage(source, "0.4.0")
    expect((await run(["archive", source, archive, texts])).code).toBe(0)
    expect((await check("0.5.0", "linux-arm64")).stderr).toContain("sha256")
    expect((await run(["manifest", dir, "0.5.0", "linux-arm64"])).code).toBe(0)
    expect((await check("0.5.0", "linux-arm64")).stderr).toContain("holds version '0.4.0'")

    // Without the license files there is no archive, and one that lacks them fails the check.
    expect((await run(["archive", source, again])).stderr).toContain("LICENSE")
    expect(Bun.spawnSync(["tar", "-czf", archive, "-C", path.join(dir, "unpacked"), "package/package.json"]).exitCode).toBe(0)
    expect((await run(["manifest", dir, "0.5.0", "linux-arm64"])).code).toBe(0)
    expect((await check("0.5.0", "linux-arm64")).stderr).toContain("has no LICENSE")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

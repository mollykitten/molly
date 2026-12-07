import { describe, expect, test } from "bun:test"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { mollyAppId, type MollyChannel } from "../shared/molly-identity"
import {
  failureNoticeFor,
  isSkippedEntry,
  legacyAppId,
  MIGRATION_MARKER,
  migrateUserData,
} from "./molly-user-data-migration"

function withAppData(run: (appData: string) => void) {
  const root = mkdtempSync(path.join(tmpdir(), "molly-user-data-migration-"))

  try {
    run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function write(file: string, content = "x") {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content)
}

// The shape of a real `ai.molly.desktop` directory, smaller.
function seedLegacy(dir: string) {
  write(path.join(dir, "Local State"), '{"os_crypt":{}}')
  write(path.join(dir, "Preferences"), "{}")
  write(path.join(dir, "Cookies"), "cookies")
  write(path.join(dir, "Cookies-journal"), "")
  write(path.join(dir, "drafts.sqlite"), "drafts")
  write(path.join(dir, "opencode.settings"), '{"theme":"dark"}')
  write(path.join(dir, "window-state-1.json"), "{}")
  write(path.join(dir, "Local Storage", "leveldb", "000003.log"), "ls")
  write(path.join(dir, "browser-history", "history.sqlite"), "history")
  write(path.join(dir, "Partitions", "opencode-browser", "Cookies"), "pane cookies")
  write(path.join(dir, "Partitions", "opencode-browser", "Cache", "Cache_Data", "index"), "cache")
  write(path.join(dir, "Partitions", "opencode-browser", "Code Cache", "js", "index"), "cache")
  write(path.join(dir, "Cache", "Cache_Data", "index"), "cache")
  write(path.join(dir, "Code Cache", "js", "index"), "cache")
  write(path.join(dir, "GPUCache", "index"), "cache")
  write(path.join(dir, "DawnGraphiteCache", "index"), "cache")
  write(path.join(dir, "GraphiteDawnCache", "index"), "cache")
  write(path.join(dir, "Crashpad", "settings.dat"), "crash")
  write(path.join(dir, "compile-cache", "v8"), "bytecode")
  write(path.join(dir, "cli", "0.4.0-arm64", "opencode"), "binary")
  write(path.join(dir, "logs", "2026-12-01", "main.log"), "log")
  write(path.join(dir, "lockfile"), "")
  // Someone's data that happens to use the names skipped at the top level.
  write(path.join(dir, "browser-history", "logs", "visits.json"), "visits")
  write(path.join(dir, "Partitions", "opencode-browser", "cli", "state.json"), "pane cli")
  symlinkSync("host-2147483646", path.join(dir, "SingletonLock"))
  symlinkSync("/tmp/nowhere/SingletonSocket", path.join(dir, "SingletonSocket"))
}

function paths(appData: string, channel: MollyChannel) {
  return { from: path.join(appData, legacyAppId(channel)), to: path.join(appData, mollyAppId(channel)) }
}

test("old and new ids for every channel", () => {
  expect([legacyAppId("prod"), legacyAppId("beta"), legacyAppId("dev"), legacyAppId("local")]).toEqual([
    "ai.molly.desktop",
    "ai.molly.desktop.beta",
    "ai.molly.desktop.dev",
    "ai.molly.desktop.dev",
  ])
  expect([mollyAppId("prod"), mollyAppId("beta"), mollyAppId("dev"), mollyAppId("local")]).toEqual([
    "software.kitten.molly",
    "software.kitten.molly.beta",
    "software.kitten.molly.dev",
    "software.kitten.molly.dev",
  ])
})

describe.each(["prod", "beta", "dev"] as const)("channel %s", (channel) => {
  test("copies the data and leaves caches, locks, the staged CLI and logs behind", () => {
    withAppData((appData) => {
      const { from, to } = paths(appData, channel)
      seedLegacy(from)

      const result = migrateUserData({ from, to, now: () => new Date("2026-12-07T10:00:00Z") })

      expect(result).toMatchObject({ status: "copied", legacyRunning: false })
      expect(readFileSync(path.join(to, "opencode.settings"), "utf8")).toBe('{"theme":"dark"}')
      expect(readFileSync(path.join(to, "drafts.sqlite"), "utf8")).toBe("drafts")
      expect(readFileSync(path.join(to, "Local State"), "utf8")).toBe('{"os_crypt":{}}')
      expect(existsSync(path.join(to, "Cookies-journal"))).toBe(true)
      expect(readFileSync(path.join(to, "Local Storage", "leveldb", "000003.log"), "utf8")).toBe("ls")
      expect(readFileSync(path.join(to, "browser-history", "history.sqlite"), "utf8")).toBe("history")
      expect(readFileSync(path.join(to, "Partitions", "opencode-browser", "Cookies"), "utf8")).toBe("pane cookies")

      for (const name of ["Cache", "Code Cache", "GPUCache", "DawnGraphiteCache", "GraphiteDawnCache", "Crashpad"])
        expect(existsSync(path.join(to, name))).toBe(false)

      for (const name of ["compile-cache", "cli", "logs", "SingletonLock", "SingletonSocket"])
        expect(existsSync(path.join(to, name))).toBe(false)
      expect(existsSync(path.join(to, "lockfile"))).toBe(false)
      expect(readdirSync(path.join(to, "Partitions", "opencode-browser")).sort()).toEqual(["Cookies", "cli"])
      // `cli` and `logs` are skipped only at the top: deeper down they are data.
      expect(readFileSync(path.join(to, "browser-history", "logs", "visits.json"), "utf8")).toBe("visits")
      expect(readFileSync(path.join(to, "Partitions", "opencode-browser", "cli", "state.json"), "utf8")).toBe(
        "pane cli",
      )

      const marker = JSON.parse(readFileSync(path.join(to, MIGRATION_MARKER), "utf8"))
      expect(marker.from).toBe(from)
      expect(marker.copiedAt).toBe("2026-12-07T10:00:00.000Z")
      expect(marker.skipped).toContain(path.join("Partitions", "opencode-browser", "Cache"))
      expect(marker.skipped).toContain("cli")

      // The old directory is the way back and stays whole, lock included.
      expect(readFileSync(path.join(from, "cli", "0.4.0-arm64", "opencode"), "utf8")).toBe("binary")
      expect(existsSync(path.join(from, "Cache", "Cache_Data", "index"))).toBe(true)
      expect(readdirSync(from)).toContain("SingletonLock")
      expect(existsSync(path.join(from, MIGRATION_MARKER))).toBe(false)
      expect(readdirSync(appData).sort()).toEqual([path.basename(from), path.basename(to)].sort())
    })
  })

  test("a second start copies nothing", () => {
    withAppData((appData) => {
      const { from, to } = paths(appData, channel)
      seedLegacy(from)
      expect(migrateUserData({ from, to }).status).toBe("copied")

      write(path.join(from, "opencode.settings"), '{"theme":"light"}')
      write(path.join(to, "opencode.settings"), '{"theme":"new"}')

      expect(migrateUserData({ from, to })).toEqual({ status: "skipped", reason: "marker", from, to })
      expect(readFileSync(path.join(to, "opencode.settings"), "utf8")).toBe('{"theme":"new"}')
    })
  })

  test("a new directory that already holds data is left alone", () => {
    withAppData((appData) => {
      const { from, to } = paths(appData, channel)
      seedLegacy(from)
      write(path.join(to, "opencode.settings"), '{"theme":"mine"}')

      expect(migrateUserData({ from, to })).toEqual({ status: "skipped", reason: "not-empty", from, to })
      expect(readdirSync(to)).toEqual(["opencode.settings"])
      expect(readFileSync(path.join(to, "opencode.settings"), "utf8")).toBe('{"theme":"mine"}')
    })
  })

  test("an empty new directory, or one with only .DS_Store, is filled", () => {
    withAppData((appData) => {
      const { from, to } = paths(appData, channel)
      seedLegacy(from)
      write(path.join(to, ".DS_Store"), "finder")

      expect(migrateUserData({ from, to }).status).toBe("copied")
      expect(existsSync(path.join(to, "drafts.sqlite"))).toBe(true)
    })
  })

  test("no old directory: nothing to do and nothing created", () => {
    withAppData((appData) => {
      const { from, to } = paths(appData, channel)

      expect(migrateUserData({ from, to })).toEqual({ status: "skipped", reason: "no-legacy", from, to })
      expect(readdirSync(appData)).toEqual([])
    })
  })

  test("a failed copy is reported, leaves no new or half-copied directory and keeps the old one", () => {
    withAppData((appData) => {
      const { from, to } = paths(appData, channel)
      seedLegacy(from)

      const result = migrateUserData({
        from,
        to,
        pid: 42,
        copy: (source, target) => {
          write(path.join(target, "Preferences"), "partial")
          throw Object.assign(new Error(`EACCES: permission denied, copyfile '${source}'`), { code: "EACCES" })
        },
      })

      expect(result).toEqual({ status: "failed", from, to, error: expect.stringContaining("EACCES") })
      expect(existsSync(to)).toBe(false)
      expect(existsSync(`${to}.migrating-42`)).toBe(false)
      expect(readFileSync(path.join(from, "opencode.settings"), "utf8")).toBe('{"theme":"dark"}')

      // Nothing marks the failed attempt as done, so a retry before the app writes its own files still copies.
      expect(migrateUserData({ from, to }).status).toBe("copied")
    })
  })
})

test("a leftover staging directory from a crashed start is replaced", () => {
  withAppData((appData) => {
    const { from, to } = paths(appData, "prod")
    seedLegacy(from)
    write(path.join(`${to}.migrating-7`, "stale"), "half")

    expect(migrateUserData({ from, to, pid: 7 }).status).toBe("copied")
    expect(existsSync(path.join(to, "stale"))).toBe(false)
    expect(existsSync(`${to}.migrating-7`)).toBe(false)
  })
})

test("a staging directory left by a dead start with another pid is removed", () => {
  withAppData((appData) => {
    const { from, to } = paths(appData, "prod")
    seedLegacy(from)
    // No process has this pid (above the macOS and Linux pid limits).
    write(path.join(`${to}.migrating-2147483646`, "Cookies"), "half")
    // Another channel's leftover is not this migration's business.
    write(path.join(appData, "software.kitten.molly.beta.migrating-2147483646", "Cookies"), "half")

    expect(migrateUserData({ from, to, pid: 42 }).status).toBe("copied")
    expect(existsSync(`${to}.migrating-2147483646`)).toBe(false)
    expect(existsSync(path.join(appData, "software.kitten.molly.beta.migrating-2147483646"))).toBe(true)
  })
})

test("a staging directory of a start that is still running is left alone", () => {
  withAppData((appData) => {
    const { from, to } = paths(appData, "prod")
    seedLegacy(from)
    // The test runner's parent exists for as long as this test runs.
    const running = `${to}.migrating-${process.ppid}`
    write(path.join(running, "Cookies"), "in progress")

    expect(migrateUserData({ from, to, pid: 42 }).status).toBe("copied")
    expect(readFileSync(path.join(running, "Cookies"), "utf8")).toBe("in progress")
  })
})

test("a dead start's staging directory is removed on a later start that copies nothing", () => {
  withAppData((appData) => {
    const { from, to } = paths(appData, "prod")
    write(path.join(to, "opencode.settings"), "{}")
    write(path.join(`${to}.migrating-2147483646`, "Cookies"), "half")

    expect(migrateUserData({ from, to, pid: 42 })).toEqual({ status: "skipped", reason: "not-empty", from, to })
    expect(existsSync(`${to}.migrating-2147483646`)).toBe(false)
  })
})

test("channels do not cross: beta copies only the old beta directory", () => {
  withAppData((appData) => {
    seedLegacy(path.join(appData, "ai.molly.desktop"))
    write(path.join(appData, "ai.molly.desktop.beta", "opencode.settings"), '{"channel":"beta"}')

    const { from, to } = paths(appData, "beta")
    expect(migrateUserData({ from, to }).status).toBe("copied")
    expect(readFileSync(path.join(appData, "software.kitten.molly.beta", "opencode.settings"), "utf8")).toBe(
      '{"channel":"beta"}',
    )
    expect(existsSync(path.join(appData, "software.kitten.molly"))).toBe(false)
  })
})

test("another start that fills the new directory during the copy keeps its files", () => {
  withAppData((appData) => {
    const { from, to } = paths(appData, "prod")
    seedLegacy(from)
    mkdirSync(to)
    write(path.join(to, ".DS_Store"), "finder")

    const result = migrateUserData({
      from,
      to,
      copy: (source, target, filter) => {
        cpSync(source, target, { recursive: true, filter, verbatimSymlinks: true })
        write(path.join(to, "opencode.settings"), '{"theme":"other start"}')
      },
    })

    expect(result).toEqual({ status: "skipped", reason: "not-empty", from, to })
    expect(readFileSync(path.join(to, "opencode.settings"), "utf8")).toBe('{"theme":"other start"}')
    expect(readdirSync(appData).sort()).toEqual([path.basename(from), path.basename(to)].sort())
  })
})

test("reports an old build that still holds its lock", () => {
  withAppData((appData) => {
    const { from, to } = paths(appData, "prod")
    mkdirSync(from, { recursive: true })
    write(path.join(from, "drafts.sqlite"), "drafts")
    symlinkSync(`host-${process.pid}`, path.join(from, "SingletonLock"))

    expect(migrateUserData({ from, to })).toMatchObject({ status: "copied", legacyRunning: true })
    expect(existsSync(path.join(to, "SingletonLock"))).toBe(false)
  })
})

test("a file where the new directory should be is not overwritten", () => {
  withAppData((appData) => {
    const { from, to } = paths(appData, "prod")
    seedLegacy(from)
    write(to, "not a directory")

    expect(migrateUserData({ from, to })).toEqual({ status: "skipped", reason: "not-empty", from, to })
    expect(readFileSync(to, "utf8")).toBe("not a directory")
  })
})

test("skip list", () => {
  for (const name of ["Cache", "Code Cache", "GPUCache", "ShaderCache", "DawnCache", "SingletonCookie", "lockfile"]) {
    expect(isSkippedEntry(name, true)).toBe(true)
    expect(isSkippedEntry(name, false)).toBe(true)
  }

  for (const name of ["cli", "logs"]) {
    expect(isSkippedEntry(name, true)).toBe(true)
    expect(isSkippedEntry(name, false)).toBe(false)
  }

  for (const name of [
    "Cookies",
    "Local State",
    "Local Storage",
    "IndexedDB",
    "drafts.sqlite",
    "CacheStorage",
    "Partitions",
  ])
    expect(isSkippedEntry(name, true)).toBe(false)
})

test("the failure notice points to the old folder, once", () => {
  const failed = { status: "failed", from: "/old", to: "/new", error: "ENOSPC: no space left on device" } as const

  expect(failureNoticeFor(failed, false)).toEqual({ path: "/old" })
  expect(failureNoticeFor(failed, true)).toBeUndefined()
  expect(failureNoticeFor({ status: "skipped", reason: "marker", from: "/old", to: "/new" }, false)).toBeUndefined()
  expect(failureNoticeFor(undefined, false)).toBeUndefined()
})

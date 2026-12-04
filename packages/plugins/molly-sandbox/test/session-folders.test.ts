import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { checkFolder, readSessionFolders, sessionFoldersFile, writeSessionFolders } from "../src/session-folders.js"

let base: string
let home: string
let data: string
let env: Record<string, string>

const folder = (name: string) => {
  const dir = path.join(base, name)
  mkdirSync(dir, { recursive: true })
  return realpathSync(dir)
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-session-folders-")))
  home = path.join(base, "home")
  mkdirSync(home)
  data = path.join(home, ".molly")
  mkdirSync(data)
  env = { MOLLY_HOME: data }
})

afterAll(() => {
  // The directory was made by this run under a unique name; remove exactly it.
  if (base?.includes("molly-session-folders-")) rmSync(base, { recursive: true, force: true })
})

describe("checkFolder", () => {
  const input = () => ({ home, data })

  test("accepts an existing directory beside the home directory", () => {
    expect(checkFolder(folder("kittencore"), input())).toBeUndefined()
  })

  test.each([
    ["a relative path", "kittencore"],
    ["a missing directory", "/definitely/not/here"],
  ])("refuses %s", (_name, value) => {
    expect(checkFolder(value, input())).toBeDefined()
  })

  test("refuses the filesystem root, the home directory and its parents", () => {
    expect(checkFolder("/", input())).toBe("is the filesystem root")
    expect(checkFolder(home, input())).toBe("is the home directory or contains it")
    expect(checkFolder(base, input())).toBe("is the home directory or contains it")
  })

  test("refuses molly's data directory, what is inside it and what contains it", () => {
    mkdirSync(path.join(data, "sandbox"), { recursive: true })
    expect(checkFolder(data, input())).toBe("is, contains or sits inside molly's data directory")
    expect(checkFolder(path.join(data, "sandbox"), input())).toBe("is, contains or sits inside molly's data directory")
  })

  test("refuses a file", () => {
    const file = path.join(base, "plain.txt")
    writeFileSync(file, "x")
    expect(checkFolder(file, input())).toBe("is not a directory")
  })

  test("judges the real path: a link to the home directory is the home directory", () => {
    const link = path.join(base, "innocent")
    symlinkSync(home, link)
    expect(checkFolder(link, input())).toBe("is the home directory or contains it")
  })
})

describe("the binding file", () => {
  test("only plain session ids name a file", () => {
    expect(sessionFoldersFile(data, "ses_abc123")).toBe(path.join(data, "sandbox", "sessions", "ses_abc123.json"))
    for (const bad of ["", "../x", "a/b", "a b", ".hidden", "x".repeat(200)]) expect(sessionFoldersFile(data, bad)).toBeUndefined()
  })

  test("what is written is read back as real paths, without duplicates", () => {
    const a = folder("a")
    const b = folder("b")
    const written = writeSessionFolders({ sessionID: "ses_rt", folders: [a, b, a], env, home })

    expect(written.rejected).toEqual([])
    expect(readSessionFolders({ sessionID: "ses_rt", env, home })).toEqual({ folders: [a, b], rejected: [] })
  })

  test("a folder that may not be used is not recorded, and the others are", () => {
    const ok = folder("ok")
    const written = writeSessionFolders({ sessionID: "ses_mixed", folders: [home, ok, "rel", "/"], env, home })

    expect(written.rejected.map((item) => item.path)).toEqual([home, "rel", "/"])
    expect(readSessionFolders({ sessionID: "ses_mixed", env, home }).folders).toEqual([ok])
  })

  test("a file edited by hand is checked again when it is read", () => {
    const file = sessionFoldersFile(data, "ses_hand")!
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ version: 1, folders: [home, data, folder("fine")] }))

    const read = readSessionFolders({ sessionID: "ses_hand", env, home })
    expect(read.folders).toEqual([folder("fine")])
    expect(read.rejected.map((item) => item.path)).toEqual([home, data])
  })

  test("no file, a broken file or the wrong shape means no extra folders", () => {
    expect(readSessionFolders({ sessionID: "ses_none", env, home })).toEqual({ folders: [], rejected: [] })

    const file = sessionFoldersFile(data, "ses_broken")!
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, "{not json")
    expect(readSessionFolders({ sessionID: "ses_broken", env, home }).folders).toEqual([])
    writeFileSync(file, JSON.stringify({ folders: "/etc" }))
    expect(readSessionFolders({ sessionID: "ses_broken", env, home }).folders).toEqual([])
    writeFileSync(file, JSON.stringify(["/etc"]))
    expect(readSessionFolders({ sessionID: "ses_broken", env, home }).folders).toEqual([])
  })

  test("an oversized file is ignored", () => {
    const file = sessionFoldersFile(data, "ses_big")!
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ folders: [folder("x")], pad: "p".repeat(70_000) }))
    expect(readSessionFolders({ sessionID: "ses_big", env, home }).folders).toEqual([])
  })

  test("an existing binding is never widened: a second call may only narrow it", () => {
    const a = folder("w-a")
    const b = folder("w-b")
    writeSessionFolders({ sessionID: "ses_wide", folders: [a], env, home })

    const widened = writeSessionFolders({ sessionID: "ses_wide", folders: [a, b], env, home })

    expect(widened.rejected.map((item) => item.path)).toEqual([b])
    expect(readSessionFolders({ sessionID: "ses_wide", env, home }).folders).toEqual([a])

    // The same folders again (a retry) and fewer (an undo) are fine.
    expect(writeSessionFolders({ sessionID: "ses_wide", folders: [a], env, home }).rejected).toEqual([])
    expect(writeSessionFolders({ sessionID: "ses_wide", folders: [], env, home }).rejected).toEqual([])
    expect(readSessionFolders({ sessionID: "ses_wide", env, home }).folders).toEqual([])
  })

  test("after an undo the session can be bound afresh", () => {
    const a = folder("w-c")
    writeSessionFolders({ sessionID: "ses_redo", folders: [a], env, home })
    writeSessionFolders({ sessionID: "ses_redo", folders: [], env, home })

    expect(writeSessionFolders({ sessionID: "ses_redo", folders: [a], env, home }).rejected).toEqual([])
    expect(readSessionFolders({ sessionID: "ses_redo", env, home }).folders).toEqual([a])
  })

  test("a session id that is not a token cannot be written", () => {
    expect(() => writeSessionFolders({ sessionID: "../escape", folders: [], env, home })).toThrow()
  })
})

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { checkFolder, protectedPlace, readSessionFolders, removeSessionFolders, sessionFoldersFile, writeSessionFolders } from "../src/session-folders.js"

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

describe("places that are never a session's folder", () => {
  const input = () => ({ home, data, env })
  const inHome = (...parts: string[]) => {
    const dir = path.join(home, ...parts)
    mkdirSync(dir, { recursive: true })
    return dir
  }

  test.each(["/System/Library", "/usr/local", "/bin", "/sbin", "/etc", "/Library/LaunchDaemons", "/Applications", "/private/etc", "/Volumes", "/opt/homebrew"])(
    "refuses the system folder %s, whether it exists here or not",
    (system) => {
      expect(protectedPlace(system, input())).toBeDefined()
    },
  )

  test.each([
    "Library",
    "Library/LaunchAgents",
    "Library/Application Support/Claude",
    ".config",
    ".config/fish",
    ".local",
    ".local/bin",
    ".ssh",
    ".gnupg",
    ".aws",
    ".docker",
    ".kube",
    ".claude",
  ])("refuses ~/%s and what is inside it", (name) => {
    expect(checkFolder(inHome(name), input())).toMatch(/closed|inside|contains/)
    expect(checkFolder(inHome(name, "nested", "deeper"), input())).toMatch(/closed|inside|contains/)
  })

  test("the letter case of the place does not matter on the usual macOS volume", () => {
    expect(protectedPlace(path.join(home, "library", "launchagents"), input())).toBeDefined()
    expect(protectedPlace("/system/library", input())).toBeDefined()
  })

  test("a link into a closed place is closed", () => {
    const link = path.join(base, "to-agents")
    symlinkSync(inHome("Library", "LaunchAgents"), link)
    expect(checkFolder(link, input())).toBeDefined()
  })

  test("the temporary folders stay usable: the temp dir is under /private", () => {
    expect(os.tmpdir().length).toBeGreaterThan(0)
    expect(checkFolder(folder("beside-home"), input())).toBeUndefined()
    expect(protectedPlace("/private/tmp/some-project", input())).toBeUndefined()
    expect(protectedPlace("/private/var/folders/zz/abc/T/project", input())).toBeUndefined()
    expect(protectedPlace("/private/tmp", input())).toBeDefined()
    expect(protectedPlace("/private/var/db/dslocal", input())).toBeDefined()
  })

  test("the server's own folders are closed wherever XDG points, and a worktree it made is not", () => {
    const xdg = { ...env, XDG_DATA_HOME: path.join(base, "xdg-data"), XDG_CONFIG_HOME: path.join(base, "xdg-config"), XDG_STATE_HOME: path.join(base, "xdg-state") }
    const mkdir = (...parts: string[]) => {
      const dir = path.join(base, ...parts)
      mkdirSync(dir, { recursive: true })
      return dir
    }
    const options = { home, data, env: xdg }

    expect(checkFolder(mkdir("xdg-data", "opencode", "snapshot"), options)).toMatch(/harness/)
    expect(checkFolder(mkdir("xdg-config", "opencode"), options)).toMatch(/harness/)
    expect(checkFolder(mkdir("xdg-state", "opencode", "x"), options)).toMatch(/harness/)
    expect(checkFolder(mkdir("xdg-data", "opencode", "worktree"), options)).toMatch(/harness/)
    expect(checkFolder(mkdir("xdg-data", "opencode", "worktree", "abc123", "molly-fix"), options)).toBeUndefined()
  })

  test("on the default layout the server's worktrees sit in ~/.local, which is closed, and are still usable", () => {
    // No XDG variables: `~/.local/share/opencode/worktree/<project>/<name>`, exactly where a start puts the worktree of an
    // extra repository. The carve-out is for those and nothing else under `.local`.
    const defaults = { MOLLY_HOME: data }
    const tree = inHome(".local", "share", "opencode", "worktree", "abc123", "molly-fix")
    const options = { home, data, env: defaults }

    expect(checkFolder(tree, options)).toBeUndefined()
    expect(checkFolder(inHome(".local", "share", "opencode", "worktree", "abc123", "molly-fix", "src"), options)).toBeUndefined()
    expect(checkFolder(inHome(".local", "share", "opencode", "worktree"), options)).toBeDefined()
    expect(checkFolder(inHome(".local", "share", "opencode"), options)).toBeDefined()
    expect(checkFolder(inHome(".local", "share", "opencode", "snapshot"), options)).toBeDefined()
    expect(checkFolder(inHome(".local", "bin"), options)).toBeDefined()
    expect(checkFolder(inHome(".local", "share", "molly", "worktree", "abc123", "x"), { ...options, env: { ...defaults, OPENCODE_DIR_NAME: "molly" } })).toBeUndefined()
  })

  test("what read back from a binding file by hand is judged the same way", () => {
    const file = sessionFoldersFile(data, "ses_agents")!
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ version: 1, folders: [inHome("Library", "LaunchAgents"), inHome(".ssh"), folder("fine-too")] }))

    const read = readSessionFolders({ sessionID: "ses_agents", env, home })
    expect(read.folders).toEqual([folder("fine-too")])
    expect(read.rejected).toHaveLength(2)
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

  test("when any folder is refused nothing is recorded: a start is all of its folders or none", () => {
    const ok = folder("ok")
    const written = writeSessionFolders({ sessionID: "ses_mixed", folders: [home, ok, "rel", "/"], env, home })

    expect(written.rejected.map((item) => item.path)).toEqual([home, "rel", "/"])
    expect(readSessionFolders({ sessionID: "ses_mixed", env, home }).folders).toEqual([])
    expect(existsSync(sessionFoldersFile(data, "ses_mixed")!)).toBe(false)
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

  test("a binding is written once: a second call adds nothing, with the same folders or more", () => {
    const a = folder("w-a")
    const b = folder("w-b")
    writeSessionFolders({ sessionID: "ses_wide", folders: [a], env, home })

    for (const again of [[a, b], [b], [a]]) {
      const second = writeSessionFolders({ sessionID: "ses_wide", folders: again, env, home })
      expect(second.rejected.map((item) => item.path)).toEqual(again)
      expect(readSessionFolders({ sessionID: "ses_wide", env, home }).folders).toEqual([a])
    }
  })

  test("an empty binding is a binding too: it cannot be widened later", () => {
    const file = sessionFoldersFile(data, "ses_empty")!
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ version: 1, folders: [] }))

    expect(writeSessionFolders({ sessionID: "ses_empty", folders: [folder("w-e")], env, home }).rejected).toHaveLength(1)
    expect(readSessionFolders({ sessionID: "ses_empty", env, home }).folders).toEqual([])
  })

  test("an empty list takes the binding away, and the session can be bound afresh (a retried start)", () => {
    const a = folder("w-c")
    writeSessionFolders({ sessionID: "ses_redo", folders: [a], env, home })

    expect(writeSessionFolders({ sessionID: "ses_redo", folders: [], env, home }).rejected).toEqual([])
    expect(existsSync(sessionFoldersFile(data, "ses_redo")!)).toBe(false)
    expect(writeSessionFolders({ sessionID: "ses_redo", folders: [a], env, home }).rejected).toEqual([])
    expect(readSessionFolders({ sessionID: "ses_redo", env, home }).folders).toEqual([a])
  })

  test("removeSessionFolders drops the file, and is quiet when there is none", () => {
    writeSessionFolders({ sessionID: "ses_gone", folders: [folder("w-g")], env, home })
    removeSessionFolders({ sessionID: "ses_gone", env, home })
    removeSessionFolders({ sessionID: "ses_gone", env, home })
    removeSessionFolders({ sessionID: "../escape", env, home })

    expect(existsSync(sessionFoldersFile(data, "ses_gone")!)).toBe(false)
  })

  test("a session id that is not a token cannot be written", () => {
    expect(() => writeSessionFolders({ sessionID: "../escape", folders: [], env, home })).toThrow()
  })
})

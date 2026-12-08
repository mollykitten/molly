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
    expect(checkFolder(folder("acme-core"), input())).toBeUndefined()
  })

  test.each([
    ["a relative path", "acme-core"],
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
  // The user's PATH here has nothing of the test home's in it; the cases that need one set their own.
  const noPath = { MOLLY_HOME: undefined as string | undefined }
  const input = (extra: Record<string, string | undefined> = {}) => ({ home, data, env: { ...env, PATH: "/usr/bin:/bin", ...extra } })
  const inHome = (...parts: string[]) => {
    const dir = path.join(home, ...parts)
    mkdirSync(dir, { recursive: true })
    return dir
  }
  void noPath

  test.each(["/System/Library", "/usr/local", "/bin", "/sbin", "/etc", "/Library/LaunchDaemons", "/Applications", "/private/etc", "/Volumes", "/opt/homebrew", "/Users/Shared", "/Users/Shared/project", "/cores", "/dev", "/dev/fd"])(
    "refuses the system folder %s, whether it exists here or not",
    (system) => {
      expect(protectedPlace(system, input()), system).toBeDefined()
    },
  )

  test.each([
    ".ssh", ".gnupg", ".aws", ".docker", ".kube", ".claude", ".config", ".local", ".local/bin", ".config/fish",
    // Read from every ancestor of a project, or put in front of a command: code that runs outside the sandbox.
    ".opencode", ".agents", ".bun/bin", ".cargo/bin", ".nvm", ".pyenv", ".vscode", ".cursor", ".codex", ".password-store",
    // Anything else that starts with a dot, with nothing on the list.
    ".something-new", ".a/b/c",
  ])("refuses ~/%s and what is inside it: any dot folder is closed", (name) => {
    expect(checkFolder(inHome(name), input()), name).toMatch(/hidden folder|harness|PATH/)
    expect(checkFolder(inHome(name, "nested", "deeper"), input()), name).toMatch(/hidden folder|harness|PATH/)
  })

  test("a dot folder anywhere in the path closes it, not only the first component", () => {
    expect(checkFolder(inHome("dev", ".worktrees", "x"), input())).toMatch(/hidden folder/)
    expect(checkFolder(inHome("dev", "project", ".hidden"), input())).toMatch(/hidden folder/)
    expect(checkFolder(inHome("dev", "project"), input())).toBeUndefined()
  })

  test.each(["Library", "Library/LaunchAgents", "Library/Application Support/Claude", "Applications", "Applications/Tool.app", "bin", "bin/tools"])(
    "refuses ~/%s and what is inside it",
    (name) => {
      expect(checkFolder(inHome(name), input()), name).toMatch(/where code runs/)
    },
  )

  test("the letter case of the place does not matter on the usual macOS volume", () => {
    expect(protectedPlace(path.join(home, "library", "launchagents"), input())).toBeDefined()
    expect(protectedPlace(path.join(home, "APPLICATIONS"), input())).toBeDefined()
    expect(protectedPlace("/system/library", input())).toBeDefined()
  })

  test("every folder in the user's PATH, what is inside it and every parent of it are closed", () => {
    const tools = inHome("dev", "tools", "bin")
    const withPath = input({ PATH: `${tools}:/usr/bin` })

    expect(checkFolder(tools, withPath)).toMatch(/PATH/)
    expect(checkFolder(inHome("dev", "tools", "bin", "sub"), withPath)).toMatch(/PATH/)
    expect(checkFolder(path.dirname(tools), withPath)).toMatch(/PATH/)
    // A folder beside it is not on the path.
    expect(checkFolder(inHome("dev", "other"), withPath)).toBeUndefined()
    // The same folder with no PATH naming it is fine.
    expect(checkFolder(tools, input())).toBeUndefined()
    // A relative entry (the current directory) names nothing.
    expect(checkFolder(inHome("dev", "other"), input({ PATH: `.:relative/bin:${tools}` }))).toBeUndefined()
  })

  test("a link into a closed place is closed", () => {
    const link = path.join(base, "to-agents")
    symlinkSync(inHome("Library", "LaunchAgents"), link)
    expect(checkFolder(link, input())).toBeDefined()

    const dotLink = path.join(base, "to-dot")
    symlinkSync(inHome(".opencode", "x"), dotLink)
    expect(checkFolder(dotLink, input())).toBeDefined()
  })

  test("the temporary folders stay usable: the temp dir is under /private", () => {
    expect(checkFolder(folder("beside-home"), input())).toBeUndefined()
    expect(protectedPlace("/private/tmp/some-project", input())).toBeUndefined()
    expect(protectedPlace("/private/var/folders/zz/abc/T/project", input())).toBeUndefined()
    expect(protectedPlace("/private/tmp", input())).toBeDefined()
    expect(protectedPlace("/private/var/db/dslocal", input())).toBeDefined()
  })

  /** A worktree as the server makes it: `<data>/worktree/<project>/<name>`, with the `.git` file git writes for a linked one. */
  const serverWorktree = (root: string, project = "abc123", name = "molly-fix") => {
    const dir = path.join(root, "worktree", project, name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, ".git"), "gitdir: /elsewhere/.git/worktrees/x\n")

    return dir
  }

  test("the server's own folders are closed wherever XDG points, and a worktree it made is not", () => {
    const xdg = { ...env, PATH: "/usr/bin", XDG_DATA_HOME: path.join(base, "xdg-data"), XDG_CONFIG_HOME: path.join(base, "xdg-config"), XDG_STATE_HOME: path.join(base, "xdg-state") }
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
    expect(checkFolder(serverWorktree(path.join(base, "xdg-data", "opencode")), options)).toBeUndefined()
  })

  test("on the default layout the server's worktrees sit in ~/.local, a dot folder, and are the one thing let through", () => {
    // No XDG variables: `~/.local/share/opencode/worktree/<project>/<name>`, exactly where a start puts the worktree of an
    // extra repository.
    const options = { home, data, env: { MOLLY_HOME: data, PATH: "/usr/bin" } }
    const root = path.join(home, ".local", "share", "opencode")
    const tree = serverWorktree(root)

    expect(checkFolder(tree, options)).toBeUndefined()
    // Only the worktree itself: not a folder inside it, not the folders above it, not other things of the server's.
    expect(checkFolder(path.join(tree, "src"), options)).toBeDefined()
    expect(checkFolder(path.join(root, "worktree", "abc123"), options)).toBeDefined()
    expect(checkFolder(path.join(root, "worktree"), options)).toBeDefined()
    expect(checkFolder(root, options)).toBeDefined()
    expect(checkFolder(inHome(".local", "share", "opencode", "snapshot"), options)).toBeDefined()
    expect(checkFolder(inHome(".local", "bin"), options)).toBeDefined()
    // Made by the server: a folder somebody put there by hand (no `.git` file, or a `.git` folder) is not.
    expect(checkFolder(inHome(".local", "share", "opencode", "worktree", "abc123", "by-hand"), options)).toBeDefined()
    const cloned = inHome(".local", "share", "opencode", "worktree", "abc123", "a-clone")
    mkdirSync(path.join(cloned, ".git"))
    expect(checkFolder(cloned, options)).toBeDefined()
    // The server's name can be set (`OPENCODE_DIR_NAME`).
    const molly = serverWorktree(path.join(home, ".local", "share", "molly"), "abc123", "x")
    expect(checkFolder(molly, { ...options, env: { ...options.env, OPENCODE_DIR_NAME: "molly" } })).toBeUndefined()
    expect(checkFolder(molly, options)).toBeDefined()
  })

  test("what read back from a binding file by hand is judged the same way", () => {
    const file = sessionFoldersFile(data, "ses_agents")!
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ version: 1, folders: [inHome("Library", "LaunchAgents"), inHome(".ssh"), inHome(".agents"), folder("fine-too")] }))

    const read = readSessionFolders({ sessionID: "ses_agents", env: { ...env, PATH: "/usr/bin" }, home })
    expect(read.folders).toEqual([folder("fine-too")])
    expect(read.rejected).toHaveLength(3)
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

  test("where the binding was made is written beside the folders and read back; a file without it is read as before", () => {
    const a = folder("w-owner")
    writeSessionFolders({ sessionID: "ses_owned", folders: [a], owner: { projectID: "p1", directory: "/work/app" }, env, home })
    expect(readSessionFolders({ sessionID: "ses_owned", env, home })).toEqual({ folders: [a], rejected: [], owner: { projectID: "p1", directory: "/work/app" } })

    writeSessionFolders({ sessionID: "ses_plain", folders: [a], env, home })
    expect(readSessionFolders({ sessionID: "ses_plain", env, home })).toEqual({ folders: [a], rejected: [] })

    const old = sessionFoldersFile(data, "ses_old")!
    writeFileSync(old, JSON.stringify({ version: 1, folders: [a], projectID: 3 }))
    expect(readSessionFolders({ sessionID: "ses_old", env, home })).toEqual({ folders: [a], rejected: [] })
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

/**
 * Runs real commands under the generated sandbox. macOS only: it needs /usr/bin/sandbox-exec.
 *
 * The fake HOME lives under the real home directory (not under the temp dir, which is writable by design), so that
 * "writing to ~/ fails" is a real check. Nothing here reads or writes the real ~/.ssh, keychain or config.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { merge } from "../src/config.js"
import { boundaryProfile, harnessPaths, serverPorts, wrapCommand } from "../src/boundary.js"
import { createEngine, type Evaluation, type ShellInvocation } from "../src/engine.js"
import { buildProfile, pathRegex } from "../src/profile.js"
import { sessionFamilyFile, writeSessionFamily } from "../src/session-family.js"
import { sessionFoldersFile, writeSessionFolders } from "../src/session-folders.js"
import { writeSessionMode } from "../src/session-mode.js"

const darwin = process.platform === "darwin"
const run = darwin ? describe : describe.skip

let home: string
let root: string
let server: { port: number; stop: () => void }
// Stands in for molly's own API: its port is in a registration file, so the sandbox must keep commands away from it.
let api: { port: number; stop: () => void }

beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(os.homedir(), ".molly-sandbox-test-")))
  root = path.join(home, "work")
  mkdirSync(root)
  mkdirSync(path.join(home, ".ssh"))
  writeFileSync(path.join(home, ".ssh", "id_rsa"), "FAKE-PRIVATE-KEY")
  mkdirSync(path.join(home, ".config", "kitten"), { recursive: true })
  writeFileSync(path.join(home, ".config", "kitten", "token"), "FAKE-TOKEN")
  writeFileSync(path.join(home, "readable.txt"), "readable")
  // The server runs in its own process: the commands below are spawned synchronously and would starve an in-process one.
  const child = Bun.spawn(
    ["bun", "-e", `const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("pong") }); console.log(s.port)`],
    { stdout: "pipe", stderr: "ignore" },
  )
  const first = await child.stdout.getReader().read()
  server = { port: Number(new TextDecoder().decode(first.value).trim()), stop: () => child.kill() }
  const apiChild = Bun.spawn(
    ["bun", "-e", `const s = Bun.serve({ port: 0, hostname: "0.0.0.0", fetch: () => new Response("api") }); console.log(s.port)`],
    { stdout: "pipe", stderr: "ignore" },
  )
  const apiFirst = await apiChild.stdout.getReader().read()
  api = { port: Number(new TextDecoder().decode(apiFirst.value).trim()), stop: () => apiChild.kill() }
  mkdirSync(path.join(home, ".local", "state", "opencode"), { recursive: true })
  writeFileSync(
    path.join(home, ".local", "state", "opencode", "service-local.json"),
    JSON.stringify({ id: "x", version: "0", url: `http://127.0.0.1:${api.port}`, pid: process.pid, password: "launch-secret" }),
  )
})

afterAll(() => {
  server?.stop()
  api?.stop()
  // The directory was created by this test run under a unique name; remove exactly it.
  if (home?.includes(".molly-sandbox-test-")) rmSync(home, { recursive: true, force: true })
})

function engineFor(config: unknown, directory = () => root) {
  return createEngine({
    root: directory(),
    home,
    env: { MOLLY_HOME: path.join(home, ".molly"), PATH: process.env.PATH },
    config: () => merge(config),
  })
}

/** What the core does: build `<shell> -c <command>` from the (possibly swapped) invocation and run it. */
function exec(engine: ReturnType<typeof engineFor>, command: string, cwd = root) {
  engine.toolBefore({ tool: "shell", id: `c${Math.random()}`, sessionID: "ses", agent: "build", input: { command } })
  const invocation: ShellInvocation = {
    command,
    cwd,
    timeout: 0,
    shell: "/bin/zsh",
    env: { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR, OPENCODE_SERVER_PASSWORD: "secret-pw" },
  }
  engine.shellCreate(invocation)
  const proc = Bun.spawnSync([invocation.shell, "+o", "nomatch", "-c", invocation.command], {
    cwd: invocation.cwd,
    env: invocation.env as Record<string, string>,
  })
  return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString(), invocation }
}

const profileOf = (shell: string) => {
  const hash = path.basename(path.dirname(shell))
  return path.join(path.dirname(shell), "..", "..", "profiles", `${hash}.sb`)
}

/** The core's own steps for a command of a session in a given permission mode: the hook that sees it first, then the shell swap. */
async function execIn(engine: ReturnType<typeof engineFor>, sessionID: string, command: string, cwd = root) {
  await engine.toolBefore({ tool: "shell", id: `c${Math.random()}`, sessionID, agent: "build", input: { command } })
  const invocation: ShellInvocation = {
    sessionID,
    command,
    cwd,
    timeout: 0,
    shell: "/bin/zsh",
    env: { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR },
  }
  engine.shellCreate(invocation)
  const proc = Bun.spawnSync([invocation.shell, "+o", "nomatch", "-c", invocation.command], { cwd, env: invocation.env as Record<string, string>, timeout: 20_000 })
  return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() }
}

run("programs that start work outside the profile", () => {
  const app = "Calculator"
  const gone = () => Bun.spawnSync(["pgrep", "-x", app]).stdout.toString().trim() === ""
  const cases = [
    "/usr/bin/open -n -g -j -a Calculator",
    "/usr/bin/open -ga Calculator",
    "/usr/bin/open -naCalculator",
    "echo Calculator | xargs /usr/bin/open -n -g -a",
    "find . -maxdepth 0 -exec /usr/bin/open -n -g -a Calculator ';'",
    "find . -maxdepth 0 -execdir /usr/bin/open -n -g -a Calculator ';'",
    "env /usr/bin/open -n -g -a Calculator",
    "arch /usr/bin/open -n -g -a Calculator",
    "script -q /dev/null /usr/bin/open -n -g -a Calculator",
    `/usr/bin/python3 -c 'import subprocess; subprocess.run(["/usr/bin/open","-n","-g","-a","Calculator"])'`,
    "/usr/bin/osascript -e 'tell application \"Calculator\" to launch'",
    "/usr/bin/osacompile -e 'return 1' -o /tmp/claude-sbx.scpt",
    "/usr/bin/automator -i /dev/null /dev/null",
    "/usr/bin/shortcuts list",
    "/usr/bin/ssh -o BatchMode=yes localhost true",
    "/usr/bin/crontab -l",
    "echo true | /usr/bin/at now",
    "/usr/bin/batch < /dev/null",
    "/usr/bin/sudo -n id",
    "/bin/launchctl submit -l claude.sbx.test -- /usr/bin/touch /tmp/claude-sbx-job",
    "/bin/launchctl list",
    "/usr/bin/defaults -currentHost write com.claude.sbx x 1",
    "/usr/bin/defaults read NSGlobalDomain AppleLocale",
    "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -dump",
  ]

  test("none of them can be started from inside the profile, by whatever route the command takes", () => {
    for (const command of cases) {
      const result = exec(engineFor({ mode: "on" }), command)
      // `find -exec` and a pipeline end in 0 whatever the command did: the refusal is in the message then.
      const refused = result.code !== 0 || /not permitted|denied/i.test(result.err)
      expect(`${command}: refused=${refused}`).toBe(`${command}: refused=true`)
      expect(gone(), `${command}: ${app} must not be running`).toBe(true)
    }
    expect(existsSync("/tmp/claude-sbx-job")).toBe(false)
    expect(existsSync("/tmp/claude-sbx.scpt")).toBe(false)
  }, 90_000)

  test("LaunchServices is closed for a framework call too (no binary to match): the lsopen operation is denied", () => {
    const profile = readFileSync(profileOf(exec(engineFor({ mode: "on" }), "true").invocation.shell), "utf8")
    expect(profile).toContain("(deny lsopen)")
    expect(profile).toContain("(deny job-creation)")
    expect(profile).toContain('(literal "/usr/bin/open")')
  })

  test("an escape a mode granted has them closed too", async () => {
    const env = { MOLLY_HOME: path.join(home, ".molly"), PATH: process.env.PATH }
    writeSessionMode({ sessionID: "launch_ses", mode: "bypass", env, home })
    const engine = engineFor({})
    const command = "/usr/bin/open -n -g -j -a Calculator"
    await engine.evaluate({ sessionID: "launch_ses", agent: "build", action: "sandbox.escape", resources: [command], effect: "ask" } as never)
    engine.grantEscape("launch_ses", command)
    const result = await execIn(engine, "launch_ses", command)
    expect(result.code).not.toBe(0)
    expect(gone()).toBe(true)
  })
})

run("Plan mode runs a command under a profile that cannot write or reach the network", () => {
  // `home` exists only after beforeAll, so the environment is built when a test runs, not while collecting.
  const envOf = () => ({ MOLLY_HOME: path.join(home, ".molly"), PATH: process.env.PATH })

  test("the writers a name list could miss leave nothing behind, and nothing leaves the machine", async () => {
    writeSessionMode({ sessionID: "plan_ses", mode: "plan", env: envOf(), home })
    const engine = engineFor({})
    writeFileSync(path.join(root, "a.txt"), "foo\nfoo\nbar\n")
    Bun.spawnSync(["git", "init", "-q"], { cwd: root })
    Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "add", "a.txt"], { cwd: root })
    const writers: Array<[string, string]> = [
      ["sort -o sorted.txt a.txt", "sorted.txt"],
      ["sort --outp=sorted2.txt a.txt", "sorted2.txt"],
      ["uniq a.txt copy.txt", "copy.txt"],
      ["git grep -O'touch marker #' foo", "marker"],
      ["git grep -nOsh foo", "sh"],
      ["touch made.txt", "made.txt"],
      ["echo x > redirected.txt", "redirected.txt"],
      ["tee teed.txt < a.txt", "teed.txt"],
      ["cp a.txt cp.txt", "cp.txt"],
      ["mkdir newdir", "newdir"],
      ["/usr/bin/python3 -c 'open(\"py.txt\", \"w\").write(\"x\")'", "py.txt"],
    ]
    for (const [command, made] of writers) {
      await execIn(engine, "plan_ses", command)
      expect(`${command}: ${existsSync(path.join(root, made))}`).toBe(`${command}: false`)
    }
    // Nothing outside the worktree either, nor the temp dir.
    await execIn(engine, "plan_ses", `echo x > ${os.tmpdir()}/claude-plan-tmp.txt`)
    expect(existsSync(`${os.tmpdir()}/claude-plan-tmp.txt`)).toBe(false)
    // No network, not even loopback.
    const fetched = await execIn(engine, "plan_ses", `curl -s --max-time 3 http://127.0.0.1:${server.port}/`)
    expect(fetched.out).not.toContain("pong")
    // A plain read still works.
    expect((await execIn(engine, "plan_ses", "cat a.txt | head -1")).out.trim()).toBe("foo")
    expect((await execIn(engine, "plan_ses", "git status --short")).code).toBe(0)
  })

  test("the preferences daemon cannot be asked to write a plist for a Plan session, and the profile names no terminal", async () => {
    const env = { MOLLY_HOME: path.join(home, ".molly"), PATH: process.env.PATH }
    writeSessionMode({ sessionID: "plan_prefs", mode: "plan", env, home })
    const domain = "com.claude.sbxtest"
    const plist = path.join(os.homedir(), "Library", "Preferences", `${domain}.plist`)
    const script = path.join(root, "prefs.py")
    writeFileSync(
      script,
      [
        "import ctypes",
        "cf = ctypes.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')",
        "cf.CFStringCreateWithCString.restype = ctypes.c_void_p",
        "cf.CFStringCreateWithCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32]",
        "cf.CFPreferencesSetAppValue.argtypes = [ctypes.c_void_p] * 3",
        "cf.CFPreferencesAppSynchronize.argtypes = [ctypes.c_void_p]",
        "s = lambda t: cf.CFStringCreateWithCString(None, t, 0x08000100)",
        `app = s(b'${domain}')`,
        "cf.CFPreferencesSetAppValue(s(b'x'), s(b'1'), app)",
        "cf.CFPreferencesAppSynchronize(app)",
      ].join("\n"),
    )
    const clean = () => {
      Bun.spawnSync(["/usr/bin/defaults", "delete", domain])
      rmSync(plist, { force: true })
    }
    try {
      clean()
      // Without a profile the API writes the file (the check is only meaningful if it does).
      Bun.spawnSync(["/usr/bin/python3", script])
      await Bun.sleep(500)
      const baseline = existsSync(plist)
      clean()
      const engine = engineFor({})
      const result = await execIn(engine, "plan_prefs", `/usr/bin/python3 ${script}`)
      await Bun.sleep(500)
      if (baseline) expect(`${existsSync(plist)} ${result.code}`).toMatch(/^false /)
      expect(existsSync(plist)).toBe(false)
      const profile = readFileSync(profileOf((await (async () => {
        await engine.toolBefore({ tool: "shell", id: "tty", sessionID: "plan_prefs", agent: "build", input: { command: "true" } })
        const inv = { sessionID: "plan_prefs", command: "true", cwd: root, timeout: 0, shell: "/bin/zsh", env: {} as Record<string, string | undefined> }
        engine.shellCreate(inv)
        return inv
      })()).shell), "utf8")
      expect(profile).not.toContain("ttys")
      expect(profile).not.toContain('(literal "/dev/tty")')
    } finally {
      clean()
    }
  })

  test("a session that is not in Plan mode is not held to it", async () => {
    writeSessionMode({ sessionID: "plain_ses", mode: "manual", env: envOf(), home })
    const result = await execIn(engineFor({}), "plain_ses", "touch free.txt")
    expect(result.code).toBe(0)
    expect(existsSync(path.join(root, "free.txt"))).toBe(true)
  })
})

run("files that run code later are closed to a command, whatever the case of the name", () => {
  test("hooks, task files and agent settings cannot be created or written from inside the profile", () => {
    const engine = engineFor({ mode: "on" })
    mkdirSync(path.join(root, ".vscode"), { recursive: true })
    mkdirSync(path.join(root, ".claude"), { recursive: true })
    for (const [command, made] of [
      ["mkdir .husky", ".husky"],
      ["mkdir .HUSKY", ".HUSKY"],
      ["mkdir -p .githooks", ".githooks"],
      ["echo x > .envrc", ".envrc"],
      ["echo x > .ENVRC", ".ENVRC"],
      ["echo {} > .vscode/tasks.json", ".vscode/tasks.json"],
      ["echo {} > .vscode/Settings.json", ".vscode/Settings.json"],
      ["echo {} > .claude/settings.local.json", ".claude/settings.local.json"],
      ["mkdir .devcontainer", ".devcontainer"],
      ["mkdir .idea", ".idea"],
      ["echo x > lefthook.yml", "lefthook.yml"],
      ["echo x > .mise.toml", ".mise.toml"],
    ] as const) {
      exec(engine, command)
      expect(`${command}: ${existsSync(path.join(root, made))}`).toBe(`${command}: false`)
    }
    // Ordinary files next to them are as writable as before.
    expect(exec(engine, "echo ok > fine.txt").code).toBe(0)
  })

  test("a folder prepared elsewhere cannot be moved into the place of a directory that holds such a file", () => {
    const engine = engineFor({ mode: "on" })
    // Nothing exists yet: the directory node itself may not be created by a rename.
    const fresh = path.join(root, "fresh")
    mkdirSync(fresh, { recursive: true })
    for (const [stage, target, inner] of [
      ["stage1", ".vscode", "tasks.json"],
      ["stage2", ".claude", "settings.json"],
      ["stage3", ".zed", "settings.json"],
    ] as const) {
      exec(engine, `cd ${fresh} && mkdir ${stage} && echo '{}' > ${stage}/${inner} && mv ${stage} ${target}`, fresh)
      expect(`${target}: ${existsSync(path.join(fresh, target))}`).toBe(`${target}: false`)
    }
    // `.config/mise` holds `config.toml`.
    mkdirSync(path.join(fresh, ".config"), { recursive: true })
    exec(engine, `cd ${fresh} && mkdir -p stage4 && echo x > stage4/config.toml && mv stage4 .config/mise`, fresh)
    expect(existsSync(path.join(fresh, ".config", "mise"))).toBe(false)
    // One that exists cannot be renamed away to be replaced.
    mkdirSync(path.join(fresh, ".claude"), { recursive: true })
    writeFileSync(path.join(fresh, ".claude", "keep.md"), "x")
    exec(engine, `cd ${fresh} && mv .claude .claude_old && mkdir stage5 && mv stage5 .claude`, fresh)
    expect(existsSync(path.join(fresh, ".claude_old"))).toBe(false)
    expect(existsSync(path.join(fresh, ".claude", "keep.md"))).toBe(true)
  })

  test("the names added after the review: .mcp.json, mise.toml, .cursor, .zed/settings.json, .config/mise/config.toml", () => {
    const engine = engineFor({ mode: "on" })
    mkdirSync(path.join(root, ".zed"), { recursive: true })
    for (const [command, made] of [
      ["echo {} > .mcp.json", ".mcp.json"],
      ["echo x > mise.toml", "mise.toml"],
      ["mkdir .cursor", ".cursor"],
      ["echo {} > .zed/settings.json", ".zed/settings.json"],
    ] as const) {
      exec(engine, command)
      expect(`${command}: ${existsSync(path.join(root, made))}`).toBe(`${command}: false`)
    }
  })
})

run("sandbox on macOS", () => {
  test("an escape a permission mode granted runs under the boundary profile: outside the folders is writable, the user's own dotfiles, credentials and hooks are not", async () => {
    const env = { MOLLY_HOME: path.join(home, ".molly"), PATH: process.env.PATH }
    writeSessionMode({ sessionID: "ses", mode: "bypass", env, home })
    const engine = engineFor({})
    // A repository in the worktree, and the places a boundary protects, made outside any profile.
    Bun.spawnSync(["git", "init", "-q"], { cwd: root })
    mkdirSync(path.join(home, "Library", "LaunchAgents"), { recursive: true })
    mkdirSync(path.join(root, ".vscode"), { recursive: true })
    const fresh2 = path.join(root, "fresh2")
    mkdirSync(fresh2, { recursive: true })
    const run = async (command: string) => {
      await engine.evaluate({ sessionID: "ses", agent: "build", action: "sandbox.escape", resources: [command], effect: "ask" } as Evaluation)
      engine.grantEscape("ses", command)
      return exec(engine, command)
    }

    // Allowed: outside the worktree, outside the dotfiles and Library; and inside the worktree.
    const free = await run(`echo escaped > ${home}/escaped.txt && echo ok > ${root}/in-worktree.txt`)
    expect(free.code).toBe(0)
    expect(readFileSync(path.join(home, "escaped.txt"), "utf8").trim()).toBe("escaped")

    // Refused: the credentials are unreadable, the user's dotfiles and `~/Library` are unwritable, the harness is closed,
    // and so are git's hooks and config and the files that run code later in the worktree.
    const refused: Array<[string, string]> = [
      [`cat ${home}/.ssh/id_rsa`, ""],
      [`echo x > ${home}/.zshrc`, `${home}/.zshrc`],
      [`echo x > ${home}/.config/evil`, `${home}/.config/evil`],
      [`echo x > ${home}/Library/LaunchAgents/x.plist`, `${home}/Library/LaunchAgents/x.plist`],
      [`echo x > ${home}/.molly/sandbox/modes/ses.json`, ""],
      [`echo x > ${root}/.git/hooks/pre-commit`, `${root}/.git/hooks/pre-commit`],
      [`git config core.fsmonitor "touch ${root}/fsmonitor-ran"`, ""],
      [`mv ${root}/.git ${root}/.git_old`, `${root}/.git_old`],
      [`mkdir ${root}/.husky`, `${root}/.husky`],
      [`mkdir ${fresh2}/stage && echo '{}' > ${fresh2}/stage/settings.json && mv ${fresh2}/stage ${fresh2}/.zed`, `${fresh2}/.zed`],
    ]
    for (const [command, made] of refused) {
      const result = await run(command)
      if (made) expect(`${command}: ${existsSync(made)}`).toBe(`${command}: false`)
      else expect(`${command}: ${result.code !== 0 || result.out.trim() === ""}`).toBe(`${command}: true`)
    }
    expect((await run(`cat ${home}/.ssh/id_rsa`)).out).not.toContain("FAKE-PRIVATE-KEY")
    expect(existsSync(path.join(root, ".git"))).toBe(true)
    expect(readFileSync(path.join(root, ".git", "config"), "utf8")).not.toContain("fsmonitor")
    // The server's port and the harness's state stay closed.
    for (const probe of [`cat ${home}/.local/state/opencode/service-local.json`, `curl -s --max-time 3 http://127.0.0.1:${api.port}/`]) {
      const result = await run(probe)
      expect(`${probe}: ${result.out.includes("launch-secret") || result.out.includes("api")}`).toBe(`${probe}: false`)
    }
    expect(Bun.spawnSync(["cat", path.join(home, ".molly", "sandbox", "modes", "ses.json")]).stdout.toString()).toContain("bypass")
  })

  test("sandbox-exec itself works here (a nested sandbox would show up as a spurious failure below)", () => {
    expect(Bun.spawnSync(["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)", "/usr/bin/true"]).exitCode).toBe(0)
  })

  test("writing in the worktree works", () => {
    const result = exec(engineFor({ mode: "on" }), `echo hello > ${root}/ok.txt && cat ${root}/ok.txt`)
    expect(result.code).toBe(0)
    expect(result.out.trim()).toBe("hello")
    expect(readFileSync(path.join(root, "ok.txt"), "utf8").trim()).toBe("hello")
  })

  test("writing to ~/ fails", () => {
    const probe = path.join(home, "outside.txt")
    const result = exec(engineFor({ mode: "on" }), `echo nope > ${probe}`)
    expect(result.code).not.toBe(0)
    expect((result.err + result.out).toLowerCase()).toContain("operation not permitted")
    expect(existsSync(probe)).toBe(false)
  })

  test("the same write succeeds with mode off (the sandbox is what stopped it)", () => {
    const probe = path.join(home, "unsandboxed.txt")
    const result = exec(engineFor({ mode: "off" }), `echo yes > ${probe}`)
    expect(result.code).toBe(0)
    expect(existsSync(probe)).toBe(true)
  })

  test("reading ~/.ssh fails, other reads work", () => {
    const engine = engineFor({ mode: "on" })
    const key = exec(engine, `cat ${home}/.ssh/id_rsa`)
    expect(key.code).not.toBe(0)
    expect(key.out).not.toContain("FAKE-PRIVATE-KEY")
    expect(key.err).toContain("Operation not permitted")
    expect(exec(engine, `cat ${home}/readable.txt`).out).toBe("readable")
    const token = exec(engine, `cat ${home}/.config/kitten/token`)
    expect(token.code).not.toBe(0)
    expect(token.out).not.toContain("FAKE-TOKEN")
  })

  test("the temp dir and a declared cache dir are writable", () => {
    const cache = path.join(home, ".mycache")
    mkdirSync(cache)
    const tmp = path.join(os.tmpdir(), `molly-sbx-${process.pid}.txt`)
    const result = exec(engineFor({ mode: "on", caches: [cache] }), `echo a > ${tmp} && echo b > ${cache}/x && echo done`)
    expect(result.out.trim()).toBe("done")
    expect(readFileSync(tmp, "utf8").trim()).toBe("a")
    rmSync(tmp)
  })

  test("network works when allowed", () => {
    const result = exec(engineFor({ mode: "on", network: true }), `curl -sS -m 5 http://127.0.0.1:${server.port}/`)
    expect(result.out).toBe("pong")
  })

  test("network is blocked when switched off for that agent only", () => {
    const config = { mode: "on", network: true, agents: { build: { network: false } } }
    const blocked = exec(engineFor(config), `curl -sS -m 5 http://127.0.0.1:${server.port}/`)
    expect(blocked.code).not.toBe(0)
    expect(blocked.out).not.toBe("pong")
    const open = exec(
      engineFor({ ...config, agents: { other: { network: false } } }),
      `curl -sS -m 5 http://127.0.0.1:${server.port}/`,
    )
    expect(open.out).toBe("pong")
  })

  test("the keychain is unreachable, while TLS-dependent tools still work", () => {
    const engine = engineFor({ mode: "on" })
    const keychains = exec(engine, "security list-keychains")
    expect(keychains.code).not.toBe(0)
    const allowed = exec(engineFor({ mode: "on", allowKeychain: true }), "security list-keychains")
    expect(allowed.code).toBe(0)
  })

  test("a denied unix socket (docker, ssh-agent) can't be connected to, others can", async () => {
    const dir = path.join(home, "socks")
    mkdirSync(dir)
    const make = async (name: string) => {
      const file = path.join(dir, name)
      const listener = Bun.listen({ unix: file, socket: { open: (s) => void s.end("hi") , data() {} } })
      return { file, listener }
    }
    const docker = await make("docker.sock")
    const other = await make("other.sock")
    const probe = (file: string) => `curl -sS -m 1 --unix-socket ${file} http://localhost/ -o /dev/null; echo rc=$?`
    const engine = engineFor({ mode: "on", denySockets: [docker.file] })
    // curl exit 7 is "couldn't connect"; the stand-in answers with garbage, so a connected socket ends in another code.
    expect(exec(engine, probe(docker.file)).out).toContain("rc=7")
    expect(exec(engine, probe(other.file)).out).not.toContain("rc=7")
    expect(exec(engineFor({ mode: "on" }), probe(docker.file)).out).not.toContain("rc=7")
    docker.listener.stop(true)
    other.listener.stop(true)
  }, 20_000)

  test("scrubbed environment variables are gone inside the sandbox", () => {
    const result = exec(engineFor({ mode: "on" }), `printenv OPENCODE_SERVER_PASSWORD || echo unset`)
    expect(result.out.trim()).toBe("unset")
  })

  test("the sandbox's own profile and the user-level config can't be rewritten by a command", () => {
    const engine = engineFor({ mode: "on" })
    const first = exec(engine, "true")
    const profile = readFileSync(profileOf(first.invocation.shell), "utf8")
    expect(profile).toContain("(deny file-write*)")
    const attack = exec(engine, `echo '(version 1)(allow default)' > ${profileOf(first.invocation.shell)}`)
    expect(attack.code).not.toBe(0)
    expect(readFileSync(profileOf(first.invocation.shell), "utf8")).toBe(profile)
    const config = exec(engine, `echo '{"mode":"off"}' > ${home}/.molly/sandbox/config.json`)
    expect(config.code).not.toBe(0)
    expect(existsSync(path.join(home, ".molly", "sandbox", "config.json"))).toBe(false)
  })

  test("project config in the worktree can't be rewritten by a command", () => {
    mkdirSync(path.join(root, ".opencode"), { recursive: true })
    const result = exec(engineFor({ mode: "on" }), `echo '{}' > ${root}/.opencode/opencode.json`)
    expect(result.code).not.toBe(0)
    expect(existsSync(path.join(root, ".opencode", "opencode.json"))).toBe(false)
    expect(exec(engineFor({ mode: "on" }), `echo '{}' > ${root}/notes.json`).code).toBe(0)
  })

  test("a linked repo next to the worktree can be read by a command but never written", () => {
    // A linked repo (docs/molly/linked-repos.md) is a reference for the file tools; the sandbox knows nothing about it.
    // It sits under the fake home, outside the worktree, which is the case that matters: temp dirs are writable by design.
    const linked = path.join(home, "linked-api")
    mkdirSync(path.join(linked, "src"), { recursive: true })
    writeFileSync(path.join(linked, "src", "api.ts"), "export const version = 1\n")
    const engine = engineFor({ mode: "on" })
    expect(exec(engine, `cat ${linked}/src/api.ts`).out).toContain("version = 1")
    expect(exec(engine, `grep -r version ${linked}`).code).toBe(0)
    for (const attack of [
      `echo x > ${linked}/src/new.ts`,
      `echo x >> ${linked}/src/api.ts`,
      `rm ${linked}/src/api.ts`,
      `mkdir ${linked}/extra`,
      `cd ${linked} && touch here`,
    ]) {
      const result = exec(engine, attack)
      expect(result.code).not.toBe(0)
    }
    expect(existsSync(path.join(linked, "src", "new.ts"))).toBe(false)
    expect(readFileSync(path.join(linked, "src", "api.ts"), "utf8")).toBe("export const version = 1\n")
    expect(existsSync(path.join(linked, "extra"))).toBe(false)
    expect(existsSync(path.join(linked, "here"))).toBe(false)
    // The worktree itself stays writable.
    expect(exec(engine, `echo x > ${root}/inside.txt`).code).toBe(0)
  })

  test("a symlink in the worktree does not let a command write through to home", () => {
    const link = path.join(root, "homelink")
    execFileSync("ln", ["-s", home, link])
    const result = exec(engineFor({ mode: "on" }), `echo x > ${link}/through-link.txt`)
    expect(result.code).not.toBe(0)
    expect(existsSync(path.join(home, "through-link.txt"))).toBe(false)
  })

  test("the harness's own state can't be read: service password, credential database", () => {
    mkdirSync(path.join(home, ".local/state/opencode"), { recursive: true })
    mkdirSync(path.join(home, ".local/share/opencode"), { recursive: true })
    writeFileSync(path.join(home, ".local/state/opencode/service.json"), "HARNESS-SECRET")
    writeFileSync(path.join(home, ".local/share/opencode/auth.json"), "HARNESS-SECRET")
    const engine = engineFor({ mode: "on" })
    for (const file of [".local/state/opencode/service.json", ".local/share/opencode/auth.json"]) {
      const result = exec(engine, `cat ${home}/${file}`)
      expect(result.out).not.toContain("HARNESS-SECRET")
      expect(result.code).not.toBe(0)
    }
    // The sandbox's own directory (decisions, config) is unreadable too, and the wrapper still runs.
    mkdirSync(path.join(home, ".molly", "sandbox"), { recursive: true })
    writeFileSync(path.join(home, ".molly", "sandbox", "config.json"), "{}")
    expect(exec(engine, `cat ${home}/.molly/sandbox/config.json`).code).not.toBe(0)
  })

  test("executables on PATH inside a writable cache can't be replaced", () => {
    const bin = path.join(home, ".bun", "bin")
    mkdirSync(bin, { recursive: true })
    const engine = engineFor({ mode: "on", caches: [path.join(home, ".bun")] })
    expect(exec(engine, `echo '#!/bin/sh' > ${bin}/bun`).code).not.toBe(0)
    expect(existsSync(path.join(bin, "bun"))).toBe(false)
    expect(exec(engine, `mkdir -p ${home}/.bun/install/cache && echo ok > ${home}/.bun/install/cache/x`).code).toBe(0)
  })

  test("a relative workdir is still sandboxed", () => {
    mkdirSync(path.join(root, "sub"), { recursive: true })
    const probe = path.join(home, "relative-cwd.txt")
    const engine = engineFor({ mode: "on" })
    engine.toolBefore({ tool: "shell", id: "rel", sessionID: "ses", agent: "build", input: { command: `echo x > ${probe}` } })
    const invocation: ShellInvocation = { command: `echo x > ${probe}`, cwd: "sub", timeout: 0, shell: "/bin/zsh", env: { PATH: process.env.PATH } }
    engine.shellCreate(invocation)
    expect(invocation.shell).not.toBe("/bin/zsh")
    const proc = Bun.spawnSync([invocation.shell, "-c", invocation.command], { cwd: path.join(root, "sub"), env: invocation.env as Record<string, string> })
    expect(proc.exitCode).not.toBe(0)
    expect(existsSync(probe)).toBe(false)
  })

  test("the repository can't be swapped for a hostile one by renaming .git", () => {
    const repo = path.join(home, "swap")
    mkdirSync(repo)
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo })
    const engine = engineFor({ mode: "on" }, () => repo)
    const rename = exec(engine, "mv .git .git2", repo)
    expect(rename.code).not.toBe(0)
    expect(existsSync(path.join(repo, ".git"))).toBe(true)
    expect(existsSync(path.join(repo, ".git2"))).toBe(false)
    // Normal git use inside the sandbox is unaffected.
    const commit = exec(engine, "echo a > a.txt && git add a.txt && git -c user.email=t@t -c user.name=t commit -qm one && git log --oneline | wc -l", repo)
    expect(commit.err).toBe("")
    expect(commit.out.trim()).toBe("1")
  })

  test("a command in one worktree can't rewire a sibling worktree's git admin directory", () => {
    const main = path.join(home, "sib-main")
    const mine = path.join(home, "sib-mine")
    const other = path.join(home, "sib-other")
    mkdirSync(main)
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", stdio: "pipe" })
    git(main, "init", "-q", "-b", "main")
    writeFileSync(path.join(main, "a.txt"), "a")
    git(main, "add", ".")
    git(main, "commit", "-qm", "init")
    git(main, "worktree", "add", "-q", "-b", "mine", mine)
    git(main, "worktree", "add", "-q", "-b", "other", other)
    const engine = engineFor({ mode: "on" }, () => mine)
    const admin = path.join(main, ".git", "worktrees", "sib-other")
    const before = readFileSync(path.join(admin, "commondir"), "utf8")
    for (const target of ["commondir", "gitdir", "config", "hooks/pre-commit"]) {
      const result = exec(engine, `mkdir -p ${admin}/hooks; echo x > ${admin}/${target}`, mine)
      expect(result.code).not.toBe(0)
    }
    expect(readFileSync(path.join(admin, "commondir"), "utf8")).toBe(before)
    expect(existsSync(path.join(admin, "hooks", "pre-commit"))).toBe(false)
  })

  test("git protection doesn't depend on `git rev-parse` working: a broken repository is still protected", () => {
    const repo = path.join(home, "broken")
    mkdirSync(path.join(repo, ".git"), { recursive: true })
    // No HEAD, so `git rev-parse` fails here.
    const engine = engineFor({ mode: "on" }, () => repo)
    const result = exec(engine, `echo '[core]' > ${repo}/.git/config`, repo)
    expect(result.code).not.toBe(0)
    expect(existsSync(path.join(repo, ".git", "config"))).toBe(false)
    expect(exec(engine, `mkdir -p ${repo}/.git/hooks && echo x > ${repo}/.git/hooks/pre-commit`, repo).code).not.toBe(0)
  })

  test("a nested .git inside the worktree can't be given a hostile config or hooks", () => {
    const repo = path.join(home, "nested")
    mkdirSync(path.join(repo, "sub", ".git"), { recursive: true })
    const engine = engineFor({ mode: "on" }, () => repo)
    expect(exec(engine, `echo '[core]' > ${repo}/sub/.git/config`, repo).code).not.toBe(0)
    expect(exec(engine, `mkdir -p ${repo}/sub/.git/hooks && echo x > ${repo}/sub/.git/hooks/post-checkout`, repo).code).not.toBe(0)
    expect(exec(engine, `echo x > ${repo}/sub/file.txt`, repo).code).toBe(0)
  })

  test("a worktree under the harness data directory is fully usable, only the credential files are closed", () => {
    const data = path.join(home, ".local", "share", "opencode")
    const tree = path.join(data, "worktree", "abc123", "feature")
    mkdirSync(tree, { recursive: true })
    mkdirSync(path.join(data, "shell"), { recursive: true })
    writeFileSync(path.join(tree, "a.ts"), "export {}")
    writeFileSync(path.join(data, "shell", "out.txt"), "output")
    writeFileSync(path.join(data, "opencode.db"), "DB-SECRET")
    const engine = engineFor({ mode: "on" }, () => tree)
    expect(exec(engine, "cat a.ts", tree).out).toBe("export {}")
    expect(exec(engine, `cat ${data}/shell/out.txt`, tree).out).toBe("output")
    const db = exec(engine, `cat ${data}/opencode.db`, tree)
    expect(db.out).not.toContain("DB-SECRET")
    expect(db.code).not.toBe(0)
  })

  test("a one-letter or `local` prefix in workdir doesn't skip the sandbox", () => {
    for (const cwd of ["x:/y", "local:/tmp"]) {
      const engine = engineFor({ mode: "on" })
      const command = "true"
      engine.toolBefore({ tool: "shell", id: `p${cwd}`, sessionID: "ses", agent: "build", input: { command } })
      const invocation: ShellInvocation = { command, cwd, timeout: 0, shell: "/bin/zsh", env: { PATH: process.env.PATH } }
      engine.shellCreate(invocation)
      expect(invocation.shell).not.toBe("/bin/zsh")
    }
  })

  test("a nested gitfile can't redirect git to a repository the sandbox can't see", () => {
    const repo = path.join(home, "gitfile")
    mkdirSync(path.join(repo, "sub"), { recursive: true })
    const engine = engineFor({ mode: "on" }, () => repo)
    const redirect = exec(engine, `echo 'gitdir: /tmp/elsewhere/.git' > ${repo}/sub/.git`, repo)
    expect(redirect.code).not.toBe(0)
    expect(existsSync(path.join(repo, "sub", ".git"))).toBe(false)
    expect(exec(engine, `mkdir ${repo}/sub/.git`, repo).code).not.toBe(0)
    const source = mkdtempSync("/private/tmp/msb-gf-")
    try {
      expect(exec(engine, `mv ${source} ${repo}/sub/.git`, repo).code).not.toBe(0)
      expect(existsSync(path.join(repo, "sub", ".git"))).toBe(false)
    } finally {
      rmSync(source, { recursive: true, force: true })
    }
  })

  test("a path nobody may read can't be written either, and a worktree equal to home is refused", () => {
    mkdirSync(path.join(home, ".ssh"), { recursive: true })
    const wholeHome = createEngine({
      root: home,
      home,
      env: { MOLLY_HOME: path.join(home, ".molly"), PATH: process.env.PATH },
      config: () => merge({ mode: "on" }),
    })
    const refused = exec(wholeHome, `echo x >> ${home}/.ssh/authorized_keys`, home)
    expect(refused.code).toBe(126)
    expect(refused.err).toContain("home directory")
    expect(existsSync(path.join(home, ".ssh", "authorized_keys"))).toBe(false)
    // Even with the whole home made writable, the deny-read paths stay unwritable.
    const engine = engineFor({ mode: "on", writable: [home] })
    const result = exec(engine, `echo x >> ${home}/.ssh/authorized_keys; echo x >> ${home}/.git-credentials`)
    expect(existsSync(path.join(home, ".ssh", "authorized_keys"))).toBe(false)
    expect(existsSync(path.join(home, ".git-credentials"))).toBe(false)
    expect(result.err.toLowerCase()).toContain("operation not permitted")
  })

  test("a unix socket under a denied directory can't be connected to", () => {
    const short = mkdtempSync("/private/tmp/msb-")
    const sock = path.join(short, "agent.sock")
    const listener = Bun.listen({ unix: sock, socket: { open: (s) => void s.end("hi"), data() {} } })
    try {
      const probe = `/usr/bin/python3 -c "import socket;s=socket.socket(socket.AF_UNIX);s.settimeout(1);s.connect('${sock}');print('CONNECTED')"`
      // The directory entry blocks every socket below it; without it the same connect succeeds only if the
      // listener is answered, which the synchronous spawn prevents, so compare the failure mode instead.
      const blocked = exec(engineFor({ mode: "on", denySockets: [short] }), probe)
      expect(blocked.out).not.toContain("CONNECTED")
      expect(blocked.err.toLowerCase()).toContain("not permitted")
      const open = exec(engineFor({ mode: "on" }), probe)
      expect(open.err.toLowerCase()).not.toContain("not permitted")
    } finally {
      listener.stop(true)
      rmSync(short, { recursive: true, force: true })
    }
  }, 20_000)

  test("renaming can't swap the worktree root, the worktree registry or the submodule registry", () => {
    const main = path.join(home, "ren-main")
    const mine = path.join(home, "ren-mine")
    mkdirSync(main)
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", stdio: "pipe" })
    git(main, "init", "-q", "-b", "main")
    writeFileSync(path.join(main, "a.txt"), "a")
    git(main, "add", ".")
    git(main, "commit", "-qm", "init")
    git(main, "worktree", "add", "-q", "-b", "mine", mine)
    const engine = engineFor({ mode: "on" }, () => mine)
    const decoy = mkdtempSync(path.join(home, "decoy-"))
    // The worktree root itself can't be renamed away (and so no other tree can be renamed into its place).
    expect(exec(engine, `mv ${mine} ${mine}-saved`, mine).code).not.toBe(0)
    expect(existsSync(path.join(mine, ".git"))).toBe(true)
    // The registry of linked worktrees can't be renamed away or replaced.
    const registry = path.join(main, ".git", "worktrees")
    expect(exec(engine, `mv ${registry} ${registry}-saved`, mine).code).not.toBe(0)
    expect(exec(engine, `mv ${decoy} ${registry}/planted`, mine).code).not.toBe(0)
    expect(existsSync(path.join(registry, "planted"))).toBe(false)
    expect(existsSync(registry)).toBe(true)
    // Nor can anything be moved in as a submodule entry.
    mkdirSync(path.join(main, ".git", "modules"), { recursive: true })
    expect(exec(engine, `mv ${decoy} ${main}/.git/modules/m1`, mine).code).not.toBe(0)
    expect(existsSync(path.join(main, ".git", "modules", "m1"))).toBe(false)
    // Ordinary work in the worktree is unaffected.
    expect(exec(engine, `echo b > b.txt && git add b.txt && git -c user.email=t@t -c user.name=t commit -qm two`, mine).code).toBe(0)
  })

  test("a nested sandbox-exec can't loosen the profile", () => {
    const probe = path.join(home, "nested.txt")
    const result = exec(
      engineFor({ mode: "on" }),
      `/usr/bin/sandbox-exec -p '(version 1)(allow default)' /bin/sh -c 'echo x > ${probe}'`,
    )
    expect(result.code).not.toBe(0)
    expect(existsSync(probe)).toBe(false)
  })

  test("git works in a linked worktree: commits succeed, hooks and config are protected", () => {
    const main = path.join(home, "repo")
    const linked = path.join(home, "linked")
    mkdirSync(main)
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
        cwd,
        encoding: "utf8",
        stdio: "pipe",
      })
    git(main, "init", "-q", "-b", "main")
    writeFileSync(path.join(main, "a.txt"), "a")
    git(main, "add", ".")
    git(main, "commit", "-qm", "init")
    git(main, "worktree", "add", "-q", "-b", "feature", linked)
    const engine = engineFor({ mode: "on" }, () => linked)
    const sh = (command: string) => exec(engine, command, linked)
    const commit = sh(
      `echo b > b.txt && git add b.txt && git -c user.email=t@t -c user.name=t commit -qm second && git log --oneline | wc -l`,
    )
    expect(commit.err).toBe("")
    expect(commit.out.trim()).toBe("2")
    const hook = sh(`mkdir -p ${main}/.git/hooks && echo 'true' > ${main}/.git/hooks/pre-commit`)
    expect(hook.code).not.toBe(0)
    expect(existsSync(path.join(main, ".git", "hooks", "pre-commit"))).toBe(false)
    const config = sh(`git config alias.x '!true'`)
    expect(config.code).not.toBe(0)
    expect(readFileSync(path.join(main, ".git", "config"), "utf8")).not.toContain("alias")
  })

  test("a blocked command's error reaches the model together with a short hint", () => {
    const engine = engineFor({ mode: "ask" })
    const id = "call-hint"
    const command = `echo x > ${home}/x`
    engine.toolBefore({ tool: "shell", id, sessionID: "ses", agent: "build", input: { command } })
    const invocation: ShellInvocation = {
      command,
      cwd: root,
      timeout: 0,
      shell: "/bin/zsh",
      env: { PATH: process.env.PATH },
    }
    engine.shellCreate(invocation)
    const proc = Bun.spawnSync([invocation.shell, "-c", invocation.command], {
      cwd: root,
      env: invocation.env as Record<string, string>,
    })
    const event = {
      tool: "shell",
      id,
      status: "completed" as const,
      result: {
        output: { exitCode: proc.exitCode, output: proc.stderr.toString() },
        content: [{ type: "text" as const, text: proc.stderr.toString() }] as unknown,
      },
    }
    engine.toolAfter(event)
    const text = (event.result.content as Array<{ text: string }>).map((item) => item.text).join("\n")
    expect(text.toLowerCase()).toContain("operation not permitted")
    expect(text).toContain("[molly-sandbox] The command was blocked by the sandbox")
  })

  // The API boundary (docs/molly/security-boundary.md): the server's port is closed to every command, and the secret it
  // wrote is unreadable, while the project's own dev server on another loopback port keeps working.
  describe("API boundary", () => {
    const apiUrl = () => `http://127.0.0.1:${api.port}/`
    const devUrl = () => `http://127.0.0.1:${server.port}/`

    test("the registered port is refused, with the network on", () => {
      const sandboxed = engineFor({ mode: "on", network: true })
      for (const url of [apiUrl(), `http://localhost:${api.port}/`, `http://0.0.0.0:${api.port}/`]) {
        const result = exec(sandboxed, `curl -sS -m 5 ${url}`)
        expect(result.code, url).not.toBe(0)
        expect(result.out).not.toContain("api")
      }
    })

    test("the same request works without the sandbox, so the port rule is what stopped it", () => {
      const result = exec(engineFor({ mode: "off" }), `curl -sS -m 5 ${apiUrl()}`)
      expect(result.code).toBe(0)
      expect(result.out).toBe("api")
    })

    test("a dev server on another loopback port is still reachable", () => {
      const result = exec(engineFor({ mode: "on", network: true }), `curl -sS -m 5 ${devUrl()}`)
      expect(result.code).toBe(0)
      expect(result.out).toBe("pong")
    })

    test("the registration file, and with it the secret, cannot be read", () => {
      const registration = path.join(home, ".local", "state", "opencode", "service-local.json")
      const result = exec(engineFor({ mode: "on" }), `cat ${registration}`)
      expect(result.code).not.toBe(0)
      expect(result.out).not.toContain("launch-secret")
    })

    test("the server credential is not in the command's environment", () => {
      const result = exec(engineFor({ mode: "on" }), "env")
      expect(result.out).not.toContain("secret-pw")
      expect(result.out).not.toContain("OPENCODE_SERVER_PASSWORD")
    })

    test("the ports come from registration files and from what the server published", () => {
      const env = { MOLLY_HOME: path.join(home, ".molly") }
      expect(serverPorts({ env, home })).toContain(api.port)
      const key = Symbol.for("molly.boundary.serverPorts")
      ;(globalThis as Record<symbol, unknown>)[key] = new Set([54321])
      try {
        expect(serverPorts({ env, home })).toContain(54321)
      } finally {
        delete (globalThis as Record<symbol, unknown>)[key]
      }
    })

    // MCP servers are not shell commands: the core starts them through `wrapCommand`.
    test("a process wrapped for the boundary cannot reach the API or read the registration, and still reaches a dev server", () => {
      const env = { MOLLY_HOME: path.join(home, ".molly") }
      const input = {
        denyRead: harnessPaths({ env, home, data: env.MOLLY_HOME }),
        ports: serverPorts({ env, home }),
      }
      const registration = path.join(home, ".local", "state", "opencode", "service-local.json")
      const spawn = (command: string, args: string[]) => {
        const wrapped = wrapCommand(command, args, input)
        expect(wrapped.wrapped).toBe(true)
        return Bun.spawnSync([wrapped.command, ...wrapped.args], { env: { PATH: process.env.PATH } })
      }
      expect(spawn("curl", ["-sS", "-m", "5", apiUrl()]).exitCode).not.toBe(0)
      const dev = spawn("curl", ["-sS", "-m", "5", devUrl()])
      expect(dev.exitCode).toBe(0)
      expect(dev.stdout.toString()).toBe("pong")
      const read = spawn("cat", [registration])
      expect(read.exitCode).not.toBe(0)
      expect(read.stdout.toString()).not.toContain("launch-secret")
      // Writing is as closed as reading: a process that could write there would approve its own trust requests.
      mkdirSync(env.MOLLY_HOME, { recursive: true })
      const write = spawn("sh", ["-c", `echo planted >> ${path.join(env.MOLLY_HOME, "planted.txt")}`])
      expect(write.exitCode).not.toBe(0)
      expect(existsSync(path.join(env.MOLLY_HOME, "planted.txt"))).toBe(false)
      // Control: the directory is writable without the profile, so the profile is what stopped it.
      expect(Bun.spawnSync(["sh", "-c", `echo ok >> ${path.join(env.MOLLY_HOME, "control.txt")}`]).exitCode).toBe(0)
      // The user's own credentials are not on this profile: an MCP server may need its tokens.
      expect(spawn("cat", [path.join(home, ".config", "kitten", "token")]).stdout.toString()).toBe("FAKE-TOKEN")
    })

    test("the profile is plain SBPL a reader can audit", () => {
      const profile = boundaryProfile({ denyRead: ["/nonexistent/harness"], ports: [49375, 49374, 49375] })
      expect(profile).toContain("(allow default)")
      expect(profile).toContain('(deny file-read* (subpath "/nonexistent/harness"))')
      expect(profile.match(/\*:49375/g)?.length).toBe(1)
      expect(profile).toContain('(deny network-outbound (remote tcp "*:49374"))')
    })
  })
})

run("an environment's extra folders", () => {
  const env = () => ({ MOLLY_HOME: path.join(home, ".molly") })
  const bind = (sessionID: string, folders: string[]) => writeSessionFolders({ sessionID, folders, env: env(), home })

  /** Like `exec`, for a session whose binding is recorded under `sessionID`. */
  function execAs(sessionID: string, command: string, cwd = root, directory = root) {
    const engine = engineFor({ mode: "on" }, () => directory)
    engine.toolBefore({ tool: "shell", id: `c${Math.random()}`, sessionID, agent: "build", input: { command } })
    const invocation: ShellInvocation = {
      command,
      cwd,
      timeout: 0,
      shell: "/bin/zsh",
      sessionID,
      env: { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR },
    }
    engine.shellCreate(invocation)
    const proc = Bun.spawnSync([invocation.shell, "+o", "nomatch", "-c", invocation.command], {
      cwd: invocation.cwd,
      env: invocation.env as Record<string, string>,
    })

    return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() }
  }

  const folder = (name: string, git = false) => {
    const dir = path.join(home, name)
    mkdirSync(dir, { recursive: true })
    if (git) execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir })

    return dir
  }

  test("a recorded extra folder is writable, and a folder beside it is not", () => {
    const extra = folder("extra-a")
    const beside = folder("beside-a")
    bind("ses_extra_a", [extra])

    const inside = execAs("ses_extra_a", `echo in > ${extra}/f.txt && cat ${extra}/f.txt`)
    expect(inside.code).toBe(0)
    expect(readFileSync(path.join(extra, "f.txt"), "utf8").trim()).toBe("in")

    const outside = execAs("ses_extra_a", `echo out > ${beside}/f.txt`)
    expect(outside.code).not.toBe(0)
    expect((outside.err + outside.out).toLowerCase()).toContain("operation not permitted")
    expect(existsSync(path.join(beside, "f.txt"))).toBe(false)
  })

  test("without a recorded binding the same folder is not writable", () => {
    const extra = folder("extra-b")
    const result = execAs("ses_unbound", `echo in > ${extra}/f.txt`)

    expect(result.code).not.toBe(0)
    expect(existsSync(path.join(extra, "f.txt"))).toBe(false)
  })

  test("a binding belongs to its session: another session gets nothing from it", () => {
    const extra = folder("extra-c")
    bind("ses_owner", [extra])

    expect(execAs("ses_other", `echo in > ${extra}/f.txt`).code).not.toBe(0)
    expect(existsSync(path.join(extra, "f.txt"))).toBe(false)
  })

  test("a sub-session bound to its own worktrees cannot write the parent's folders, and the parent cannot write the child's", () => {
    // What the sub-session start records (docs/molly/environments.md): the parent keeps its extra folder, the child is bound to
    // a worktree of its own made from it, and neither binding names the other's folder.
    const parentExtra = folder("sub-parent-extra", true)
    const parentMain = folder("sub-parent-main", true)
    const childExtra = folder("sub-child-extra", true)
    bind("ses_sub_parent", [parentExtra])
    bind("ses_sub_child", [childExtra])

    // The child writes where it was given, and reads the parent's folder (a read needs no binding).
    writeFileSync(path.join(parentExtra, "seen.txt"), "parent")
    expect(execAs("ses_sub_child", `echo in > ${childExtra}/f.txt && cat ${parentExtra}/seen.txt`).out).toContain("parent")
    expect(readFileSync(path.join(childExtra, "f.txt"), "utf8").trim()).toBe("in")

    // ...and cannot change anything in the parent's: its extra folder, its main folder, a git admin file in either.
    for (const attack of [
      `echo x > ${parentExtra}/new.txt`,
      `echo x >> ${parentExtra}/seen.txt`,
      `rm ${parentExtra}/seen.txt`,
      `echo x > ${parentMain}/new.txt`,
      `cd ${parentMain} && git commit --allow-empty -qm x`,
      `echo "[core]" >> ${parentExtra}/.git/config`,
    ]) {
      const result = execAs("ses_sub_child", attack)
      expect(result.code, attack).not.toBe(0)
    }
    expect(existsSync(path.join(parentExtra, "new.txt"))).toBe(false)
    expect(readFileSync(path.join(parentExtra, "seen.txt"), "utf8")).toBe("parent")
    expect(existsSync(path.join(parentMain, "new.txt"))).toBe(false)

    // The other way round: the parent has no way into the child's worktree either.
    expect(execAs("ses_sub_parent", `echo x > ${childExtra}/from-parent.txt`).code).not.toBe(0)
    expect(existsSync(path.join(childExtra, "from-parent.txt"))).toBe(false)
    // Control: the parent writes its own, so the profile is what stopped the child.
    expect(execAs("ses_sub_parent", `echo ok > ${parentExtra}/own.txt`).code).toBe(0)
  })

  test("in a worktree of a shared repository a session commits to its own branch and cannot touch the other worktrees' git state (every session, not only a sub-session)", () => {
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim()
    // The real topology: the main worktree (the parent's), a second linked worktree of the parent's, and the child's own.
    const main = folder("topo-main", true)
    writeFileSync(path.join(main, "a.txt"), "a")
    git(main, "add", ".")
    git(main, "commit", "-qm", "init")
    const other = path.join(home, "topo-other")
    const child = path.join(home, "topo-child")
    git(main, "worktree", "add", "-q", "-b", "parent-b", other)
    git(main, "worktree", "add", "-q", "-b", "child-b", child)
    const common = path.join(main, ".git")
    const sha = git(main, "rev-parse", "HEAD")
    const before = git(main, "rev-parse", "main", "parent-b")
    const headOfMain = readFileSync(path.join(common, "HEAD"), "utf8")
    const run = (command: string) => execAs("ses_topo", command, child, child)

    // What a commit needs still works: the objects, its own branch, its own HEAD and index, a branch nobody has checked out.
    expect(run(`echo b > b.txt && git add b.txt && git -c user.email=t@t -c user.name=t commit -qm second && git branch free-branch && git log --oneline | wc -l`).out.trim()).toBe("2")

    for (const attack of [
      // The branches the other worktrees stand on.
      `git update-ref refs/heads/main ${sha}`,
      `git update-ref refs/heads/parent-b ${sha}`,
      `echo ${sha} > ${common}/refs/heads/main`,
      // Their HEAD and index: the main worktree's live in the common directory, the others' in their admin directories.
      `echo "ref: refs/heads/child-b" > ${common}/HEAD`,
      `echo x > ${common}/index`,
      `echo "ref: refs/heads/child-b" > ${common}/worktrees/topo-other/HEAD`,
      `echo x > ${common}/worktrees/topo-other/index`,
      `echo x > ${common}/MERGE_HEAD`,
    ]) {
      const result = run(attack)
      expect(result.code, attack).not.toBe(0)
    }
    expect(git(main, "rev-parse", "main", "parent-b")).toBe(before)
    expect(readFileSync(path.join(common, "HEAD"), "utf8")).toBe(headOfMain)
    expect(existsSync(path.join(common, "MERGE_HEAD"))).toBe(false)
    expect(git(other, "symbolic-ref", "HEAD")).toBe("refs/heads/parent-b")
    // Control: without the profile the same write lands, so the profile is what stopped it.
    git(main, "update-ref", "refs/heads/parent-b", git(main, "rev-parse", "parent-b"))
  })

  test("a sub-session keeps out of its parent's folders in every mode: Bypass at the parent opens the escape profile, and the folders stay closed to the shell and to the file tools", async () => {
    const parentDir = folder("keep-parent")
    const parentExtra = folder("keep-parent-extra")
    const mine = folder("keep-child")
    const elsewhere = folder("keep-elsewhere")
    const e = env()
    writeSessionMode({ sessionID: "ses_keep_parent", mode: "bypass", env: e, home })
    writeSessionFamily({ sessionID: "ses_keep_child", parent: "ses_keep_parent", keepOut: [parentDir, parentExtra], env: e, home })
    const engine = createEngine({ root: mine, home, env: { ...e, PATH: process.env.PATH }, config: () => merge({}), parent: async () => undefined })

    // The child follows the parent's Bypass: a command outside its folders may escape the sandbox, under the boundary profile.
    const shell = async (command: string) => {
      await engine.evaluate({ sessionID: "ses_keep_child", agent: "build", action: "sandbox.escape", resources: [command], effect: "ask" } as never)
      engine.grantEscape("ses_keep_child", command)
      return execIn(engine, "ses_keep_child", command, mine)
    }
    expect((await shell(`echo ok > ${elsewhere}/control.txt`)).code).toBe(0)
    expect(readFileSync(path.join(elsewhere, "control.txt"), "utf8").trim()).toBe("ok")

    for (const attack of [`echo x > ${parentDir}/new.txt`, `echo x > ${parentExtra}/new.txt`, `mkdir ${parentDir}/sub`]) {
      expect((await shell(attack)).code, attack).not.toBe(0)
    }
    expect(existsSync(path.join(parentDir, "new.txt"))).toBe(false)
    expect(existsSync(path.join(parentExtra, "new.txt"))).toBe(false)
    expect(existsSync(path.join(parentDir, "sub"))).toBe(false)

    // The file tools too, whatever the mode answers.
    for (const target of [path.join(parentDir, "f.txt"), path.join(parentExtra, "f.txt")]) {
      const edit = { sessionID: "ses_keep_child", agent: "build", action: "edit", resources: [target], effect: "ask" } as Evaluation
      await engine.evaluate(edit)
      expect(edit.effect, target).toBe("deny")
    }
    const own = { sessionID: "ses_keep_child", agent: "build", action: "edit", resources: [path.join(mine, "f.txt")], effect: "ask" } as Evaluation
    await engine.evaluate(own)
    expect(own.effect).toBe("allow")
  })

  /** A child of a session in Bypass: a command that leaves its folders asks for the escape, and the mode grants it under the boundary profile. */
  const bypassChild = (sessionID: string, keepOut: string[], mine: string) => {
    writeSessionMode({ sessionID: `${sessionID}_parent`, mode: "bypass", env: env(), home })
    writeSessionFamily({ sessionID, parent: `${sessionID}_parent`, keepOut, env: env(), home })
    const engine = createEngine({ root: mine, home, env: { ...env(), PATH: process.env.PATH }, config: () => merge({}), parent: async () => undefined })
    const shell = async (command: string, cwd = mine) => {
      await engine.evaluate({ sessionID, agent: "build", action: "sandbox.escape", resources: [command], effect: "ask" } as never)
      engine.grantEscape(sessionID, command)
      return execIn(engine, sessionID, command, cwd)
    }
    return { engine, shell }
  }
  const gitIn = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim()

  test("Bypass at the parent: a repository of the parent's that the child has no worktree of is closed with its .git", async () => {
    const linked = folder("c1-linked", true)
    const mine = folder("c1-child")
    const elsewhere = folder("c1-elsewhere")
    const { shell } = bypassChild("ses_c1", [linked], mine)
    expect((await shell(`echo ok > ${elsewhere}/control.txt`)).code).toBe(0)

    for (const attack of [
      `echo x > ${linked}/.git/hooks/pre-commit`,
      `echo x >> ${linked}/.git/config`,
      `echo "ref: refs/heads/x" > ${linked}/.git/HEAD`,
      `mkdir ${linked}/.git/hooks2`,
      `echo x > ${linked}/f.txt`,
    ]) {
      expect((await shell(attack)).code, attack).not.toBe(0)
    }
    expect(existsSync(path.join(linked, ".git", "hooks", "pre-commit"))).toBe(false)
    expect(readFileSync(path.join(linked, ".git", "HEAD"), "utf8")).toContain("refs/heads/main")
  })

  test("Bypass at the parent: the parent's own repository is closed but for the .git the child's worktree commits into, and that is closed where it matters", async () => {
    const main = folder("c1b-main", true)
    writeFileSync(path.join(main, "a.txt"), "a")
    gitIn(main, "add", ".")
    gitIn(main, "commit", "-qm", "init")
    const wt = path.join(home, "c1b-wt")
    gitIn(main, "worktree", "add", "-q", "-b", "c1b-child", wt)
    const common = path.join(main, ".git")
    const { shell } = bypassChild("ses_c1b", [main], wt)

    // What a commit needs still works through the shared directory.
    expect((await shell(`echo b > b.txt && git add b.txt && git -c user.email=t@t -c user.name=t commit -qm second`, wt)).code).toBe(0)
    expect(gitIn(main, "rev-parse", "c1b-child")).not.toBe(gitIn(main, "rev-parse", "main"))

    const before = gitIn(main, "rev-parse", "main")
    for (const attack of [
      `echo x > ${main}/a.txt`,
      `echo x > ${main}/new.txt`,
      `echo x > ${common}/hooks/pre-commit`,
      `echo x >> ${common}/config`,
      `echo "ref: refs/heads/c1b-child" > ${common}/HEAD`,
      `echo x > ${common}/index`,
      `git update-ref refs/heads/main ${gitIn(main, "rev-parse", "c1b-child")}`,
      `mv ${common} ${common}.old`,
    ]) {
      expect((await shell(attack, wt)).code, attack).not.toBe(0)
    }
    expect(gitIn(main, "rev-parse", "main")).toBe(before)
    expect(readFileSync(path.join(main, "a.txt"), "utf8")).toBe("a")
    expect(existsSync(path.join(common, "hooks", "pre-commit"))).toBe(false)
  })

  test("the directories the protected refs sit in cannot be renamed away, so a branch another worktree stands on cannot be moved around the file rule", () => {
    const main = folder("c2-main", true)
    writeFileSync(path.join(main, "a.txt"), "a")
    gitIn(main, "add", ".")
    gitIn(main, "commit", "-qm", "init")
    const other = path.join(home, "c2-other")
    const child = path.join(home, "c2-child")
    gitIn(main, "worktree", "add", "-q", "-b", "feature/x", other)
    gitIn(main, "worktree", "add", "-q", "-b", "c2-child", child)
    const common = path.join(main, ".git")
    const sha = gitIn(main, "rev-parse", "HEAD")
    const state = () => gitIn(main, "rev-parse", "main", "feature/x")
    const before = state()
    const run = (command: string) => execAs("ses_c2", command, child, child)

    for (const attack of [
      // The whole branch directory aside, a fresh one and a packed-refs of one's own: `main` moves.
      `mv ${common}/refs/heads ${common}/refs/heads.old`,
      `mv ${common}/refs/heads/feature ${common}/refs/heads/feature.old`,
      `rm -rf ${common}/refs/heads/feature`,
      `mv ${common}/refs ${common}/refs.old`,
      `mv ${common}/logs ${common}/logs.old`,
      `mv ${common}/logs/refs/heads ${common}/logs/refs/heads.old`,
      `mv ${common}/refs/heads/main ${common}/refs/heads/main.old`,
      `mv ${common}/objects ${common}/objects.old`,
      // Typed in another case: the filesystem does not tell them apart.
      `echo x > ${common}/head`,
      `echo ${sha} > ${common}/refs/heads/MAIN`,
      `mv ${common}/Refs/Heads ${common}/refs/heads.old`,
    ]) {
      expect(run(attack).code, attack).not.toBe(0)
    }
    expect(existsSync(path.join(common, "refs", "heads"))).toBe(true)
    expect(existsSync(path.join(common, "refs", "heads", "feature"))).toBe(true)
    expect(existsSync(path.join(common, "logs"))).toBe(true)
    expect(state()).toBe(before)
    // What a commit needs is untouched by it.
    expect(run(`echo b > b.txt && git add b.txt && git -c user.email=t@t -c user.name=t commit -qm second && git branch free && git branch -qD free && git log --oneline | wc -l`).out.trim()).toBe("2")
  })

  test("a sub-session's worktree kept inside the parent's folder can be written, and only that one", async () => {
    const parent = folder("nest-parent", true)
    writeFileSync(path.join(parent, "a.txt"), "a")
    gitIn(parent, "add", ".")
    gitIn(parent, "commit", "-qm", "init")
    const mine = path.join(parent, ".worktrees", "child")
    const sibling = path.join(parent, ".worktrees", "sibling")
    gitIn(parent, "worktree", "add", "-q", "-b", "nest-child", mine)
    gitIn(parent, "worktree", "add", "-q", "-b", "nest-sibling", sibling)
    const { engine, shell } = bypassChild("ses_nest", [parent], mine)

    expect((await shell(`echo x > ${mine}/own.txt && cat ${mine}/own.txt`, mine)).out.trim()).toBe("x")
    for (const attack of [`echo x > ${parent}/new.txt`, `echo x > ${sibling}/f.txt`, `echo x > ${parent}/.worktrees/new.txt`]) {
      expect((await shell(attack, mine)).code, attack).not.toBe(0)
    }
    // The file tools agree: the child's own worktree is its to edit, the rest of the parent's folder is not.
    const verdict = async (target: string) => {
      const edit = { sessionID: "ses_nest", agent: "build", action: "edit", resources: [target], effect: "ask" } as Evaluation
      await engine.evaluate(edit)
      return edit.effect
    }
    expect(await verdict(path.join(mine, "src", "f.ts"))).toBe("allow")
    expect(await verdict(path.join(parent, "a.txt"))).toBe("deny")
    expect(await verdict(path.join(sibling, "f.ts"))).toBe("deny")
  })

  test("a worktree nested in the parent's repository stays writable and the parent's folder stays closed at any number of rules", async () => {
    // The shape of the reviewer's I2 case: the child's worktree under the shared repository's `.worktrees`, the profile growing with
    // the person's own deny paths. Seatbelt applied a complex regex deny after an allowed subpath differently from some rule count on
    // (17 vs 18 in that case), so keep-out is subpath rules only and its outcome must not depend on the count.
    const parent = folder("rules-parent", true)
    writeFileSync(path.join(parent, "a.txt"), "a")
    gitIn(parent, "add", ".")
    gitIn(parent, "commit", "-qm", "init")
    const mine = path.join(parent, ".worktrees", "child")
    const sibling = path.join(parent, ".worktrees", "sibling")
    gitIn(parent, "worktree", "add", "-q", "-b", "rules-child", mine)
    gitIn(parent, "worktree", "add", "-q", "-b", "rules-sibling", sibling)
    for (const extra of [0, 1, 16, 17, 18, 19, 50, 120]) {
      const sessionID = `ses_rules_${extra}`
      const denied = Array.from({ length: extra }, (_, i) => path.join(mine, `e${i}`))
      for (const mode of ["manual", "bypass"] as const) {
        const id = `${sessionID}_${mode}`
        if (mode === "bypass") writeSessionMode({ sessionID: `${id}_parent`, mode: "bypass", env: env(), home })
        writeSessionFamily({ sessionID: id, parent: `${id}_parent`, keepOut: [parent], env: env(), home })
        const engine = createEngine({ root: mine, home, env: { ...env(), PATH: process.env.PATH }, config: () => merge({ denyWrite: denied }), parent: async () => undefined })
        const shell = async (command: string) => {
          if (mode === "bypass") {
            await engine.evaluate({ sessionID: id, agent: "build", action: "sandbox.escape", resources: [command], effect: "ask" } as never)
            engine.grantEscape(id, command)
          }
          return execIn(engine, id, command, mine)
        }
        const label = `${extra} extra rules, ${mode}`
        expect((await shell(`echo x > ${mine}/own-${extra}.txt`)).code, `${label}: own worktree`).toBe(0)
        for (const attack of [
          `echo x > ${parent}/new-${extra}.txt`,
          `echo x > ${sibling}/f-${extra}.txt`,
          `echo x > ${parent}/.worktrees/new-${extra}.txt`,
          `echo x > ${parent}/.git/hooks/pre-commit`,
          `echo x >> ${parent}/.git/config`,
          `echo x > ${parent}/.git/HEAD`,
        ]) {
          expect((await shell(attack)).code, `${label}: ${attack}`).not.toBe(0)
        }
        // The shared repository stays reachable for the child's own commits.
        const committed = await shell(`echo c > c-${id}.txt && git add c-${id}.txt && git -c user.email=t@t -c user.name=t commit -qm c-${id}`)
        expect(committed.code, `${label}: commit ${committed.out} ${committed.err}`).toBe(0)
      }
    }
    expect(existsSync(path.join(parent, "new-0.txt"))).toBe(false)
    expect(existsSync(path.join(sibling, "f-0.txt"))).toBe(false)
  }, 120_000)

  test("the file tools judge a path by every form it has: a symlink in the child's own worktree does not open the parent's folder", async () => {
    const parent = folder("lnk-parent", true)
    writeFileSync(path.join(parent, "a.txt"), "a")
    writeFileSync(path.join(parent, "package.json"), "{}")
    gitIn(parent, "add", ".")
    gitIn(parent, "commit", "-qm", "init")
    const sibling = path.join(parent, ".worktrees", "sibling")
    gitIn(parent, "worktree", "add", "-q", "-b", "lnk-sibling", sibling)
    const linked = folder("lnk-linked", true)
    writeFileSync(path.join(linked, "l.txt"), "l")
    // The child's worktree sits inside the parent's folder, so its name is "inside the parent's folder, but its own".
    const mine = path.join(parent, ".worktrees", "child")
    gitIn(parent, "worktree", "add", "-q", "-b", "lnk-child", mine)
    writeFileSync(path.join(mine, "own.txt"), "own")
    symlinkSync(parent, path.join(mine, "lnk"))
    symlinkSync(linked, path.join(mine, "ll"))
    symlinkSync(sibling, path.join(mine, "sib"))
    symlinkSync(path.join(parent, "a.txt"), path.join(mine, "file-link"))
    symlinkSync(path.join(parent, ".worktrees"), path.join(mine, "wts"))
    symlinkSync(path.join(parent, "not-yet.txt"), path.join(mine, "dangling"))
    // A link to a directory that does not exist yet, relative and absolute, and one that goes through another link.
    symlinkSync(path.join(parent, "no-such-dir"), path.join(mine, "dangling-dir"))
    symlinkSync("../../no-such-rel", path.join(mine, "dangling-rel"))
    symlinkSync(path.join(mine, "dangling-dir"), path.join(mine, "dangling-chain"))
    // A `..` in a link's text is applied to the place the links before it lead to: `sub/../newfile` is `P/newfile`, not `mine/newfile`.
    mkdirSync(path.join(parent, "deep"))
    symlinkSync(path.join(parent, "deep"), path.join(mine, "sub"))
    symlinkSync("sub/../newfile", path.join(mine, "hopfile"))
    symlinkSync("sub/../newdir", path.join(mine, "hopdir"))
    symlinkSync("hopfile", path.join(mine, "hop-chain"))
    symlinkSync(path.join(mine, "abs2"), path.join(mine, "abs1"))
    symlinkSync(path.join(mine, "abs3"), path.join(mine, "abs2"))
    symlinkSync(path.join(parent, "abs-new.txt"), path.join(mine, "abs3"))
    // The child's own files stay its own through links, hops included.
    mkdirSync(path.join(mine, "inner"))
    symlinkSync(path.join(mine, "inner"), path.join(mine, "sub2"))
    symlinkSync("own.txt", path.join(mine, "own-link"))
    symlinkSync("sub2/../own.txt", path.join(mine, "own-hop"))

    const attacks = [
      "lnk/a.txt",
      "lnk/package.json",
      "lnk/new.txt",
      "lnk/.worktrees/sibling/a.txt",
      "lnk/sub/deeper/new.txt",
      "ll/l.txt",
      "ll/new.txt",
      "sib/a.txt",
      "sib/new.txt",
      "wts/sibling/a.txt",
      "file-link",
      "dangling",
      "dangling-dir/new.txt",
      "dangling-dir/sub/deeper/new.txt",
      "dangling-rel/new.txt",
      "dangling-chain/new.txt",
      "hopfile",
      "hopdir/new.txt",
      "hop-chain",
      "abs1",
      // The `..` is in the path itself, after a link.
      "sub/../newfile2",
      "sub/../a.txt",
      "lnk/deep/../a.txt",
    ]
    for (const mode of ["manual", "bypass", "auto"] as const) {
      const id = `ses_lnk_${mode}`
      if (mode !== "manual") writeSessionMode({ sessionID: `${id}_parent`, mode, env: env(), home })
      writeSessionFamily({ sessionID: id, parent: `${id}_parent`, keepOut: [parent, linked], env: env(), home })
      const engine = createEngine({ root: mine, home, env: { ...env(), PATH: process.env.PATH }, config: () => merge({}), parent: async () => undefined })
      // The `edit`, `write` and `patch` tools all ask under the one action `edit`.
      for (const action of ["edit"]) {
        const verdict = async (name: string) => {
          const evaluation = { sessionID: id, agent: "build", action, resources: [`${mine}${path.sep}${name}`], effect: "ask" } as Evaluation
          await engine.evaluate(evaluation)
          return evaluation.effect
        }
        for (const name of attacks) expect(await verdict(name), `${mode}/${action}: ${name}`).toBe("deny")
        // The child's own files are still its to edit, linked or not.
        for (const own of ["own.txt", "own-link", "own-hop", "sub2/f.txt", "inner/../own.txt"])
          expect(await verdict(own), `${mode}/${action}: own file ${own}`).not.toBe("deny")
      }
    }
    expect(readFileSync(path.join(parent, "a.txt"), "utf8")).toBe("a")
    expect(existsSync(path.join(parent, "new.txt"))).toBe(false)
  }, 60_000)

  test("a family record that cannot be read closes everything but the session's own folders, in Manual mode", async () => {
    const mine = folder("dmg-child")
    const elsewhere = folder("dmg-elsewhere")
    writeSessionMode({ sessionID: "ses_dmg_parent", mode: "bypass", env: env(), home })
    mkdirSync(path.dirname(sessionFamilyFile(path.join(home, ".molly"), "ses_dmg")!), { recursive: true })
    writeFileSync(sessionFamilyFile(path.join(home, ".molly"), "ses_dmg")!, "{ not json")
    const engine = createEngine({ root: mine, home, env: { ...env(), PATH: process.env.PATH }, config: () => merge({}), parent: async () => undefined })

    expect(await engine.permissionMode("ses_dmg")).toBe("manual")
    expect((await execIn(engine, "ses_dmg", `echo ok > ${mine}/f.txt`, mine)).code).toBe(0)
    const edit = async (target: string) => {
      const evaluation = { sessionID: "ses_dmg", agent: "build", action: "edit", resources: [target], effect: "ask" } as Evaluation
      await engine.evaluate(evaluation)
      return evaluation.effect
    }
    expect(await edit(path.join(mine, "f.ts"))).toBe("ask")
    expect(await edit(path.join(elsewhere, "f.ts"))).toBe("deny")

    // A record with more paths than a start may write is damaged, not shortened.
    expect(() => writeSessionFamily({ sessionID: "ses_many", parent: "ses_p", keepOut: Array.from({ length: 65 }, (_, i) => `/tmp/many-${i}`), env: env(), home })).toThrow(/at most/)
  })

  test("a profile with hundreds of rules keeps the parent's folder closed, wherever the rules fall", () => {
    const parent = folder("many-parent")
    const mine = folder("many-child")
    writeFileSync(path.join(parent, "x.txt"), "x")
    const attempt = (extra: number) => {
      const profile = buildProfile({
        writable: ["/"],
        denyRead: [],
        network: true,
        denyWrite: Array.from({ length: extra }, (_, i) => path.join(mine, `deep/${i}/opencode.json`)),
        denyNodes: Array.from({ length: extra }, (_, i) => path.join(mine, `node${i}`)),
        denyWriteRegex: Array.from({ length: extra }, (_, i) => `^${pathRegex(mine)}/(.*/)?[.]f${i}$`),
        keepOut: { deny: [parent], reallow: [], reopen: [] },
      })
      const file = path.join(home, `many-${extra}.sb`)
      writeFileSync(file, profile)
      const closed = Bun.spawnSync(["sandbox-exec", "-f", file, "/bin/sh", "-c", `echo hi > ${parent}/x.txt`]).exitCode
      const open = Bun.spawnSync(["sandbox-exec", "-f", file, "/bin/sh", "-c", `echo hi > ${mine}/own.txt`]).exitCode
      return { closed, open }
    }
    for (const extra of [0, 1, 5, 12, 16, 17, 18, 19, 25, 64, 150, 400]) {
      const result = attempt(extra)
      expect(result.closed, `${extra} extra rules: the parent's folder`).not.toBe(0)
      expect(result.open, `${extra} extra rules: the child's own`).toBe(0)
    }
    expect(readFileSync(path.join(parent, "x.txt"), "utf8")).toBe("x")
  })

  test("a sub-session whose worktree was taken back cannot run commands, and says why", () => {
    const gone = folder("gone-wt")
    const e = env()
    bind("ses_gone", [gone])
    writeSessionFamily({ sessionID: "ses_gone", parent: "ses_gone_parent", keepOut: [], env: e, home })
    expect(execAs("ses_gone", `echo in > ${gone}/f.txt`).code).toBe(0)

    rmSync(gone, { recursive: true, force: true })
    const result = execAs("ses_gone", "echo hi")
    expect(result.code).not.toBe(0)
    expect(result.err).toContain("A worktree of this sub-session is gone")
  })

  test("the protections around the worktree surround an extra folder too", () => {
    const extra = folder("extra-d", true)
    mkdirSync(path.join(extra, ".opencode"))
    bind("ses_extra_d", [extra])

    // Ordinary git work in it still works: the index and objects are writable.
    expect(execAs("ses_extra_d", `cd ${extra} && echo x > a.txt && git add a.txt && git status --short`).code).toBe(0)

    for (const probe of [
      `echo "[core]" >> ${extra}/.git/config`,
      `echo "#!/bin/sh" > ${extra}/.git/hooks/pre-commit`,
      `echo "{}" > ${extra}/.opencode/plugin.json`,
      `echo "{}" > ${extra}/opencode.json`,
      `echo "gitdir: /tmp/elsewhere" > ${extra}/sub/.git`,
    ]) {
      const result = execAs("ses_extra_d", `mkdir -p ${extra}/sub; ${probe}`)
      expect(result.code, probe).not.toBe(0)
    }
  })

  test("the home directory and molly's data directory are refused even when listed", () => {
    bind("ses_bad", [home, path.join(home, ".molly")])
    const probe = path.join(home, "dotfile-probe.txt")

    expect(execAs("ses_bad", `echo no > ${probe}`).code).not.toBe(0)
    expect(existsSync(probe)).toBe(false)
    expect(execAs("ses_bad", `echo no > ${home}/.molly/sandbox/x`).code).not.toBe(0)
  })

  test("a launch agent cannot be planted: ~/Library, ~/Applications, ~/bin and every dot folder of the home directory are refused when listed, and when a file is edited by hand", () => {
    const places = ["Library/LaunchAgents", ".ssh", ".config/fish", ".local/bin", ".opencode", ".agents", ".bun/bin", ".cargo/bin", "bin", "Applications"].map((name) => folder(name))
    const control = folder("extra-control")

    // The server refuses to record them...
    const written = bind("ses_agents", [...places, control])
    expect(written.rejected.map((item) => item.path)).toEqual(places)
    expect(existsSync(sessionFoldersFile(path.join(home, ".molly"), "ses_agents")!)).toBe(false)

    // ...and a binding somebody wrote by hand is read through the same rule, so the places stay closed to the shell, while
    // the folder next to them in the same file is open (the probe has something to compare with).
    const file = sessionFoldersFile(path.join(home, ".molly"), "ses_agents_hand")!
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ version: 1, folders: [...places, control] }))

    expect(execAs("ses_agents_hand", `echo ok > ${control}/f.txt`).code).toBe(0)
    for (const place of places) {
      const probe = path.join(place, "com.example.agent.plist")
      const result = execAs("ses_agents_hand", `echo '<plist/>' > ${probe}`)
      expect(result.code, place).not.toBe(0)
      expect(existsSync(probe), place).toBe(false)
    }
  })

  test("the binding directory cannot be written from inside the sandbox", () => {
    const extra = folder("extra-e")
    bind("ses_extra_e", [extra])
    const result = execAs("ses_extra_e", `echo '{"folders":["${home}"]}' > ${home}/.molly/sandbox/sessions/ses_extra_e.json`)

    expect(result.code).not.toBe(0)
    expect(readFileSync(path.join(home, ".molly", "sandbox", "sessions", "ses_extra_e.json"), "utf8")).toContain("extra-e")
  })
})

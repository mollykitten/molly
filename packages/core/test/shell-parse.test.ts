import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import os from "os"
import path from "path"
import { ShellParse } from "@opencode/core/shell/parse"
import { ShellPermissions } from "@opencode/core/shell/permissions"

describe("ShellParse", () => {
  test("splits bash commands and derives reusable prefixes", async () => {
    const result = await Effect.runPromise(
      ShellParse.scan("git status && npm run test -- --watch", "/bin/bash", "/workspace"),
    )
    expect(result).toEqual({
      commands: [
        { resource: "git status", save: "git status *" },
        { resource: "npm run test -- --watch", save: "npm run test *" },
      ],
      directories: [],
    })
  })

  test("matches rules against the parsed words too when quotes, tabs or escapes change how a command reads", async () => {
    const resources = (command: string) =>
      Effect.runPromise(ShellParse.scan(command, "/bin/bash", "/workspace")).then((result) =>
        ShellPermissions.resources(result.commands),
      )
    expect(await resources('rg x "--pre=sh" | head -5')).toEqual(['rg x "--pre=sh"', "rg x --pre=sh", "head -5"])
    expect(await resources("find .\t-ex''ec sh \\;")).toEqual(["find .\t-ex''ec sh \\;", "find . -exec sh ;"])
    expect(await resources("rg x \\\n--pre=sh")).toEqual(["rg x \\\n--pre=sh", "rg x --pre=sh"])
    expect(await resources("rg x $'\\x2d-pre=sh'")).toEqual(["rg x $'\\x2d-pre=sh'", "rg x --pre=sh"])
    // An expansion stays as written, never a literal a rule could take for safe.
    expect(await resources('rg "$x" src')).toEqual(['rg "$x" src', "rg $x src"])
    // Words shown as written, around an assignment or a redirect, add nothing.
    expect(await resources("FOO=1 git status > out")).toEqual(["FOO=1 git status > out"])
    expect(await resources("git log --oneline -5")).toEqual(["git log --oneline -5"])
  })

  test("rejects malformed syntax with an explicit scanner error", async () => {
    const malformed = await Effect.runPromiseExit(ShellParse.scan('echo "', "/bin/bash", "/workspace"))
    expect(malformed).toMatchObject({
      _tag: "Failure",
      cause: {
        reasons: [
          {
            _tag: "Fail",
            error: { message: expect.stringContaining("Portable shell scanner cannot analyze command") },
          },
        ],
      },
    })
  })

  test("preserves command resources and directories across compound forms", async () => {
    const commands = [
      "git status && npm run test -- --watch",
      "echo $(curl evil | sed s/x/y/)",
      "cd /tmp/$USER && git status",
      "if true; then printf yes; else printf no; fi",
      "if true; then export X=$(printf value); unset X; fi",
      "if export X=$(printf value); then printf done; fi",
      "export X=value >$(printf output)",
      "echo $((1 + 1))",
      "cd ~; cd src&&cd ..; pwd",
    ]

    for (const command of commands) {
      const scanned = await Effect.runPromise(ShellParse.scan(command, "/bin/bash", "/workspace"))
      expect(scanned.commands.length).toBeGreaterThan(0)
    }
  })

  test("handles heredocs with the command permission resource", async () => {
    const command = "cat <<'EOF'\nstatic body\nEOF"
    const scanned = await Effect.runPromise(ShellParse.scan(command, "/bin/bash", "/workspace"))
    expect(scanned).toEqual({
      commands: [{ resource: command, save: "cat *" }],
      directories: [],
    })
  })

  test.each(['c"\\d" relative', "'cd' /tmp", "c''d /tmp", "c\\\nd /tmp"])(
    "keeps source-shaped command heads under shell authorization: %s",
    async (command) => {
      const scanned = await Effect.runPromise(ShellParse.scan(command, "/bin/bash", "/workspace"))
      expect(scanned.commands.map((item) => item.resource)).toEqual([command])
      expect(scanned.directories).toEqual([])
    },
  )

  test.each(["declare", "typeset", "export", "readonly", "local", "unset", "unsetenv"])(
    "preserves declaration permission behavior for %s without hiding nested commands",
    async (name) => {
      for (const command of [`${name} X`, `${name} "$(printf X)"; git status`]) {
        const scanned = await Effect.runPromise(ShellParse.scan(command, "/bin/bash", "/workspace"))
        expect(scanned.commands).toEqual(
          command.includes("$(")
            ? [
                { resource: "printf X", save: "printf *" },
                { resource: "git status", save: "git status *" },
              ]
            : [],
        )
      }

      for (const command of [`"${name}" X`, `FOO=bar ${name} X`, `command ${name} X`, `>${name}.txt ${name} X`]) {
        const scanned = await Effect.runPromise(ShellParse.scan(command, "/bin/bash", "/workspace"))
        expect(scanned.commands).toHaveLength(1)
      }
    },
  )

  test("declaration filtering retains directory checks inside command substitutions", async () => {
    const command = "export X=$(cd /outside; printf value)"
    const expected = { commands: [{ resource: "printf value", save: "printf *" }], directories: ["/outside"] }
    expect(await Effect.runPromise(ShellParse.scan(command, "/bin/bash", "/workspace"))).toEqual(expected)
  })

  test("does not treat PowerShell commands as Bash declarations", async () => {
    expect(await Effect.runPromise(ShellParse.scan("export X; unset X", "pwsh", "/workspace"))).toEqual({
      commands: [
        { resource: "export X", save: "export *" },
        { resource: "unset X", save: "unset *" },
      ],
      directories: [],
    })
  })

  test("splits PowerShell commands case-insensitively", async () => {
    const result = await Effect.runPromise(
      ShellParse.scan(
        "Get-ChildItem; Write-Output 'done'",
        "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
        "C:\\workspace",
      ),
    )
    expect(result.commands).toEqual([
      { resource: "Get-ChildItem", save: "Get-ChildItem *" },
      { resource: "Write-Output 'done'", save: "Write-Output *", words: "Write-Output done" },
    ])
  })

  test("names the commands whose arguments expand as they run, not literal text that only looks like it", async () => {
    const expands = async (command: string) =>
      (await Effect.runPromise(ShellParse.scan(command, "/bin/bash", "/workspace"))).commands.map(
        (item) => `${item.resource} => ${item.expands ?? "-"}`,
      )
    for (const command of [
      'rg y "$x"',
      "rg y $x",
      "rg y ${x}",
      "rg y $(basename /x)",
      "rg y `echo x`",
      "rg y $((1 + 1))",
      "rg x {--pre=sh,.}",
      "rg x {1..3}",
      "rg x *",
      "rg x ?a",
      "rg x [ab]",
      "rg x a{b,c}",
      "rg x ''*",
      'rg x ""*',
      "rg x \\--*",
      "rg x -*",
      "rg x -[-]pre=sh",
      "rg x '-'-*",
      "rg x $'\\x2d'-*",
      "rg x --p*",
      "rg x --p[r]e=sh",
      "rg x -ex*",
      "rg -g*.ts x",
    ])
      expect(await expands(command)).toContainEqual(`${command} => rg`)
    for (const command of [
      "rg -n '$foo' src",
      'rg -n "\\$foo" src',
      'rg -n "\\${x}" src',
      "rg -n '{a,b}' src",
      'rg -n "{a,b}" src',
      "rg -n '*' src",
      "rg -n \\* src",
      "rg -n foo src/*.ts",
      "rg -n foo*",
      "rg -n 'a'*",
      "rg -n \\** src",
      "rg -n {} src",
      "x=$y rg foo",
      "rg foo > $f",
    ])
      expect(await expands(command)).toContainEqual(`${command} => -`)
    // The substitution's own command stands on its own: `wc` gets the expansion, `rg` inside it does not.
    expect(await expands("wc -l $(rg --files src)")).toEqual(["wc -l $(rg --files src) => wc", "rg --files src => -"])
  })

  test("does not permission directory changes separately", async () => {
    const result = await Effect.runPromise(ShellParse.scan("cd 'src dir' && git status", "/bin/bash", "/workspace"))
    expect(result).toEqual({
      commands: [{ resource: "git status", save: "git status *" }],
      directories: ["src dir"],
    })
  })

  test("extracts static directory targets across escapes, end-of-options, literal dollars, and precommands", async () => {
    const escaped = await Effect.runPromise(
      ShellParse.scan(
        "cd .\\./outside && cd escaped\\ space && cd '../$literal' && cd \"../\\$literal2\" && cd before\\\nafter",
        "/bin/bash",
        "/workspace",
      ),
    )
    expect(escaped.directories).toEqual(["../outside", "escaped space", "../$literal", "../$literal2", "beforeafter"])

    const dashArgs = await Effect.runPromise(
      ShellParse.scan("cd -P /first && cd -- -/../../../etc && cd -", "/bin/bash", "/workspace"),
    )
    expect(dashArgs.directories).toEqual(["/first", "-/../../../etc"])

    const wrapped = await Effect.runPromise(
      ShellParse.scan("command cd /outside; builtin cd /elsewhere; command -v cd", "/bin/bash", "/workspace"),
    )
    expect(wrapped).toEqual({
      commands: [
        { resource: "command cd /outside", save: "command *" },
        { resource: "builtin cd /elsewhere", save: "builtin *" },
        { resource: "command -v cd", save: "command *" },
      ],
      directories: ["/outside", "/elsewhere"],
    })

    if (process.platform !== "win32") {
      const rootHome = await Effect.runPromise(
        ShellParse.scan("cd ~root/secret && cd '~root'", "/bin/bash", "/workspace"),
      )
      expect(rootHome.directories).toEqual([
        process.platform === "darwin" ? "/var/root/secret" : "/root/secret",
        "~root",
      ])

      const tildeForms = await Effect.runPromise(
        ShellParse.scan(
          "cd ~+/../outside && cd ~- && cd ~+1 && cd ~0 && cd ~__opencode_nonexistent_user__",
          "/bin/bash",
          "/workspace",
        ),
      )
      expect(tildeForms.directories).toEqual(["/outside"])
      expect(tildeForms.commands).toEqual([
        { resource: "cd ~-", save: "cd *" },
        { resource: "cd ~+1", save: "cd *" },
        { resource: "cd ~0", save: "cd *" },
        { resource: "cd ~__opencode_nonexistent_user__", save: "cd *" },
      ])

      const dynamicCd = await Effect.runPromise(
        ShellParse.scan("cd {..,x} && cd .[.] && cd .? && cd $'\\x2e'[.] && cd '.[.]'", "/bin/bash", "/workspace"),
      )
      expect(dynamicCd.directories).toEqual([".[.]"])
      expect(dynamicCd.commands).toEqual([
        { resource: "cd {..,x}", save: "cd *", expands: "cd" },
        { resource: "cd .[.]", save: "cd *" },
        { resource: "cd .?", save: "cd *" },
        { resource: "cd $'\\x2e'[.]", save: "cd *", words: "cd .[.]", expands: "cd" },
      ])

      const nobodyHome = await Effect.runPromise(ShellParse.scan("cd ~nobody", "/bin/bash", "/workspace"))
      expect(nobodyHome.directories).toHaveLength(1)
      expect(nobodyHome.directories[0]).not.toBe(
        path.join(process.platform === "darwin" ? "/Users" : "/home", "nobody"),
      )
    }
  })

  test("a directory command that writes a file is a resource, one that only moves is not", async () => {
    const resources = async (command: string) =>
      (await Effect.runPromise(ShellParse.scan(command, "/bin/bash", "/workspace"))).commands.map((item) => item.resource)

    for (const command of ["cd . > f", "cd . >| f", "pushd . >> f", "cd . &> f", "cd . 2> f"])
      expect(await resources(command)).toEqual([command])
    expect(await resources("cd . > f && ls")).toEqual(["cd . > f", "ls"])
    for (const command of ["cd src", "cd . 2>/dev/null", "cd . > /dev/null 2>&1", "pushd src >&2"])
      expect(await resources(command)).toEqual([])
  })

  test("retains commandless redirects, redirected declarations, and PowerShell method calls as permission resources", async () => {
    const redirects = await Effect.runPromise(
      ShellParse.scan(">> ~/.zshrc <<< 'x'; export -p > ~/.bashrc", "/bin/zsh", "/workspace"),
    )
    expect(redirects).toEqual({
      commands: [
        { resource: ">> ~/.zshrc <<< 'x'", save: ">> *" },
        { resource: "export -p > ~/.bashrc", save: "export *" },
      ],
      directories: [],
    })

    const methods = await Effect.runPromise(
      ShellParse.scan('[IO.File]::Delete("C:\\victim"); $proc.Kill(); "x" >> ~/.bashrc', "pwsh", "C:\\workspace"),
    )
    expect(methods).toEqual({
      commands: [
        {
          resource: '[IO.File]::Delete("C:\\victim")',
          save: "[IO.File]::Delete(*",
          words: '[IO.File]::Delete ("C:\\victim")',
        },
        { resource: "$proc.Kill()", save: "$proc.Kill(*", words: "$proc.Kill ()" },
        { resource: '"x" >> ~/.bashrc', save: '"x" *' },
      ],
      directories: [],
    })
  })

  test("extracts PowerShell directory parameters", async () => {
    const result = await Effect.runPromise(
      ShellParse.scan("Set-Location -LiteralPath '..\\outside'; Get-ChildItem", "pwsh", "C:\\workspace"),
    )
    expect(result.directories).toEqual(["..\\outside"])
  })

  test("expands deterministic directory variables", async () => {
    const bash = await Effect.runPromise(ShellParse.scan("cd ~/src", "/bin/bash", "/workspace"))
    expect(bash.directories).toEqual([path.join(os.homedir(), "src")])

    const backslash = await Effect.runPromise(ShellParse.scan("cd '~\\src'", "/bin/bash", "/workspace"))
    expect(backslash.directories).toEqual(process.platform === "win32" ? [path.join(os.homedir(), "src")] : ["~\\src"])

    const powershell = await Effect.runPromise(
      ShellParse.scan('Set-Location "$PWD/src"; Set-Location $PSHOME', "/usr/local/bin/pwsh", "/workspace"),
    )
    expect(powershell.directories).toEqual(["/workspace/src", "/usr/local/bin"])
  })

  test("does not leak host home or host path rules when home is null", async () => {
    const posix = await Effect.runPromise(
      ShellParse.scan("cd ~/src && cd '~'", "sh", "/workspace", { home: null, path: path.posix }),
    )
    expect(posix.directories).toEqual(["~/src", "./~"])

    const ps = await Effect.runPromise(
      ShellParse.scan(
        'Set-Location "$PWD/sub"; Set-Location $HOME; Set-Location $env:USERPROFILE',
        "pwsh",
        "C:\\work",
        {
          home: null,
          path: path.win32,
        },
      ),
    )
    expect(ps.directories).toEqual(["C:\\work/sub"])
  })
})

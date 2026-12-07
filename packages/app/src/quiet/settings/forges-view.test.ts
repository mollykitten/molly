import { describe, expect, test } from "bun:test"
import { BUILTIN_HOSTS, allHosts, checkKey, forgeLines, forgetHost, portRefused, hintOf, hostReady, installHelp, loginCommand, statusTone, type Check } from "./forges-view"

const acme = { hostname: "git.acme.dev", forge: "gitlab" } as const

const corp = { hostname: "git.corp.example:8443", forge: "gitlab" } as const

const done = (auth: "signed-in" | "signed-out" | "missing"): Check => ({ type: "done", auth })

describe("forgeLines", () => {
  test("the two public hosts come first and cannot be removed; the rest keep the server's order", () => {
    const lines = forgeLines([acme, corp], {})

    expect(lines.map((line) => line.hostname)).toEqual(["github.com", "gitlab.com", "git.acme.dev", "git.corp.example:8443"])
    expect(lines.map((line) => line.builtin)).toEqual([true, true, false, false])
  })

  test("a public host in the server's list is not drawn twice", () => {
    expect(allHosts([{ hostname: "GitHub.com", forge: "github" }, acme]).map((host) => host.hostname)).toEqual(["github.com", "gitlab.com", "git.acme.dev"])
  })

  test("a host nobody asked about yet is being checked", () => {
    expect(forgeLines([acme], {}).map((line) => line.status)).toEqual(["checking", "checking", "checking"])
  })

  test("each host takes its own answer", () => {
    const lines = forgeLines([acme, corp], {
      [checkKey({ hostname: "github.com", forge: "github" })]: done("signed-in"),
      [checkKey(acme)]: done("signed-out"),
      [checkKey(corp)]: { type: "failed", message: "the server did not answer yet" },
    })

    expect(lines.map((line) => line.status)).toEqual(["signed-in", "checking", "signed-out", "failed"])
    expect(lines[3]?.message).toBe("the server did not answer yet")
    expect(lines[2]?.message).toBeUndefined()
  })

  test("a host whose forge changed is asked about again", () => {
    const asked = { [checkKey(acme)]: done("signed-in") }

    expect(forgeLines([{ ...acme, forge: "github" }], asked).at(-1)?.status).toBe("checking")
  })
})

describe("forgetHost", () => {
  test("drops the answers about a host, whatever its forge was, and keeps the others", () => {
    const checks = { [checkKey(acme)]: done("signed-in"), [checkKey({ ...acme, forge: "github" })]: done("missing"), [checkKey(corp)]: done("signed-out") }

    expect(Object.keys(forgetHost(checks, "git.acme.dev"))).toEqual([checkKey(corp)])
    expect(Object.keys(forgetHost(checks, "GIT.CORP.EXAMPLE:8443"))).toEqual([checkKey(acme), checkKey({ ...acme, forge: "github" })])
  })
})

describe("loginCommand", () => {
  test("names the tool of the forge and the host", () => {
    expect(loginCommand("gitlab", "git.acme.dev")).toBe("glab auth login --hostname git.acme.dev")
    expect(loginCommand("github", "ghe.example.com")).toBe("gh auth login --hostname ghe.example.com")
    expect(loginCommand("gitlab", "git.corp.example:8443")).toBe("GITLAB_HOST=git.corp.example:8443 glab auth login")
  })

  test("has no command for a GitHub host with a port", () => {
    expect(loginCommand("github", "ghe.example.com:8443")).toBeUndefined()
  })

  test("never puts a name the server would refuse into a command", () => {
    expect(loginCommand("gitlab", "x; rm -rf ~")).toBeUndefined()
    expect(loginCommand("gitlab", "$(id)")).toBeUndefined()
    expect(loginCommand("github", "")).toBeUndefined()
  })
})

describe("installHelp", () => {
  test("is Homebrew for the forge's own tool, and the page of the other ways", () => {
    expect(installHelp("gitlab").command).toBe("brew install glab")
    expect(installHelp("github").command).toBe("brew install gh")
    expect(installHelp("gitlab").page).toStartWith("https://")
  })
})

describe("hintOf", () => {
  const line = (status: Parameters<typeof statusTone>[0], forge: "github" | "gitlab" = "gitlab") => ({ hostname: "git.acme.dev", forge, builtin: false, status })

  test("signed out: the command that signs in", () => {
    expect(hintOf(line("signed-out"))).toEqual({ type: "login", tool: "glab", command: "glab auth login --hostname git.acme.dev" })
  })

  test("tool missing: how to install it", () => {
    expect(hintOf(line("missing", "github"))).toMatchObject({ type: "install", tool: "gh", command: "brew install gh" })
  })

  test("a failed check says why; a host that is fine or still being checked has no hint", () => {
    expect(hintOf({ ...line("failed"), message: "boom" })).toEqual({ type: "failed", message: "boom" })
    expect(hintOf(line("signed-in"))).toBeUndefined()
    expect(hintOf(line("checking"))).toBeUndefined()
  })
})

describe("portRefused", () => {
  test("refuses a port on a forge that cannot take one, and only there", () => {
    expect(portRefused("ghe.example.com:8443", "github")).toBe(true)
    expect(portRefused("ghe.example.com", "github")).toBe(false)
    expect(portRefused("git.corp.example:8443", "gitlab")).toBe(false)
  })

  test("the built-in hosts are the registry's public ones", () => {
    expect(BUILTIN_HOSTS).toEqual([{ hostname: "github.com", forge: "github" }, { hostname: "gitlab.com", forge: "gitlab" }])
  })
})

describe("hostReady and statusTone", () => {
  test("a blank host is not sent", () => {
    expect(hostReady("")).toBe(false)
    expect(hostReady("   ")).toBe(false)
    expect(hostReady(" git.acme.dev ")).toBe(true)
  })

  test("only a signed-in host is green; a failed check is red", () => {
    expect(statusTone("signed-in")).toBe("ok")
    expect(statusTone("signed-out")).toBe("warn")
    expect(statusTone("missing")).toBe("warn")
    expect(statusTone("failed")).toBe("danger")
    expect(statusTone("checking")).toBe("muted")
  })
})

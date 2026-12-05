import { describe, expect, test } from "bun:test"
import { mkdtempSync, mkdirSync, realpathSync, symlinkSync, writeFileSync, readFileSync, statSync, existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { buildProfile, quote } from "../src/profile.js"
import { canonical } from "../src/paths.js"
import { install, shellQuote } from "../src/wrapper.js"
import { defaults, load, merge, resolve, strictest, configFile } from "../src/config.js"

const scratch = () => realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-sandbox-unit-")))

describe("buildProfile", () => {
  const base = { writable: ["/work/proj", "/tmp"], denyRead: ["/home/u/.ssh"], denyWrite: ["/work/proj/.opencode"], network: true }

  test("denies writes by default and allows only the listed directories", () => {
    const text = buildProfile(base)
    const lines = text.split("\n")
    expect(lines).toContain("(allow default)")
    expect(lines).toContain("(deny file-write*)")
    expect(text).toContain(`(subpath "/work/proj")`)
    expect(text).toContain(`(literal "/dev/null")`)
  })

  test("rule order is allow-writes, deny-writes, then deny-reads (last match wins in SBPL)", () => {
    const lines = buildProfile(base).split("\n")
    const index = (needle: string) => lines.findIndex((line) => line.includes(needle))
    expect(index(`(allow file-write* (subpath "/work/proj")`)).toBeLessThan(index(`(deny file-write* (subpath "/work/proj/.opencode")`))
    expect(index(`(deny file-write* (subpath`)).toBeGreaterThan(index("(deny file-write*)"))
  })

  test("denies reads of each listed path", () => {
    const dir = scratch()
    expect(buildProfile({ ...base, denyRead: [path.join(dir, ".ssh"), path.join(dir, ".aws")] })).toContain(
      `(deny file-read* (subpath ${JSON.stringify(path.join(dir, ".ssh"))}))\n(deny file-read* (subpath ${JSON.stringify(path.join(dir, ".aws"))}))`,
    )
  })

  test("network is allowed by default and denied on request", () => {
    expect(buildProfile(base)).not.toContain("network")
    expect(buildProfile({ ...base, network: false })).toContain("(deny network*)")
  })

  test("denies the keychain Mach service unless allowed", () => {
    expect(buildProfile(base)).toContain(`(global-name "com.apple.SecurityServer")`)
    expect(buildProfile({ ...base, allowKeychain: true })).not.toContain("com.apple.SecurityServer")
  })

  test("blocks connecting to the listed unix sockets", () => {
    const text = buildProfile({ ...base, denySockets: ["/var/run/docker.sock"] })
    expect(text).toContain(`(deny network-outbound (remote unix-socket (subpath "/var/run/docker.sock")))`)
  })

  test("quotes paths so a hostile name cannot inject rules", () => {
    const evil = `/tmp/x") (allow file-write* (subpath "/`
    const text = buildProfile({ ...base, writable: [evil] })
    expect(quote(evil)).toBe(`"/tmp/x\\") (allow file-write* (subpath \\"/"`)
    expect(text).not.toContain(`(subpath "/tmp/x") (allow`)
  })

  test("rejects control characters in paths", () => {
    expect(() => quote("/tmp/a\nb")).toThrow()
  })

  test("resolves symlinks so the profile matches real paths", () => {
    const dir = scratch()
    mkdirSync(path.join(dir, "real"))
    symlinkSync(path.join(dir, "real"), path.join(dir, "link"))
    expect(canonical(path.join(dir, "link", "not-yet-created"))).toBe(path.join(dir, "real", "not-yet-created"))
    expect(buildProfile({ ...base, writable: [path.join(dir, "link")] })).toContain(`(subpath ${JSON.stringify(path.join(dir, "real"))})`)
  })

  test("deduplicates paths", () => {
    const text = buildProfile({ ...base, writable: ["/tmp", "/tmp", "/private/tmp"] })
    expect(text.match(/\(subpath "\/private\/tmp"\)/g)?.length).toBe(1)
  })
})

describe("install", () => {
  test("writes a read-only wrapper named like the real shell, content-addressed", () => {
    const home = scratch()
    const profile = buildProfile({ writable: ["/x"], denyRead: [], denyWrite: [], network: true })
    const one = install(home, profile, "/bin/zsh")
    const two = install(home, profile, "/bin/zsh")
    expect(one).toEqual(two)
    expect(path.basename(one.shell)).toBe("zsh")
    expect(readFileSync(one.shell, "utf8")).toBe(
      `#!/bin/sh\nexec /usr/bin/sandbox-exec -f '${one.profile}' '/bin/zsh' "$@"\n`,
    )
    expect(statSync(one.shell).mode & 0o777).toBe(0o555)
    expect(statSync(one.profile).mode & 0o777).toBe(0o444)
    expect(readFileSync(one.profile, "utf8")).toBe(profile)
  })

  test("a different profile or shell gets a different wrapper", () => {
    const home = scratch()
    const a = install(home, buildProfile({ writable: ["/a"], denyRead: [], denyWrite: [], network: true }), "/bin/zsh")
    const b = install(home, buildProfile({ writable: ["/b"], denyRead: [], denyWrite: [], network: true }), "/bin/zsh")
    const c = install(home, buildProfile({ writable: ["/a"], denyRead: [], denyWrite: [], network: true }), "/bin/bash")
    expect(new Set([a.shell, b.shell, c.shell]).size).toBe(3)
    expect(existsSync(a.profile)).toBe(true)
  })

  test("shellQuote survives single quotes", () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`)
  })
})

describe("config", () => {
  test("defaults", () => {
    const config = defaults()
    expect(config.mode).toBe("ask")
    expect(config.network).toBe(true)
    expect(config.caches).toEqual(expect.arrayContaining(["~/.bun", "~/go", "~/.gradle", "~/.pub-cache", "~/Library/Developer/Xcode/DerivedData"]))
    expect(config.denyRead).toEqual(expect.arrayContaining(["~/.ssh", "~/.aws", "~/.config/kitten/token", "~/.config/opencode/secrets", "~/Library/Keychains"]))
  })

  test("an invalid mode falls back to on, never off", () => {
    expect(merge({ mode: "yolo" }).mode).toBe("on")
    expect(merge({ agents: { x: { mode: "nope" } } }).agents.x.mode).toBe("on")
  })

  test("user denyRead extends the defaults instead of replacing them", () => {
    const config = merge({ denyRead: ["~/secret"] })
    expect(config.denyRead).toContain("~/.ssh")
    expect(config.denyRead).toContain("~/secret")
  })

  test("ignores malformed fields", () => {
    const config = merge({ network: "yes", caches: [1], classifier: { prodHosts: "x", timeoutMs: -1, model: "nomodel" } })
    expect(config.network).toBe(true)
    expect(config.caches).toEqual(defaults().caches)
    expect(config.classifier).toEqual(defaults().classifier)
  })

  test("per-agent overrides fall back to the top level", () => {
    const config = merge({ mode: "ask", network: true, agents: { implementer: { mode: "on", network: false, writable: ["~/x"] } } })
    expect(resolve(config, "implementer", "/home/u")).toMatchObject({ mode: "on", network: false })
    expect(resolve(config, "implementer", "/home/u").writable).toContain("/home/u/x")
    expect(resolve(config, "build", "/home/u")).toMatchObject({ mode: "ask", network: true })
    expect(resolve(config, undefined, "/home/u").mode).toBe("ask")
  })

  test("strictest merges conservatively", () => {
    const loose = resolve(merge({ mode: "off" }), undefined, "/h")
    const tight = resolve(merge({ mode: "on", network: false }), undefined, "/h")
    const both = strictest([loose, tight])
    expect(both.mode).toBe("on")
    expect(both.network).toBe(false)
  })

  test("load reads $MOLLY_HOME/sandbox/config.json and fails closed when it is corrupt", () => {
    const home = scratch()
    const env = { MOLLY_HOME: path.join(home, ".molly") }
    expect(load(env, home).mode).toBe("ask")
    mkdirSync(path.dirname(configFile(env, home)), { recursive: true })
    writeFileSync(configFile(env, home), JSON.stringify({ mode: "off" }))
    expect(load(env, home).mode).toBe("off")
    writeFileSync(configFile(env, home), "{ not json")
    expect(load(env, home).mode).toBe("on")
  })

  test("MOLLY_HOME defaults to ~/.molly", () => {
    expect(configFile({}, "/home/u")).toBe("/home/u/.molly/sandbox/config.json")
  })
})

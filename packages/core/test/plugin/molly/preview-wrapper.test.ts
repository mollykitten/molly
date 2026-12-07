import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, realpathSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { MollyPreviewPlugin } from "@opencode/core/plugin/molly/preview"
import { MollyHome } from "@opencode/core/plugin/molly/home"
import { mollyHome, wrapperBin } from "@molly/plugin-sandbox/paths"
import { install } from "@molly/plugin-sandbox/wrapper"

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-preview-wrapper-")))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

/**
 * The preview plugin recognises the sandbox's wrapper by its folder; the engine writes the wrapper with `install(data, ...)`
 * where `data = mollyHome(env, home)`. These tests tie the two: one rule, spelled out.
 */
describe("the sandbox wrapper, as the preview plugin recognises it", () => {
  const env = { MOLLY_HOME: path.join(tmp, "data") }
  const home = path.join(tmp, "home")

  test("what the engine installs is what the plugin accepts", () => {
    const wrapper = install(mollyHome(env, home), "(version 1)", "/bin/zsh")
    expect(wrapper.shell.startsWith(wrapperBin(mollyHome(env, home)) + path.sep)).toBe(true)
    expect(MollyPreviewPlugin.isWrapper(wrapper.shell, env, home)).toBe(true)
  })

  test("a shell outside that folder is not a wrapper: the real shell, a lookalike folder, a path that climbs out", () => {
    const data = mollyHome(env, home)
    expect(MollyPreviewPlugin.isWrapper("/bin/zsh", env, home)).toBe(false)
    expect(MollyPreviewPlugin.isWrapper(path.join(data, "sandbox", "bin-x", "zsh"), env, home)).toBe(false)
    expect(MollyPreviewPlugin.isWrapper(path.join(data, "sandbox", "bin"), env, home)).toBe(false)
    expect(MollyPreviewPlugin.isWrapper(path.join(data, "other", "bin", "x", "zsh"), env, home)).toBe(false)
    // A wrapper of another data folder is not this one's.
    const elsewhere = install(mollyHome({ MOLLY_HOME: path.join(tmp, "other") }, home), "(version 1)", "/bin/zsh")
    expect(MollyPreviewPlugin.isWrapper(elsewhere.shell, env, home)).toBe(false)
  })

  test("the data folder follows MOLLY_HOME the same way for the plugin and the rest of Molly", () => {
    for (const value of [undefined, path.join(tmp, "x"), "  ~/.molly-x  ", `${tmp}/a/../b`]) {
      const e = { MOLLY_HOME: value }
      expect(MollyHome.dir(e)).toBe(mollyHome(e, os.homedir()))
    }
    const wrapper = install(mollyHome(env, home), "(version 2)", "/bin/zsh")
    expect(wrapper.shell).toBe(path.join(wrapperBin(MollyHome.dir(env)), path.basename(path.dirname(wrapper.shell)), "zsh"))
  })
})

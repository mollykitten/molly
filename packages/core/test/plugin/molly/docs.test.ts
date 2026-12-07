import { describe, expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { Agent } from "@opencode/core/agent"
import { Plugin } from "@opencode/core/plugin"
import { AgentPlugin } from "@opencode/core/plugin/agent"
import { PluginHost } from "@opencode/core/plugin/host"
import { MollyDocsPlugin } from "@opencode/core/plugin/molly/docs"
import { MollyDocsIndex } from "@opencode/core/plugin/molly/docs-index"
import { bundled, sourceRoot } from "@opencode/core/plugin/molly/docs-bundle"
import { SkillPlugin } from "@opencode/core/plugin/skill"
import { Skill } from "@opencode/core/skill"
import { Tool } from "@opencode/core/tool"
import TeamPlugin from "@molly/plugin-team"
import { TeamRoles } from "@molly/plugin-team/roles"
import { Effect } from "effect"
import { mollyDocsModule } from "../../../script/molly-docs"
import { testEffect } from "../../lib/effect"
import { toolDefinitions } from "../../lib/tool"
import { PluginTestLayer } from "../fixture"

const root = fileURLToPath(new URL("../../fixtures/molly-docs/", import.meta.url))
const docs = MollyDocsIndex.collect(root)!
const ask = (input: MollyDocsPlugin.Input) => MollyDocsPlugin.answer(docs, input)

describe("Molly Docs index", () => {
  test("collects the Markdown pages of both languages and nothing else", () => {
    expect(docs.pages.map((page) => `${page.language}/${page.path}`)).toEqual([
      "en/concepts/permission-modes",
      "en/guides/rewind",
      "en/index",
      "en/settings",
      "ru/guides/rewind",
      "ru/index",
      "ru/settings",
    ])
  })

  test("cleans Zensical markup: images, attribute lists, front matter and key names", () => {
    const settings = docs.pages.find((page) => page.language === "en" && page.path === "settings")!
    expect(settings.title).toBe("Settings")
    expect(settings.text).toContain("Open it with Cmd+, or the command **Open settings**")
    expect(settings.text).toContain("close it with Escape")
    expect(settings.text).not.toContain("![")
    expect(settings.text).not.toContain(".shot")
    expect(settings.text).toContain("| Theme |")
    const modes = docs.pages.find((page) => page.path === "concepts/permission-modes")!
    expect(modes.title).toBe("Permission modes")
    expect(modes.text).not.toContain("title: Permission modes")
    expect(modes.text).toContain("Shift+Tab")
  })

  test("a folder without pages is no docs at all", () => {
    expect(MollyDocsIndex.collect(fileURLToPath(new URL("../../fixtures/no-such-docs/", import.meta.url)))).toBeUndefined()
  })

  test("the language is the one asked for, else Russian for Cyrillic, else English", () => {
    expect(MollyDocsIndex.pick("ru", "settings")).toBe("ru")
    expect(MollyDocsIndex.pick(undefined, "как открыть настройки")).toBe("ru")
    expect(MollyDocsIndex.pick(undefined, "how do I open settings")).toBe("en")
    expect(MollyDocsIndex.pick("de", "settings")).toBe("en")
    expect(MollyDocsIndex.pick(undefined, undefined)).toBe("en")
  })
})

describe("molly_docs search", () => {
  test("finds the page for a question", () => {
    const text = ask({ action: "search", query: "how do I change the language" })
    expect(text.split("\n")[0]).toContain("Settings")
    expect(text).toContain("path: settings (en)")
    expect(text).toContain("Appearance")
  })

  test("finds a keyboard shortcut", () => {
    const text = ask({ action: "search", query: "shortcut to open settings cmd" })
    expect(text).toContain("path: settings")
    expect(text).toContain("Cmd+,")
  })

  test("Russian inflection: «настроек» finds «Настройки»", () => {
    const text = ask({ action: "search", query: "где окно настроек" })
    expect(text.split("\n")[0]).toContain("Настройки")
    expect(text).toContain("path: settings (ru)")
  })

  test("a Russian question with no Russian page falls back to the English docs", () => {
    const text = ask({ action: "search", query: "permission modes", language: "ru" })
    expect(text).toContain("these are English pages")
    expect(text).toContain("path: concepts/permission-modes (en)")
  })

  test("no match says so instead of inventing a page", () => {
    const text = ask({ action: "search", query: "quantum teleportation" })
    expect(text).toContain("No page of Molly Docs matches")
  })
})

describe("molly_docs read", () => {
  test("returns the page text", () => {
    const text = ask({ action: "read", path: "guides/rewind" })
    expect(text).toStartWith("Molly Docs › guides/rewind (en)")
    expect(text).toContain("Rewind takes a session back to an earlier message")
    expect(text).toContain("Escape+Escape")
  })

  test("accepts the path forms a model is likely to send", () => {
    for (const path of ["/en/guides/rewind.md", "guides/rewind/", "rewind", "GUIDES/REWIND"])
      expect(ask({ action: "read", path })).toStartWith("Molly Docs › guides/rewind (en)")
  })

  test("reads one section", () => {
    const text = ask({ action: "read", path: "concepts/permission-modes", section: "auto" })
    expect(text).toContain("Molly runs safe steps on her own")
    expect(text).not.toContain("Every edit and command stops")
  })

  test("picks the Russian page for Russian, and English where there is no Russian one", () => {
    expect(ask({ action: "read", path: "settings", language: "ru" })).toContain("Все настройки собраны в одном окне")
    const fallback = ask({ action: "read", path: "concepts/permission-modes", language: "ru" })
    expect(fallback).toContain("English shown")
    expect(fallback).toContain("A permission mode decides")
  })

  test("without a path, lists the pages", () => {
    const text = ask({ action: "read" })
    expect(text).toContain("table of contents")
    expect(text).toContain("- guides/rewind: Rewind")
  })

  test("an unknown page lists the real ones", () => {
    expect(ask({ action: "read", path: "nope" })).toContain('No page "nope" in Molly Docs')
  })
})

describe("molly_docs without docs", () => {
  test("search and read both say the docs are not installed", () => {
    expect(MollyDocsPlugin.answer(undefined, { action: "search", query: "settings" })).toBe(MollyDocsPlugin.NOT_INSTALLED)
    expect(MollyDocsPlugin.answer(undefined, { action: "read", path: "settings" })).toBe(MollyDocsPlugin.NOT_INSTALLED)
  })

  test("the build module inlines the pages, or nothing when there are none", async () => {
    const withDocs = mollyDocsModule(docs)
    expect(withDocs).toContain('"path":"guides/rewind"')
    const empty = mollyDocsModule(undefined)
    expect(empty).toContain("const bundle = null")
    // The generated module evaluates to the same answers.
    const load = async (source: string) =>
      (await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`)) as {
        bundled: () => MollyDocsIndex.Bundle | undefined
      }
    expect((await load(withDocs)).bundled()?.pages.length).toBe(docs.pages.length)
    expect((await load(empty)).bundled()).toBeUndefined()
  })

  test("running from source, the loader reads the repository's docs/site", () => {
    expect(sourceRoot()).toEndWith("/docs/site/")
    // Present once the user docs are merged; until then the build honestly has none.
    const pages = bundled()
    if (pages) expect(pages.pages.every((page) => page.language === "en" || page.language === "ru")).toBe(true)
  })
})

const it = testEffect(PluginTestLayer)

describe("molly.docs plugin", () => {
  it.effect("registers molly_docs, molly-guide, and gives upstream's skills a Molly face", () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const pluginHost = yield* PluginHost.make(plugins, "test")
      const start = (plugin: unknown) =>
        (plugin as { effect: (ctx: typeof pluginHost) => Effect.Effect<unknown, never, never> }).effect(pluginHost)
      yield* start(AgentPlugin.Plugin)
      yield* start(SkillPlugin.Plugin)
      yield* start(MollyDocsPlugin.makePlugin(() => docs))
      yield* start(TeamPlugin)

      const skills = yield* Skill.Service
      const listed = yield* skills.list()
      const guide = listed.find((skill) => skill.id === "molly-guide")
      expect(guide?.description).toContain("molly_docs")
      expect(String(listed.find((skill) => skill.id === "opencode")?.name)).toBe("OpenCode engine")
      const report = listed.find((skill) => skill.id === "report")
      expect(report?.description).toContain("mollykitten/molly")
      expect(report?.content).toContain("gh issue create --repo mollykitten/molly")
      expect(report?.content).not.toContain("anomalyco")

      // Every conversational agent and every team role, read-only ones included, sees the tool.
      const registry = yield* Tool.Service
      const agents = yield* Agent.Service
      for (const id of ["molly", "build", "plan", "general", ...TeamRoles.team]) {
        const info = yield* agents.get(Agent.ID.make(id))
        if (!info) continue
        const names = (yield* toolDefinitions(registry, info.permissions)).map((tool) => tool.name)
        expect(names, id).toContain("molly_docs")
      }
    }),
  )
})

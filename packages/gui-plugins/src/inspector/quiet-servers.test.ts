import { describe, expect, test } from "bun:test"
import { MollyPreview } from "@opencode/schema/molly-preview"
import en from "./i18n/en"
import ru from "./i18n/ru"
import { quietServersSection } from "./quiet/servers"
import { quietInspectorModel } from "./quiet/map"
import type { Translate } from "./view"

const t: Translate = (key, params) =>
  en[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""))

const config: MollyPreview.Config = {
  name: "web",
  command: "'python3' '-m' 'http.server' '5199'",
  port: 5199,
  source: "molly",
}

const running: MollyPreview.Running = {
  id: "sh_1",
  name: "web",
  port: 5199,
  url: "http://localhost:5199",
  state: "ready",
  startedAt: 1,
}

const state = (patch: Partial<MollyPreview.State>): MollyPreview.State => ({
  files: [],
  configs: [],
  problems: [],
  gate: "none",
  running: [],
  ...patch,
})

describe("quietServersSection", () => {
  test("a project with no launch file and nothing running has no section", () => {
    expect(quietServersSection({ t, state: state({}) })).toBeUndefined()
    expect(quietServersSection({ t, state: undefined })).toBeUndefined()
  })

  test("files nobody approved show the exact commands, and the button sends the hash the page showed", () => {
    const sent: string[] = []

    const section = quietServersSection({
      t,
      state: state({ gate: "unapproved", configs: [config], hash: "abc" }),
      onApprove: (hash) => sent.push(hash),
    })

    expect(section?.approval?.ask).toBe(en["servers.approval.new"])
    expect(section?.approval?.commands).toEqual([
      {
        name: "web",
        command: "'python3' '-m' 'http.server' '5199'",
        port: "port 5199",
        file: ".molly/launch.json",
        problem: undefined,
      },
    ])
    section?.approval?.approve.onSelect?.()
    expect(sent).toEqual(["abc"])
  })

  test("files edited after the approval say so, and name the file a command came from", () => {
    const section = quietServersSection({
      t,
      state: state({ gate: "changed", configs: [{ ...config, source: "claude" }], hash: "def" }),
      onApprove: () => {},
    })

    expect(section?.approval?.ask).toBe(en["servers.approval.changed"])
    expect(section?.approval?.commands[0]?.file).toBe(".claude/launch.json")
  })

  test("approved files list what runs, with Open and Stop for a live server and neither for an ended one", () => {
    const opened: string[] = []
    const stopped: string[] = []

    const section = quietServersSection({
      t,
      state: state({
        gate: "trusted",
        configs: [config],
        hash: "abc",
        running: [running, { ...running, id: "sh_2", name: "docs", port: 5201, state: "failed", exitCode: 2 }],
      }),
      onOpen: (url) => opened.push(url),
      onStop: (id) => stopped.push(id),
    })

    expect(section?.approval).toBeUndefined()
    expect(section?.items.map((item) => [item.name, item.label, item.meta])).toEqual([
      ["web", "Running", "port 5199"],
      ["docs", "Failed", "port 5201 · exit code 2"],
    ])
    section?.items[0]?.onOpen?.()
    section?.items[0]?.onStop?.()
    expect(opened).toEqual(["http://localhost:5199"])
    expect(stopped).toEqual(["sh_1"])
    expect(section?.items[1]?.onStop).toBeUndefined()
    expect(section?.empty).toBeUndefined()
  })

  test("approved files with nothing running say so, and a file with problems and no commands still shows them", () => {
    expect(quietServersSection({ t, state: state({ gate: "trusted", configs: [config], hash: "abc" }) })?.empty).toBe(
      en["servers.empty"],
    )

    const broken = quietServersSection({
      t,
      state: state({ problems: [{ code: "not-json", file: ".molly/launch.json" }] }),
    })

    expect(broken?.problems).toEqual([".molly/launch.json is not valid JSON."])
    expect(broken?.approval).toBeUndefined()
  })

  test("problems arrive as codes and are worded by the window: every code has an English and a Russian sentence", () => {
    for (const code of MollyPreview.ProblemCode.literals) {
      const key = `servers.problem.${code}`

      expect(key in en).toBe(true)
      expect(key in ru).toBe(true)
    }

    const section = quietServersSection({
      t,
      state: state({
        gate: "unapproved",
        configs: [{ ...config, problem: { code: "server-port" } }],
        hash: "abc",
        problems: [{ code: "twice", file: ".molly/launch.json", name: "web" }],
      }),
    })

    expect(section?.approval?.commands[0]?.problem).toBe("That port belongs to the Molly server.")
    expect(section?.problems).toEqual([`.molly/launch.json: "web" appears twice. Molly keeps the first.`])
  })

  test("a server the person stopped reads as stopped, with no exit code; a crash keeps its code", () => {
    const section = quietServersSection({
      t,
      state: state({
        gate: "trusted",
        configs: [config],
        hash: "abc",
        running: [
          { ...running, id: "sh_3", state: "exited" },
          { ...running, id: "sh_4", name: "docs", state: "failed", exitCode: 1 },
        ],
      }),
    })

    expect(section?.items.map((item) => [item.label, item.meta])).toEqual([
      ["Stopped", "port 5199"],
      ["Failed", "port 5199 · exit code 1"],
    ])
  })

  test("with no way to reach the server's localhost there is no Open button", () => {
    const section = quietServersSection({
      t,
      state: state({ gate: "trusted", configs: [config], hash: "abc", running: [running] }),
      onStop: () => {},
    })

    expect(section?.items[0]?.onOpen).toBeUndefined()
    expect(section?.items[0]?.onStop).toBeDefined()
  })

  test("the inspector model carries the section through", () => {
    const servers = quietServersSection({
      t,
      state: state({ gate: "trusted", configs: [config], hash: "abc", running: [running] }),
    })

    expect(quietInspectorModel({ t, chrome: {}, changes: [], servers }).servers).toBe(servers)
    expect(quietInspectorModel({ t, chrome: {}, changes: [] }).servers).toBeUndefined()
  })
})

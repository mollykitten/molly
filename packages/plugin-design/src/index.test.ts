import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { Tool } from "@opencode/schema/tool"
import { Effect } from "effect"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import plugin from "./index.js"

/** What the plugin registered and asked of the host, through a stub of the plugin context. */
function host(directory: string, input: { readonly deny?: (action: string) => boolean } = {}) {
  const tools = new Map<string, { execute: (input: unknown, context: unknown) => Effect.Effect<{ content?: unknown }, Tool.Error> }>()
  const options = new Map<string, unknown>()
  const hooks = new Map<string, (event: any) => Effect.Effect<void>>()
  const skills: any[] = []
  const asserts: { action: string; resources: readonly string[] }[] = []
  const events: { name: string; data: unknown }[] = []
  const handlers: { state?: (input: object) => Effect.Effect<any> } = {}
  const registration = { dispose: Effect.void }
  const ctx: any = {
    location: { directory, project: { directory } },
    rpc: {
      register: (_definition: unknown, given: typeof handlers) =>
        Effect.sync(() => {
          Object.assign(handlers, given)
          return { ...registration, events: { emit: (name: string, data: unknown) => Effect.sync(() => void events.push({ name, data })) } }
        }),
    },
    tool: {
      transform: (callback: (editor: any) => void) =>
        Effect.sync(() => {
          callback({
            add: (tool: any) => {
              tools.set(tool.name, tool)
              options.set(tool.name, tool.options)
            },
          })
          return registration
        }),
      hook: (name: string, callback: (event: any) => Effect.Effect<void>) => Effect.sync(() => void hooks.set(name, callback)).pipe(Effect.as(registration)),
    },
    skill: {
      transform: (callback: (editor: any) => void) =>
        Effect.sync(() => {
          callback({ add: (skill: any) => void skills.push(skill) })
          return registration
        }),
    },
    permission: {
      assert: (request: { action: string; resources: readonly string[] }) =>
        input.deny?.(request.action)
          ? Effect.fail(new Tool.Error({ message: `denied ${request.action}` }))
          : Effect.sync(() => void asserts.push({ action: request.action, resources: request.resources })),
    },
  }
  const call = (name: string, args: unknown) =>
    tools.get(name)!.execute(args, { sessionID: "ses_1", agent: "build", messageID: "msg_1", id: "call_1" })
  const run = <A>(body: (self: { call: typeof call }) => Effect.Effect<A, Tool.Error | unknown>) =>
    Effect.runPromise(Effect.scoped(Effect.gen(function* () { yield* plugin.effect(ctx); return yield* body({ call }) }) as Effect.Effect<A, never, never>))
  return { run, tools, options, hooks, skills, asserts, events, handlers }
}

const keep: Record<string, string | undefined> = {}
let home: string
let directory: string

beforeEach(() => {
  for (const name of ["MOLLY_HOME", "MOLLY_DESIGN_STATE_DIR"]) keep[name] = process.env[name]
  home = realpathSync(mkdtempSync(join(tmpdir(), "molly-design-home-")))
  directory = realpathSync(mkdtempSync(join(tmpdir(), "molly-design-project-")))
  process.env.MOLLY_HOME = home
  delete process.env.MOLLY_DESIGN_STATE_DIR
})

afterEach(() => {
  for (const [name, value] of Object.entries(keep)) value === undefined ? delete process.env[name] : (process.env[name] = value)
})

describe("molly.design plugin", () => {
  test("registers the design tools, with permissions that match what they touch, and the skill", async () => {
    const h = host(directory)
    await h.run(() => Effect.void)
    expect([...h.tools.keys()].sort()).toEqual(["design_check", "design_comments", "design_init", "design_reference", "design_resolve", "design_view"])
    expect(h.options.get("design_init")).toEqual({ codemode: false, permission: "edit" })
    expect(h.options.get("design_resolve")).toEqual({ codemode: false, permission: "edit" })
    expect(h.options.get("design_check")).toEqual({ codemode: false, permission: "read" })
    expect(h.skills.map((skill) => String(skill.id))).toEqual(["molly-design"])
    expect(h.skills[0].content.startsWith("# Molly Design")).toBe(true)
    expect(h.hooks.has("execute.after")).toBe(true)
  })

  test("design_init asks to edit the canvas file, creates the canvas and tells the panel", async () => {
    const h = host(directory)
    const result = await h.run(({ call }) => call("design_init", {}))
    expect(String(result.content)).toStartWith("Canvas ready.")
    expect(h.asserts).toEqual([{ action: "edit", resources: [".molly/design/canvas.json"] }])
    expect(existsSync(join(directory, ".molly", "design", "canvas.json"))).toBe(true)
    expect(h.events).toEqual([{ name: "opened", data: { directory, sessionID: "ses_1" } }])
    const state = await h.run(() => Effect.suspend(() => h.handlers.state!({})))
    expect(state).toMatchObject({ demo: false, root: join(directory, ".molly", "design") })
    expect(state.viewerUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/c\/[\w-]+\/\?t=/)
  })

  test("before any canvas the panel's state is the demo board, kept under MOLLY_HOME", async () => {
    const h = host(directory)
    const state = await h.run(() => Effect.suspend(() => h.handlers.state!({})))
    expect(state).toMatchObject({ demo: true, root: null })
    expect(existsSync(join(home, "design", "demo", "spring-menu", "canvas.json"))).toBe(true)
  })

  test("a folder outside the project needs external_directory first; a denied edit stops the tool before anything is written", async () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "molly-design-outside-")))
    const asking = host(directory)
    await asking.run(({ call }) => call("design_init", { root: join(outside, "canvas") }))
    expect(asking.asserts.map((a) => a.action)).toEqual(["external_directory", "edit"])
    expect(asking.asserts[0]!.resources[0]).toBe(join(outside, "canvas", "*"))

    const target = realpathSync(mkdtempSync(join(tmpdir(), "molly-design-denied-")))
    const denying = host(directory, { deny: (action) => action === "edit" })
    await expect(denying.run(({ call }) => call("design_init", { root: join(target, "canvas") }))).rejects.toThrow()
    expect(existsSync(join(target, "canvas"))).toBe(false)
  })

  test("a write that touches an artboard gets the check appended; other tools and files are left alone", async () => {
    const h = host(directory)
    const hooked = await h.run(({ call }) =>
      Effect.gen(function* () {
        yield* call("design_init", {})
        const root = join(directory, ".molly", "design")
        mkdirSync(root, { recursive: true })
        writeFileSync(join(root, "Main.dc.html"), readFileSync(new URL("../canvas/fixtures/spring-menu/Main.dc.html", import.meta.url), "utf8"))
        const touched = { tool: "write", input: { path: ".molly/design/Main.dc.html" }, status: "completed", result: { output: "Created file" } }
        yield* h.hooks.get("execute.after")!(touched)
        const other = { tool: "write", input: { path: "README.md" }, status: "completed", result: { output: "ok" } }
        yield* h.hooks.get("execute.after")!(other)
        const failed = { tool: "write", input: { path: ".molly/design/Main.dc.html" }, status: "error", error: new Tool.Error({ message: "x" }) }
        yield* h.hooks.get("execute.after")!(failed)
        return { touched, other, failed }
      }),
    )
    const text = (hooked.touched.result as any).content.map((part: { text: string }) => part.text).join("\n")
    expect(text).toContain("Created file")
    expect(text).toContain("[design_check Main.dc.html]")
    expect(hooked.other.result).toEqual({ output: "ok" })
    expect((hooked.failed as any).result).toBeUndefined()
  })

  test("design_reference serves a page and refuses an unknown name in a sentence", async () => {
    const h = host(directory)
    const page = await h.run(({ call }) => call("design_reference", { name: "taste" }))
    expect(String(page.content).length).toBeGreaterThan(500)
    const missing = await h.run(({ call }) => call("design_reference", { name: "format" }))
    expect(String(missing.content)).toStartWith("ERROR unknown reference")
  })

  test("a refused root is answered by the tool, not a crash", async () => {
    const h = host(directory)
    const answer = await h.run(({ call }) => call("design_init", { root: 5 }))
    expect(String(answer.content)).toContain('"root" must be a folder path')
    expect(h.asserts).toEqual([])
  })
})

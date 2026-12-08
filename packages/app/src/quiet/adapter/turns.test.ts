import { describe, expect, test } from "bun:test"
import type { JsonValue, SessionMessageInfo } from "@opencode/client/promise"
import type { QuietBlock } from "../session/model"
import {
  buildQuietTurns,
  buildTurnPhase,
  COUNTED_KEYS,
  permissionNote,
  runningProgress,
  sessionNote,
  userText,
  type QuietTurnKey,
  type QuietTurnsInput,
} from "./turns"

const strings: Record<QuietTurnKey, string> = {
  "quiet.live.verb.read": "Reading",
  "quiet.live.verb.find": "Searching",
  "quiet.live.verb.edit": "Editing",
  "quiet.live.verb.run": "Running",
  "quiet.live.verb.web": "Looking up",
  "quiet.live.verb.agent": "Delegating",
  "quiet.live.verb.tool": "Calling",
  "quiet.live.summary.read": "read {{count}} files",
  "quiet.live.summary.find": "{{count}} searches",
  "quiet.live.summary.edit": "{{count}} edits",
  "quiet.live.summary.run": "{{count}} commands",
  "quiet.live.summary.web": "{{count}} web lookups",
  "quiet.live.summary.agent": "{{count}} agents",
  "quiet.live.summary.tool": "{{count}} tool calls",
  "quiet.live.files": "{{count}} files",
  "quiet.live.findIn": "“{{pattern}}” in {{path}}",
  "quiet.live.thinking": "Thinking",
  "quiet.live.done": "Done in {{seconds}} s",
  "quiet.live.stopped": "Stopped after {{seconds}} s",
  "quiet.live.failed": "Failed after {{seconds}} s",
  "quiet.status.working": "Working",
  "quiet.status.writing": "Writing the reply",
  "quiet.status.done": "Done",
  "quiet.status.stopped": "Stopped",
  "quiet.status.failed": "Failed",
  "quiet.reply.waiting": "Waiting for your reply",
  "quiet.turnError.provider": "The provider refused the request",
  "quiet.turnError.limit": "The provider's limit is reached",
  "quiet.turnError.auth": "The provider did not accept the sign-in",
  "quiet.turnError.unreachable": "The provider did not answer",
  "quiet.turnError.model": "The model is not available",
  "quiet.turnError.spend": "The spending cap is reached",
  "quiet.turnError.turn": "The turn stopped on an error",
}

const t: QuietTurnsInput["t"] = (key, params) =>
  strings[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""))

type Part = { [key: string]: JsonValue }

const text = (value: string) => ({ type: "text", text: value }) satisfies Part

const reasoning = (value: string) => ({ type: "reasoning", text: value }) satisfies Part

const tool = (id: string, name: string, input: Part, extra: Part = {}, ms = 1000) =>
  ({
    type: "tool",
    id,
    name,
    time: { created: 1000, completed: 1000 + ms },
    state: { status: "completed", input, content: [{ type: "text", text: "ok" }], ...extra },
  }) satisfies Part

const running = (id: string, name: string, input: Part, metadata: Part = {}) =>
  ({ type: "tool", id, name, time: { created: 1000, ran: 2000 }, state: { status: "running", input, metadata } }) satisfies Part

const assistant = (id: string, content: Part[], time: Part = { created: 1000 }) =>
  ({ id, type: "assistant", content, time }) satisfies Part

const user = (id: string, value: string) => ({ id, type: "user", text: value, time: { created: 1000 } }) satisfies Part

const md = (id: string, value: string, streaming = false) =>
  ({ type: "markdown", id, text: value, streaming }) satisfies QuietBlock

function build(messages: Part[], rest: Partial<QuietTurnsInput> = {}) {
  return buildQuietTurns({
    // SAFETY: the fixtures carry exactly the fields the mapper reads from each message.
    messages: messages as SessionMessageInfo[],
    expanded: new Set(),
    onToggle: () => {},
    working: false,
    t,
    ...rest,
  })
}

function blocksOf(turns: ReturnType<typeof build>, index = 0) {
  const turn = turns[index]

  if (turn?.type !== "assistant") throw new Error("not an assistant turn")

  return turn.blocks
}

function actionsOf(blocks: readonly QuietBlock[]) {
  const block = blocks.find((item) => item.type === "actions")

  if (block?.type !== "actions") throw new Error("no actions block")

  return block
}

describe("buildQuietTurns", () => {
  test("empty input", () => {
    expect(build([])).toEqual([])
  })

  test("user text and assistant text with inline code", () => {
    const turns = build([
      user("u1", "fix it"),
      user("u2", "   "),
      assistant("a1", [text("Wait for `onClosed` first, then ``start``.")]),
    ])

    expect(turns).toEqual([
      { type: "user", id: "u1", text: "fix it" },
      {
        type: "assistant",
        id: "a1",
        blocks: [md("a1:0", "Wait for `onClosed` first, then ``start``.")],
        stats: { outcome: "done", startedAt: 1000, endedAt: 1000, tokens: 11 },
      },
    ])
  })

  test("a message's attached images go into its bubble, and an image alone still makes one", () => {
    const png = { data: "iVBORw0KGgo=", mime: "image/png", source: { type: "inline" as const }, name: "screen.png" } satisfies Part
    const stored = { uri: "media:abc", mime: "image/jpeg", source: { type: "inline" as const } } satisfies Part
    const path = { data: "", mime: "text/plain", source: { type: "uri", uri: "file:///repo/notes.txt" }, name: "notes.txt" } satisfies Part
    const text = { data: "aGk=", mime: "text/plain", source: { type: "inline" }, name: "log.txt" } satisfies Part
    const mention = { ...png, mention: { start: 0, end: 4 } } satisfies Part

    const turns = build([
      { ...user("u1", "what is this?"), files: [png, path, text, mention] },
      { ...user("u2", ""), files: [stored] },
      { ...user("u3", "   "), files: [path] },
    ])

    expect(turns).toEqual([
      { type: "user", id: "u1", text: "what is this?", images: [png] },
      { type: "user", id: "u2", text: "", images: [stored] },
    ])
  })

  test("settled reasoning is not drawn, and so are empty turns and non-conversation messages", () => {
    const turns = build([
      { id: "s1", type: "synthetic", text: "x", time: { created: 1 } },
      { id: "i1", type: "idle", outcome: "succeeded", time: { created: 1 } },
      assistant("a0", [reasoning("hmm")]),
      assistant("a1", [reasoning("hmm"), text("Done.")]),
    ])

    expect(turns).toEqual([
      { type: "assistant", id: "a0", blocks: [md("a1:1", "Done.")], stats: { outcome: "done", startedAt: 1000, endedAt: 1000, tokens: 4 } },
    ])
  })

  const three = assistant("a1", [
    text("Found the cause. Reading the code next."),
    tool("t1", "read", { path: "/repo/lib/vpn/tunnel_controller.dart" }, {}, 3000),
    reasoning("thinking"),
    tool("t2", "grep", { pattern: "onConnectivityChanged", path: "/repo/lib" }, { metadata: { matches: 3 } }, 2000),
    tool("t3", "glob", { pattern: "**/*.dart" }, { metadata: { count: 12 } }, 4000),
  ], { created: 1000, completed: 10_000 })

  test("tool calls in a row are one group of steps, folded into a summary by kind", () => {
    const blocks = blocksOf(build([three], { directory: "/repo" }))
    expect(blocks).toHaveLength(2)
    const group = actionsOf(blocks)
    expect(group.open).toBe(false)
    expect(group.id).toBe("t1")
    expect(group.live).toBeUndefined()
    expect(group.steps.map(({ kind, verb, target, status }) => ({ kind, verb, target, status }))).toEqual([
      { kind: "read", verb: "Reading", target: "lib/vpn/tunnel_controller.dart", status: "done" },
      { kind: "find", verb: "Searching", target: "“onConnectivityChanged” in lib", status: "done" },
      { kind: "find", verb: "Searching", target: "**/*.dart", status: "done" },
    ])
    // The turn is over: its last group says how long it took.
    expect(group.summary).toBe("Done in 9 s · read 1 files · 2 searches")
  })

  test("a group opens by its first tool id", () => {
    const toggled: string[] = []
    const group = actionsOf(blocksOf(build([three], { expanded: new Set(["t1"]), onToggle: (id) => toggled.push(id) })))

    expect(group.open).toBe(true)
    group.onToggle?.()
    expect(toggled).toEqual(["t1"])
  })

  test("the tool calls of the model's steps fold into one group across messages, until it writes text", () => {
    const turns = build([
      user("u1", "fix it"),
      assistant("a1", [tool("t1", "read", { path: "a" })]),
      assistant("a2", [tool("t2", "read", { path: "b" })]),
      assistant("a3", [text("Now the fix."), tool("t3", "edit", { path: "a", oldString: "x", newString: "y" })]),
      assistant("a4", [text("Fixed.")], { created: 1000, completed: 5000 }),
    ])

    expect(turns.map((turn) => turn.type)).toEqual(["user", "assistant"])
    const blocks = blocksOf(turns, 1)
    expect(blocks.map((block) => block.type)).toEqual(["actions", "markdown", "actions", "markdown"])
    expect(blocks.map((block) => (block.type === "actions" ? block.steps.length : 0))).toEqual([2, 0, 1, 0])
    // Only the turn's last group carries its time.
    expect(blocks.flatMap((block) => (block.type === "actions" ? [block.summary] : []))).toEqual([
      "Read 2 files",
      "Done in 4 s · 1 edits",
    ])
  })

  test("an edit notes its counts and keeps its diff as the result its row opens", () => {
    const edit = tool("t1", "edit", {
      path: "lib/vpn/tunnel_controller.dart",
      oldString: "a\nb\nc\nd\nold1\nold2\ne\nf\ng",
      newString: "a\nb\nc\nd\nnew1\nnew2\nnew3\ne\nf\ng",
    })

    const opened: string[] = []
    const blocks = blocksOf(build([assistant("a1", [edit])], { onToggle: (key) => opened.push(key) }))
    expect(blocks).toHaveLength(1)
    const [step] = actionsOf(blocks).steps
    expect(step.note).toEqual({ text: "+3 −2" })
    expect(step.open).toBe(false)
    step.onToggle?.()
    expect(opened).toEqual(["step:t1"])
    expect(step.result).toEqual([
      {
        type: "diff",
        file: "lib/vpn/tunnel_controller.dart",
        lines: [
          { kind: "ctx", text: "d" },
          { kind: "del", text: "old1" },
          { kind: "del", text: "old2" },
          { kind: "add", text: "new1" },
          { kind: "add", text: "new2" },
          { kind: "add", text: "new3" },
          { kind: "ctx", text: "e" },
        ],
      },
    ])
  })

  test("a patch tool with unified diffs in its metadata gives one diff per file", () => {
    const patch = [
      "--- a/x.ts",
      "+++ b/x.ts",
      "@@ -1,5 +1,5 @@",
      " one",
      " two",
      "-three",
      "+THREE",
      " four",
      " five",
      "\\ No newline at end of file",
    ].join("\n")

    const edit = tool(
      "t1",
      "patch",
      {},
      {
        metadata: {
          files: [
            { file: "x.ts", patch, additions: 1, deletions: 1, status: "modified" },
            { file: "y.ts", patch, additions: 1, deletions: 1, status: "modified" },
          ],
        },
      },
    )

    const [step] = actionsOf(blocksOf(build([assistant("a1", [edit])]))).steps
    expect(step.target).toBe("2 files")
    expect(step.note).toEqual({ text: "+2 −2" })
    expect(step.result?.[0]).toEqual({
      type: "diff",
      file: "x.ts",
      lines: [
        { kind: "ctx", text: "two" },
        { kind: "del", text: "three" },
        { kind: "add", text: "THREE" },
        { kind: "ctx", text: "four" },
      ],
    })
  })

  test("a diff is cut to 40 lines, and a write is all additions", () => {
    const content = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n")
    const [step] = actionsOf(blocksOf(build([assistant("a1", [tool("t1", "write", { path: "new.txt", content })])]))).steps
    expect(step.note).toEqual({ text: "+100" })
    const diff = step.result?.[0]

    if (diff?.type !== "diff") throw new Error("no diff")
    expect(diff.lines).toHaveLength(40)
    expect(diff.lines.every((line) => line.kind === "add")).toBe(true)
  })

  test("a running edit is a running step with nothing to open", () => {
    const blocks = blocksOf(build([assistant("a1", [running("t1", "edit", { path: "a/b.ts", oldString: "x", newString: "y" })])], { working: true }))
    const [step] = actionsOf(blocks).steps
    expect(step.status).toBe("running")
    expect(step.result).toBeUndefined()
  })

  test("a streaming tool shows its step from the partial input", () => {
    const streaming = {
      type: "tool",
      id: "t1",
      name: "bash",
      time: { created: 1 },
      state: { status: "streaming", input: '{"command":"ls -la"}' },
    }

    expect(actionsOf(blocksOf(build([assistant("a1", [streaming])], { working: true }))).steps[0]).toMatchObject({ target: "ls -la", status: "running" })
    const partial = { ...streaming, state: { status: "streaming", input: '{"comm' } }
    expect(actionsOf(blocksOf(build([assistant("a1", [partial])]))).steps[0].target).toBe("")
  })

  test("a command keeps its output, the last 40 lines, as the result its row opens", () => {
    const output = Array.from({ length: 60 }, (_, i) => `out ${i}`).join("\n")

    const run = tool(
      "t1",
      "shell",
      { command: "flutter test test/vpn/\nsecond line" },
      { content: [{ type: "text", text: output }], metadata: { exit: 0 } },
    )

    const [step] = actionsOf(blocksOf(build([assistant("a1", [run])]))).steps
    expect(step).toMatchObject({ kind: "run", target: "flutter test test/vpn/", status: "done" })
    const shell = step.result?.[0]

    if (shell?.type !== "shell") throw new Error("no shell block")
    expect(shell.command).toBe("flutter test test/vpn/\nsecond line")
    expect(shell.status).toBe("exit 0")
    const lines = shell.output?.split("\n") ?? []
    expect(lines).toHaveLength(40)
    expect(lines[0]).toBe("out 20")
    expect(lines[39]).toBe("out 59")
  })

  test("a command that exits with an error is a failed step, and empty output leaves nothing to open", () => {
    const run = tool("t1", "bash", { command: "x".repeat(200) }, { content: [{ type: "text", text: "  \n" }], metadata: { exit: 2 } })
    const [step] = actionsOf(blocksOf(build([assistant("a1", [run])]))).steps
    expect(step.status).toBe("failed")
    expect(step.target).toHaveLength(80)
    expect(step.result).toBeUndefined()
  })

  test("a finished test run notes what passed", () => {
    const ok = tool("t1", "bash", { command: "bun test" }, { content: [{ type: "text", text: " 214 pass\n 0 fail\nRan 214 tests across 30 files." }], metadata: { exit: 0 } })
    const bad = tool("t2", "bash", { command: "bun test" }, { content: [{ type: "text", text: " 212 pass\n 2 fail\nRan 214 tests across 30 files." }], metadata: { exit: 1 } })
    const steps = actionsOf(blocksOf(build([assistant("a1", [ok, bad])]))).steps
    expect(steps.map((step) => step.note)).toEqual([{ text: "214/214 ✓" }, { text: "212/214 ✗", tone: "del" }])
  })

  test("a test command whose output the reader does not know has no note", () => {
    const run = tool("t1", "bash", { command: "bun test" }, { content: [{ type: "text", text: "ok" }], metadata: { exit: 0 } })
    expect(actionsOf(blocksOf(build([assistant("a1", [run])]))).steps[0].note).toBeUndefined()
  })

  test("a Code Mode script is the steps of the calls it made, read like the same tools called directly", () => {
    const script = running(
      "t1",
      "execute",
      { code: "await tools.read({ path })" },
      {
        toolCalls: [
          { tool: "read", status: "completed", input: { path: "/repo/src/tunnel.ts" } },
          { tool: "grep", status: "completed", input: { pattern: "onClosed", path: "/repo/src" } },
          { tool: "edit", status: "error", input: { path: "/repo/src/tunnel.ts", oldString: "a", newString: "b" } },
          { tool: "shell", status: "running", input: { command: "bun test" } },
        ],
      },
    )

    const group = actionsOf(blocksOf(build([assistant("a1", [script])], { working: true, directory: "/repo" })))
    expect(group.steps.map(({ id, kind, target, status }) => ({ id, kind, target, status }))).toEqual([
      { id: "t1:0", kind: "read", target: "src/tunnel.ts", status: "done" },
      { id: "t1:1", kind: "find", target: "“onClosed” in src", status: "done" },
      { id: "t1:2", kind: "edit", target: "src/tunnel.ts", status: "failed" },
      { id: "t1:3", kind: "run", target: "bun test", status: "running" },
    ])
    expect(group.summary).toBe("Read 1 files · 1 searches · 1 edits")
    expect(group.live).toMatchObject({ type: "step", step: { id: "t1:3", verb: "Running" } })
  })

  test("a script that has called nothing yet is one step, and one that ended leaves no call running", () => {
    const quiet = running("t1", "execute", { code: "const x = 1" })
    expect(actionsOf(blocksOf(build([assistant("a1", [quiet])], { working: true }))).steps).toHaveLength(1)

    const ended = tool("t1", "execute", { code: "x" }, { metadata: { toolCalls: [{ tool: "shell", status: "running", input: { command: "sleep 9" } }] } })
    expect(actionsOf(blocksOf(build([assistant("a1", [ended])]))).steps[0].status).toBe("failed")
  })

  test("a script that threw fails on its last step, or on its own when it called nothing", () => {
    const calls: Part[] = [
      { tool: "read", status: "completed", input: { path: "a.ts" } },
      { tool: "grep", status: "completed", input: { pattern: "x", path: "src" } },
    ]

    const threw = tool("t1", "execute", { code: "x" }, { metadata: { error: true, toolCalls: calls } })
    expect(actionsOf(blocksOf(build([assistant("a1", [threw])]))).steps.map((step) => step.status)).toEqual(["done", "failed"])

    const syntax = tool("t2", "execute", { code: "(" }, { metadata: { error: true } })
    expect(actionsOf(blocksOf(build([assistant("a1", [syntax])]))).steps.map((step) => step.status)).toEqual(["failed"])
  })

  test("web, agent and other tools", () => {
    const steps = actionsOf(
      blocksOf(
        build([
          assistant("a1", [
            tool("t1", "webfetch", { url: "https://example.com" }),
            tool("t2", "websearch", { query: "bun test" }),
            tool("t3", "task", { description: "Find the race", agent: "scout" }),
            tool("t4", "skill", { name: "release" }),
            tool("t5", "mystery", {}),
          ]),
        ]),
      ),
    ).steps

    expect(steps.map(({ kind, target }) => ({ kind, target }))).toEqual([
      { kind: "web", target: "https://example.com" },
      { kind: "web", target: "bun test" },
      { kind: "agent", target: "Find the race" },
      { kind: "tool", target: "skill release" },
      { kind: "tool", target: "mystery" },
    ])
  })

  test("a shell message becomes an assistant turn with a shell block", () => {
    const turns = build([
      {
        id: "sh1",
        type: "shell",
        shellID: "x",
        command: "git status",
        status: "exited",
        exit: 1,
        output: { output: "fatal\n", cursor: 0, size: 6, truncated: false },
        time: { created: 1 },
      },
    ])

    expect(turns).toEqual([
      {
        type: "assistant",
        id: "sh1",
        blocks: [{ type: "shell", command: "git status", status: "exit 1", output: "fatal" }],
      },
    ])
  })

  test("the tail is appended to the last assistant turn, or becomes a new turn", () => {
    const approval: QuietBlock = {
      type: "approval",
      model: { title: "Run a command", primary: { label: "Allow once" } },
    }

    const appended = build([user("u1", "hi"), assistant("a1", [text("Sure.")])], { tail: [approval] })
    expect(appended).toHaveLength(2)
    expect(blocksOf(appended, 1).map((block) => block.type)).toEqual(["markdown", "approval"])

    const created = build([user("u1", "hi")], { tail: [approval] })
    expect(created.map((turn) => turn.type)).toEqual(["user", "assistant"])
    expect(blocksOf(created, 1)).toEqual([approval])

    expect(build([], { tail: [approval] })).toHaveLength(1)
  })

  test("nothing is added at the end of a turn that ends with text", () => {
    const turns = build([assistant("a1", [text("Done.")])], { working: false })
    expect(blocksOf(turns).map((block) => block.type)).toEqual(["markdown"])
    // While the text grows it is what shows the turn is alive: no thinking line under it.
    expect(blocksOf(build([assistant("a1", [text("Done.")])], { working: true, tail: [] }))).toEqual([md("a1:0", "Done.", true)])
  })
})

describe("the live turn", () => {
  test("a message the person just sent is answered by thinking", () => {
    const turns = build([user("u1", "fix it")], { working: true })
    expect(turns.map((turn) => turn.type)).toEqual(["user", "assistant"])
    expect(blocksOf(turns, 1)).toMatchObject([{ type: "thinking", thinking: { label: "Thinking", open: false } }])
  })

  test("reasoning that streams is the text under thinking, and it opens by the turn's key", () => {
    const opened: string[] = []
    const [block] = blocksOf(build([assistant("a1", [reasoning("Looking at the fixture")])], { working: true, onToggle: (key) => opened.push(key) }))

    if (block?.type !== "thinking") throw new Error("no thinking block")
    expect(block.thinking.reasoning).toBe("Looking at the fixture")
    block.thinking.onToggle()
    expect(opened).toEqual(["think:a1"])
  })

  test("the step in progress is the group's live line, and the steps done fold into the summary without the time", () => {
    const group = actionsOf(
      blocksOf(
        build(
          [
            assistant("a1", [tool("t1", "read", { path: "a" }), tool("t2", "grep", { pattern: "x" })]),
            assistant("a2", [running("t3", "bash", { command: "bun test auth" })]),
          ],
          { working: true },
        ),
      ),
    )

    expect(group.summary).toBe("Read 1 files · 1 searches")
    expect(group.live).toMatchObject({ type: "step", step: { id: "t3", verb: "Running", target: "bun test auth", status: "running" } })
  })

  test("nothing done yet: no summary, only the live line", () => {
    const group = actionsOf(blocksOf(build([assistant("a1", [running("t1", "read", { path: "a" })])], { working: true })))
    expect(group.summary).toBeUndefined()
    expect(group.live?.type).toBe("step")
  })

  test("between steps the group thinks, with the reasoning that follows its last step", () => {
    const group = actionsOf(
      blocksOf(build([assistant("a1", [tool("t1", "read", { path: "a" }), reasoning("Now the test")])], { working: true })),
    )

    expect(group.live).toMatchObject({ type: "thinking", thinking: { label: "Thinking", reasoning: "Now the test" } })
  })

  test("a running command shows its last lines and a test run's progress", () => {
    const output = "bun test v1.4.4\n(pass) refresh\n(pass) expiry\n(fail) oauth"

    const group = actionsOf(
      blocksOf(
        build([assistant("a1", [running("t1", "bash", { command: "bun test" }, { shellID: "sh_1" })])], {
          working: true,
          outputs: new Map([["t1", output]]),
        }),
      ),
    )

    const step = group.live?.type === "step" ? group.live.step : undefined
    expect(step?.note).toEqual({ text: "2" })
    expect(step?.tail).toEqual({
      lines: [
        { text: "expiry", mark: "pass" },
        { text: "oauth", mark: "fail" },
      ],
      meter: { fraction: undefined, label: "2" },
      startedAt: 2000,
    })
  })

  test("bun test into a pipe shows its seconds until a test fails, then how many failed", () => {
    const live = (output: string) => {
      const group = actionsOf(
        blocksOf(
          build([assistant("a1", [running("t1", "bash", { command: "bun test" }, { shellID: "sh_1" })])], {
            working: true,
            outputs: new Map([["t1", output]]),
          }),
        ),
      )

      return group.live?.type === "step" ? group.live.step : undefined
    }

    const quiet = live("bun test v1.4.4\n\ntunnel.test.ts:\n")
    expect(quiet?.note).toBeUndefined()
    expect(quiet?.startedAt).toBe(2000)
    expect(quiet?.tail?.meter).toBeUndefined()

    expect(live("bun test v1.4.4\n\ntunnel.test.ts:\n(fail) tunnel > keeps the route\n")?.note).toEqual({ text: "1 ✗", tone: "del" })
  })

  test("any other command shows its lines and counts its seconds", () => {
    const group = actionsOf(
      blocksOf(
        build([assistant("a1", [running("t1", "bash", { command: "make build" })])], {
          working: true,
          outputs: new Map([["t1", "one\ntwo\nthree\n"]]),
        }),
      ),
    )

    const step = group.live?.type === "step" ? group.live.step : undefined
    expect(step?.startedAt).toBe(2000)
    expect(step?.tail).toEqual({ lines: [{ text: "two" }, { text: "three" }], startedAt: 2000 })
  })

  test("a command with no output yet has no tail", () => {
    const group = actionsOf(blocksOf(build([assistant("a1", [running("t1", "bash", { command: "sleep 5" })])], { working: true })))
    expect(group.live?.type === "step" ? group.live.step.tail : "none").toBeUndefined()
  })
})

describe("the numbers of a finished turn", () => {
  const tokens = { input: 10, output: 900, reasoning: 100, cache: { read: 0, write: 0 } }

  test("once the turn is over its last reply carries how long it took and its tokens, and the line over the composer is not shown", () => {
    const messages = [user("u1", "fix it"), { ...assistant("a1", [text("Fixed.")], { created: 2000, completed: 9000 }), tokens }]
    const turns = build(messages)

    expect(turns.at(-1)).toMatchObject({ type: "assistant", stats: { outcome: "done", startedAt: 1000, endedAt: 9000, tokens: 1000 } })
    // A turn that is done names no outcome: the numbers are enough.
    expect(turns.at(-1)).not.toHaveProperty("stats.label")
  })

  test("a turn still running counts under the reply being written: from the person's message, no end yet, its tokens so far", () => {
    const turns = build([user("u1", "fix it"), assistant("a1", [text("x".repeat(400))], { created: 2000 })], { working: true })

    expect(turns.at(-1)).toMatchObject({ stats: { outcome: "running", startedAt: 1000, tokens: 100 } })
    expect(turns.at(-1)).not.toHaveProperty("stats.endedAt")
    expect(turns.at(-1)).not.toHaveProperty("stats.label")
  })

  test("a message with no answer yet counts too, under the turn that thinks about it", () => {
    expect(build([user("u1", "fix it")], { working: true }).at(-1)).toMatchObject({
      id: "live:u1",
      stats: { outcome: "running", startedAt: 1000, tokens: 0 },
    })
  })

  test("the numbers count every message of the turn, across a note that splits it, and sit on its last reply", () => {
    const note = { id: "n1", type: "synthetic", text: "x", description: "Auto allowed `ls`", metadata: { source: "molly.permission", decision: "allow" }, time: { created: 3000 } }

    const turns = build([
      user("u1", "fix it"),
      { ...assistant("a1", [text("First.")], { created: 2000, completed: 2500 }), tokens },
      note,
      { ...assistant("a2", [text("Second.")], { created: 4000, completed: 6000 }), tokens },
    ])

    const replies = turns.filter((turn) => turn.type === "assistant")

    expect(replies.map((turn) => turn.type === "assistant" && !!turn.stats)).toEqual([false, false, true])
    expect(replies.at(-1)).toMatchObject({ stats: { startedAt: 1000, endedAt: 6000, tokens: 2000 } })
  })

  test("a turn that failed before it wrote anything still has a reply, which says it failed and why", () => {
    const failed = { ...assistant("a1", [], { created: 2000, completed: 6000 }), error: { type: "provider.rate-limit", message: "Rate limited" } }
    const turns = build([user("u1", "fix it"), failed])

    expect(turns).toMatchObject([
      { type: "user", id: "u1", text: "fix it" },
      {
        type: "assistant",
        id: "a1",
        blocks: [{ type: "error", title: "The provider's limit is reached", text: "Rate limited" }],
        stats: { outcome: "failed", label: "Failed", startedAt: 1000, endedAt: 6000, tokens: 0 },
      },
    ])
  })

  test("a turn the person stopped says so with its text; an empty turn that is done is not drawn", () => {
    const stopped = { ...assistant("a1", [text("Half")], { created: 2000, completed: 3000 }), error: { type: "aborted", message: "Aborted" } }

    expect(build([user("u1", "fix it"), stopped]).at(-1)).toMatchObject({ stats: { outcome: "stopped", label: "Stopped" } })
    expect(build([user("u1", "fix it"), assistant("a1", [], { created: 2000, completed: 3000 })])).toEqual([
      { type: "user", id: "u1", text: "fix it" },
    ])
  })
})

describe("the card of a failed turn", () => {
  // What the server stored when a provider refused a turn before any step: only the idle marker carries the error.
  const refused = "API Error: 400 Third-party apps now draw from your extra usage, not your plan limits. Add more at claude.ai/settings/usage and keep going."

  const idle = (id: string, outcome: string, error?: Part, created = 6000): Part =>
    error ? { id, type: "idle", outcome, error, time: { created } } : { id, type: "idle", outcome, time: { created } }

  const errorOf = (turns: ReturnType<typeof build>) => blocksOf(turns, turns.length - 1).find((block) => block.type === "error")

  test("a turn the provider refused before any step gets a card with the server's text as it came, and its seconds", () => {
    const turns = build([user("u1", "fix it"), idle("i1", "failed", { type: "provider.invalid-request", message: refused })])

    expect(turns).toMatchObject([
      { type: "user", id: "u1" },
      {
        type: "assistant",
        id: "i1",
        blocks: [{ type: "error", id: "i1", title: "The provider refused the request", text: refused, open: false }],
        stats: { outcome: "failed", label: "Failed", startedAt: 1000, endedAt: 6000, tokens: 0 },
      },
    ])
    expect(errorOf(turns)).not.toHaveProperty("detail")
  })

  test("a turn that wrote and then failed keeps its text, the card after it, and counts as failed", () => {
    const turns = build([
      user("u1", "fix it"),
      assistant("a1", [text("Looking.")], { created: 2000, completed: 3000 }),
      idle("i1", "failed", { type: "provider.transport", message: "socket hang up" }),
    ])

    expect(blocksOf(turns, 1).map((block) => block.type)).toEqual(["markdown", "error"])
    expect(turns.at(-1)).toMatchObject({ stats: { outcome: "failed", label: "Failed" } })
    expect(errorOf(turns)).toMatchObject({ title: "The provider did not answer", text: "socket hang up" })
  })

  test("a step's own error and the idle marker after it make one card, not two", () => {
    const error = { type: "provider.auth", message: "Invalid API key" }

    const turns = build([
      user("u1", "fix it"),
      { ...assistant("a1", [], { created: 2000, completed: 3000 }), error },
      idle("i1", "failed", error),
    ])

    expect(blocksOf(turns, 1).filter((block) => block.type === "error")).toHaveLength(1)
    expect(errorOf(turns)).toMatchObject({ title: "The provider did not accept the sign-in" })
  })

  test("a stop is not an error: no card, the reply says Stopped", () => {
    const turns = build([
      user("u1", "fix it"),
      { ...assistant("a1", [text("Half")], { created: 2000, completed: 3000 }), error: { type: "aborted", message: "Aborted" } },
      idle("i1", "interrupted"),
    ])

    expect(errorOf(turns)).toBeUndefined()
    expect(turns.at(-1)).toMatchObject({ stats: { outcome: "stopped", label: "Stopped" } })
  })

  test("a JSON answer reads as its message; the whole answer is folded under the card and opens by its key", () => {
    const toggled: string[] = []
    const body = '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'
    const error = { type: "provider.internal", message: `Error: ${body}`, response: { body } }

    const closed = errorOf(build([user("u1", "go"), idle("i1", "failed", error)], { onToggle: (key) => toggled.push(key) }))

    expect(closed).toMatchObject({ text: "overloaded_error: Overloaded", detail: body, open: false })

    if (closed?.type === "error") closed.onToggle()
    expect(toggled).toEqual(["error:i1"])

    expect(errorOf(build([user("u1", "go"), idle("i1", "failed", error)], { expanded: new Set(["error:i1"]) }))).toMatchObject({ open: true })
  })

  test("a failure that is not the provider's has the plain title, and the card opens links the way the screen says", () => {
    const open = () => {}

    const card = errorOf(build([user("u1", "go"), idle("i1", "failed", { type: "tool.execution", message: "boom" })], { openLink: open }))

    expect(card).toMatchObject({ title: "The turn stopped on an error", text: "boom" })
    expect(card?.type === "error" && card.onOpen).toBe(open)
  })

  test("a session that went idle without a failure adds nothing", () => {
    expect(build([user("u1", "fix it"), assistant("a1", [text("Done.")], { created: 2000, completed: 3000 }), idle("i1", "succeeded")])).toMatchObject([
      { type: "user" },
      { type: "assistant", id: "a1", stats: { outcome: "done" } },
    ])
  })
})

describe("buildTurnPhase", () => {
  const phase = (messages: Part[], working: boolean) =>
    buildTurnPhase({
      // SAFETY: the fixtures carry exactly the fields the mapper reads from each message.
      messages: messages as SessionMessageInfo[],
      expanded: new Set(),
      onToggle: () => {},
      working,
      t,
    })

  test("nothing before the first turn", () => {
    expect(phase([], false)).toBeUndefined()
    expect(phase([user("u1", "hi")], false)).toBeUndefined()
  })

  test("working while it thinks or runs steps, then writing the reply: the count of a step does not change it", () => {
    expect(phase([user("u1", "hi")], true)).toBe("Working")
    expect(phase([user("u1", "hi"), assistant("a1", [running("t9", "bash", { command: "bun test" })])], true)).toBe("Working")
    expect(phase([user("u1", "hi"), assistant("a1", [text("The fix")])], true)).toBe("Writing the reply")
  })

  test("once over, how it ended: done, stopped by the person, failed by the provider or before any step", () => {
    const done = assistant("a1", [text("Fixed.")], { created: 2000, completed: 9000 })

    expect(phase([user("u1", "hi"), done], false)).toBe("Done")
    expect(phase([user("u1", "hi"), { ...done, error: { type: "aborted", message: "Aborted" } }], false)).toBe("Stopped")
    expect(phase([user("u1", "hi"), { ...done, error: { type: "provider.rate-limit", message: "Rate limited" } }], false)).toBe("Failed")
    expect(
      phase([user("u1", "hi"), { id: "i1", type: "idle", outcome: "failed", error: { type: "provider.invalid-request", message: "400" }, time: { created: 3000 } }], false),
    ).toBe("Failed")
  })

  test("every counted key is a summary or the files count", () => {
    expect([...COUNTED_KEYS].every((key) => key.startsWith("quiet.live.summary.") || key === "quiet.live.files")).toBe(true)
  })
})

describe("replies that use markdown", () => {
  const reply = "## Done\n\nSee [the notes](https://example.com/notes).\n\n```ts\nconst a = 1\n```\n\n- one\n- two"

  test("a text part is one block holding the markdown the model wrote, for the view to render", () => {
    const turns = build([assistant("a1", [text("Updated the label to **Running checks**.\n\n- 1 test passed\n- 0 tests failed")])])

    expect(blocksOf(turns)).toEqual([
      md("a1:0", "Updated the label to **Running checks**.\n\n- 1 test passed\n- 0 tests failed"),
    ])
  })

  test("links, headings, fences and lists reach the view untouched", () => {
    const [block] = blocksOf(build([assistant("a1", [text(reply)])]))

    expect(block).toEqual(md("a1:0", reply))
  })

  test("each text part has its own id, from its message and its place in it, so the view can keep its renderer", () => {
    const parts = [text("Before."), tool("t1", "read", { path: "a" }), text("After.")]
    const first = blocksOf(build([assistant("a1", parts)])).filter((block) => block.type === "markdown")
    const again = blocksOf(build([assistant("a1", [...parts, text("More.")])])).filter((block) => block.type === "markdown")

    expect(first.map((block) => (block.type === "markdown" ? block.id : ""))).toEqual(["a1:0", "a1:2"])
    expect(again.slice(0, 2).map((block) => (block.type === "markdown" ? block.id : ""))).toEqual(["a1:0", "a1:2"])
  })

  test("only the last part of the message being written streams", () => {
    const streaming = (messages: Part[], working: boolean) =>
      build(messages, { working })
        .flatMap((turn) => (turn.type === "assistant" ? turn.blocks : []))
        .flatMap((block) => (block.type === "markdown" ? [block.streaming] : []))

    const open = assistant("a1", [text("First."), tool("t1", "read", { path: "a" }), text("Second, cut off in a [lin")])

    expect(streaming([open], true)).toEqual([false, true])
    expect(streaming([open], false)).toEqual([false, false])
    // An earlier message is settled even while a later one streams.
    expect(streaming([open, user("u2", "go on"), assistant("a2", [text("Next")])], true)).toEqual([false, false, true])
  })

  test("a text part that reasoning or a tool call follows is complete, so it does not stream", () => {
    const streaming = (messages: Part[]) =>
      blocksOf(build(messages, { working: true })).flatMap((block) => (block.type === "markdown" ? [block.streaming] : []))

    expect(streaming([assistant("a1", [text("Thinking it over."), reasoning("hmm")])])).toEqual([false])
    expect(streaming([assistant("a1", [text("First."), reasoning("hmm"), text("Then, cut off")])])).toEqual([false, true])
  })

  test("an assistant message with a user or shell message after it is done, even while the session works", () => {
    const streaming = (messages: Part[]) =>
      build(messages, { working: true })
        .flatMap((turn) => (turn.type === "assistant" ? turn.blocks : []))
        .flatMap((block) => (block.type === "markdown" ? [block.streaming] : []))

    expect(streaming([assistant("a1", [text("Done.")]), user("u2", "and now?")])).toEqual([false])
    expect(streaming([assistant("a1", [text("Done.")]), { id: "s1", type: "shell", command: "ls", time: { created: 2 } }])).toEqual([false])
  })

  test("a text part that is only blank adds no block", () => {
    expect(blocksOf(build([assistant("a1", [text("  \n"), tool("t1", "read", { path: "a" })])])).map((b) => b.type)).toEqual(["actions"])
  })
})

describe("userText", () => {
  const note = {
    type: "note",
    origin: "molly.design",
    label: "Main · h1",
    icon: "design",
    subject: "an element of a Molly Design canvas, given as data in <canvas-comment>[]</canvas-comment>",
    comment: "Make it smaller",
  }

  test("a message that carried notes shows the user's text and each note as label and comment", () => {
    const text = `my draft\nThe user made the following comment regarding ${note.subject}: ${note.comment}`

    expect(userText({ text, metadata: { displayText: "my draft", comments: [note], attachments: [] } })).toBe(
      "my draft\nMain · h1: Make it smaller",
    )
  })

  test("a message without notes, or without presentation metadata, shows its own text", () => {
    expect(userText({ text: "hello" })).toBe("hello")
    expect(userText({ text: "hello", metadata: { displayText: "hello", comments: [], attachments: [] } })).toBe("hello")
    expect(userText({ text: "hello", metadata: { unrelated: true } })).toBe("hello")
  })
})

describe("notes from other sessions", () => {
  const id = "ses_abcdefghijklmnopqrstuvwxyz"

  const note = (extra: Part = {}) => ({
    id: "n1",
    type: "synthetic",
    text: `<session-report name="worker" sessionID="${id}" outcome="succeeded">done</session-report>`,
    description: "worker: finished a turn",
    metadata: { source: "molly.session", kind: "report" },
    time: { created: 1 },
    ...extra,
  })

  const opened: string[] = []

  const sessions: QuietTurnsInput["sessions"] = {
    label: "From another session",
    openLabel: "Open",
    open: (sessionID) => (sessionID === id ? () => void opened.push(sessionID) : undefined),
  }

  test("a report is a quiet line with the description and an Open that opens the session it names", () => {
    const [block] = blocksOf(build([note()], { sessions }))

    expect(block).toMatchObject({ type: "note", label: "From another session", text: "worker: finished a turn" })

    if (block?.type !== "note") throw new Error("not a note")
    block.open?.onSelect?.()
    expect(block.open?.label).toBe("Open")
    expect(opened).toEqual([id])
  })

  test("a session this window cannot open has the line and no button", () => {
    const [block] = blocksOf(build([note({ text: 'sessionID="ses_zzzzzzzzzzzzzzzzzzzzzzzzzz"' })], { sessions }))

    expect(block).toMatchObject({ type: "note", open: undefined })
  })

  test("another synthetic message, one with no description, and a window with no sessions stay out of the conversation", () => {
    expect(build([note({ metadata: { source: "other" } })], { sessions })).toEqual([])
    expect(build([note({ description: "  " })], { sessions })).toEqual([])
    expect(build([note()])).toEqual([])
  })

  test("only a complete session id is read from the text", () => {
    expect(sessionNote({ text: `sessionID="${id}"`, description: "x", metadata: { source: "molly.session" } })?.sessionID).toBe(id)
    expect(sessionNote({ text: 'sessionID="ses_short"', description: "x", metadata: { source: "molly.session" } })?.sessionID).toBeUndefined()
  })
})

describe("permission answers of the Auto mode", () => {
  const line = (decision: string, description: string, extra: Part = {}) => ({
    id: "p1",
    type: "synthetic",
    text: "ignored by the window",
    description,
    metadata: { source: "molly.permission", decision },
    time: { created: 1 },
    ...extra,
  })

  test("an allowed command is a quiet allow line with the text the plugin wrote", () => {
    expect(blocksOf(build([line("allow", "Auto allowed `git status`")]))).toEqual([
      { type: "decision", id: "p1", text: "Auto allowed `git status`", tone: "allow" },
    ])
  })

  test("a declined one carries its reason and the deny tone", () => {
    expect(blocksOf(build([line("deny", "Auto declined: writes outside the session's folders")]))).toEqual([
      { type: "decision", id: "p1", text: "Auto declined: writes outside the session's folders", tone: "deny" },
    ])
  })

  test("the line needs no sessions context, takes its first line only, and keeps its place among the turns", () => {
    const turns = build([user("u1", "go"), line("deny", "Auto declined: no\nsecond line")])

    expect(turns.map((turn) => turn.type)).toEqual(["user", "assistant"])
    expect(permissionNote({ description: "a\nb", metadata: { source: "molly.permission", decision: "allow" } })?.text).toBe("a")
  })

  test("the line of a decided plan is the same quiet line, and a plan sent back is the one to notice", () => {
    expect(
      permissionNote({ description: "Plan approved: Accept edits", metadata: { source: "molly.permission", kind: "plan", decision: "allow" } }),
    ).toEqual({ text: "Plan approved: Accept edits", tone: "allow" })
    expect(
      permissionNote({ description: "Plan sent back: split step two", metadata: { source: "molly.permission", kind: "plan", decision: "deny" } }),
    ).toEqual({ text: "Plan sent back: split step two", tone: "deny" })
  })

  test("an Auto answer in the middle of a turn keeps the step in progress live and says nothing of the turn's end", () => {
    const blocks = blocksOf(
      build(
        [
          user("u1", "run the tests"),
          assistant("a1", [tool("t1", "read", { path: "a.ts" }), running("t2", "shell", { command: "bun test" })]),
          line("allow", "Auto allowed `bun test`"),
        ],
        { working: true },
      ),
      1,
    )

    const group = actionsOf(blocks)
    expect(group.live).toMatchObject({ type: "step", step: { id: "t2", status: "running" } })
    expect(group.summary).toBe("Read 1 files")
  })

  test("a turn an Auto answer splits says how it ended once, on its last group, counted from the person's message", () => {
    const turns = build([
      { ...user("u1", "run the tests"), time: { created: 1000 } },
      assistant("a1", [tool("t1", "shell", { command: "bun test" })], { created: 2000, completed: 4000 }),
      line("allow", "Auto allowed `bun test`"),
      assistant("a2", [tool("t2", "read", { path: "a.ts" })], { created: 5000, completed: 10_500 }),
    ])

    expect(actionsOf(blocksOf(turns, 1)).summary).toBe("1 commands")
    expect(actionsOf(blocksOf(turns, 3)).summary).toBe("Done in 9 s · read 1 files")
  })
  test("a turn the person stopped says so, not that it is done", () => {
    const turns = build([
      { ...user("u1", "run the tests"), time: { created: 1000 } },
      {
        ...assistant("a1", [tool("t1", "read", { path: "a.ts" })], { created: 2000, completed: 5500 }),
        error: { type: "aborted", message: "stopped" },
      },
    ])

    expect(actionsOf(blocksOf(turns, 1)).summary).toBe("Stopped after 4 s · read 1 files")
  })

  test("a turn an error ended says so, not that the person stopped it", () => {
    const turns = build([
      { ...user("u1", "run the tests"), time: { created: 1000 } },
      {
        ...assistant("a1", [tool("t1", "read", { path: "a.ts" })], { created: 2000, completed: 5500 }),
        error: { type: "provider.rate-limit", message: "Rate limited" },
      },
    ])

    expect(actionsOf(blocksOf(turns, 1)).summary).toBe("Failed after 4 s · read 1 files")
  })

  test("a step a turn left running when it ended failed, and the group still says what was done", () => {
    // The app or the server went away mid-step: the call was never settled, and the session is no longer working.
    const turns = build([
      { ...user("u1", "build it"), time: { created: 1000 } },
      assistant("a1", [tool("t1", "read", { path: "a.ts" }), running("t2", "bash", { command: "make" })], { created: 2000, completed: 4000 }),
    ])

    const group = actionsOf(blocksOf(turns, 1))

    expect(group.steps.map((step) => step.status)).toEqual(["done", "failed"])
    expect(group.steps[1].tail).toBeUndefined()
    expect(group.live).toBeUndefined()
    expect(group.summary).toBe("Done in 3 s · read 1 files · 1 commands")
  })

  test("the steps of finished calls are built once, so a long session rebuilds only what runs", () => {
    const patch = (index: number) =>
      ["@@ -1,3 +1,3 @@", " keep", `-old ${index}`, `+new ${index}`, ...Array.from({ length: 60 }, (_, line) => `+added ${index}:${line}`)].join("\n")

    const edits = Array.from({ length: 400 }, (_, index) =>
      tool(`e${index}`, "patch", { patchText: `patch ${index}` }, { metadata: { files: [{ file: `/repo/src/f${index}.ts`, patch: patch(index) }] } }),
    )

    const parts = [...edits, text("Working on")]
    const reply = (tokens: string) => build([user("u1", "go"), assistant("a1", [...parts.slice(0, -1), text(`Working on${tokens}`)])], { working: true })

    const first = actionsOf(blocksOf(reply(""), 1))
    const started = performance.now()
    let last = first

    for (let index = 0; index < 50; index++) last = actionsOf(blocksOf(reply(" x".repeat(index + 1)), 1))
    const perToken = (performance.now() - started) / 50

    // The same finished step comes back: its diff was not parsed again.
    expect(last.steps[399].result).toBe(first.steps[399].result)
    expect(last.steps[0].note).toEqual({ text: "+61 −1" })
    expect(perToken).toBeLessThan(50)
  })

  test("another source, a missing description, and a session note are not permission lines", () => {
    expect(build([line("allow", "x", { metadata: { source: "other", decision: "allow" } })])).toEqual([])
    expect(build([line("allow", "  ")])).toEqual([])
    const { description, ...bare } = line("allow", "x")

    expect(description).toBe("x")
    expect(build([bare])).toEqual([])
    expect(permissionNote({ description: "x", metadata: { source: "molly.session" } })).toBeUndefined()
  })
})

describe("a reply button of the next-step box", () => {
  const fromButton = (id: string, metadata: Part) => ({ id, type: "user", text: "Skip it", time: { created: 1000 }, metadata }) satisfies Part

  test("is marked in its bubble, and a typed message is not", () => {
    const turns = build([fromButton("a", { source: "molly.git.reply" }), user("b", "Skip it")], { buttonMark: "Button" })

    expect(turns).toEqual([
      { type: "user", id: "a", text: "Skip it", via: "Button" },
      { type: "user", id: "b", text: "Skip it" },
    ])
  })

  test("a message that only claims the source in another field is not marked, and without a mark text nothing is", () => {
    expect(build([fromButton("c", { origin: "molly.git.reply" })], { buttonMark: "Button" })[0]).toEqual({ type: "user", id: "c", text: "Skip it" })
    expect(build([fromButton("d", { source: "molly.git.reply" })])[0]).toEqual({ type: "user", id: "d", text: "Skip it" })
  })
})

describe("runningProgress", () => {
  const lines = ["bun test v1.4.4", ...Array.from({ length: 200 }, (_, index) => `(pass) tunnel > case ${String(index).padStart(3, "0")}`)]
  const run = (count: number) => lines.slice(0, count).join("\n") + "\n"
  /** The last `chars` characters of the output, as the follower keeps a long run's tail. */
  const tail = (count: number, chars: number) => run(count).slice(-chars)

  test("a window that slid while it came back a character shorter goes on counting, it is not a new run", () => {
    const first = run(31)

    expect(runningProgress("t-slide", "bun test", first)?.passed).toBe(30)
    // Ten more passed, and the window lost its start while it kept one character less (a surrogate pair cut at its edge).
    expect(runningProgress("t-slide", "bun test", tail(41, first.length - 1))?.passed).toBe(40)
  })

  test("output that begins again where the run began is a new run under the same call, also after the window was cut", () => {
    const first = run(31)

    runningProgress("t-again", "bun test", first)
    expect(runningProgress("t-again", "bun test", tail(41, first.length))?.passed).toBe(40)
    expect(runningProgress("t-again", "bun test", run(6))?.passed).toBe(5)
  })

  test("a new run that begins differently, read while the window still held the first run's start, starts over", () => {
    runningProgress("t-other", "bun test", run(31))
    expect(runningProgress("t-other", "bun test", "bun test v1.4.5\n\nother.test.ts:\n(fail) other > breaks\n")?.failed).toBe(1)
    expect(runningProgress("t-other", "bun test", "bun test v1.4.5\n\nother.test.ts:\n(fail) other > breaks\n")?.passed).toBe(0)
  })
})


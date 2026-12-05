import { describe, expect, test } from "bun:test"
import type { JsonValue, SessionMessageInfo } from "@opencode/client/promise"
import type { QuietBlock } from "../session/model"
import { buildQuietTurns, permissionNote, sessionNote, userText, type QuietTurnKey, type QuietTurnsInput } from "./turns"

const strings: Record<QuietTurnKey, string> = {
  "quiet.actions.count": "{{count}} actions",
  "quiet.actions.countTime": "{{count}} actions · {{seconds}} s",
  "quiet.actions.summary": "{{summary}} · {{count}} actions",
  "quiet.reply.waiting": "Waiting for your reply",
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

const assistant = (id: string, content: Part[]) =>
  ({ id, type: "assistant", content, time: { created: 1000 } }) satisfies Part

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
      },
    ])
  })

  test("reasoning is skipped, and so are empty turns and non-conversation messages", () => {
    const turns = build([
      { id: "s1", type: "synthetic", text: "x", time: { created: 1 } },
      { id: "i1", type: "idle", outcome: "succeeded", time: { created: 1 } },
      assistant("a0", [reasoning("hmm")]),
      assistant("a1", [reasoning("hmm"), text("Done.")]),
    ])

    expect(turns).toEqual([{ type: "assistant", id: "a1", blocks: [md("a1:1", "Done.")] }])
  })

  const three = assistant("a1", [
    text("Found the cause. Reading the code next."),
    tool("t1", "read", { path: "lib/vpn/tunnel_controller.dart" }, {}, 3000),
    reasoning("thinking"),
    tool("t2", "grep", { pattern: "onConnectivityChanged" }, { metadata: { matches: 3 } }, 2000),
    tool("t3", "glob", { pattern: "**/*.dart" }, { metadata: { count: 12 } }, 4000),
  ])

  test("three consecutive tools make one collapsed group with a summary from the preceding text", () => {
    const blocks = blocksOf(build([three]))
    expect(blocks).toHaveLength(2)
    const group = actionsOf(blocks)
    expect(group.open).toBe(false)
    expect(group.label).toBe("Found the cause · 3 actions")
    expect(group.rows).toEqual([
      { label: "read", detail: ["lib/vpn/tunnel_controller.dart"] },
      { label: "find", detail: ["onConnectivityChanged ", { text: "· 3 matches", tone: "muted" }] },
      { label: "find", detail: ["**/*.dart ", { text: "· 12 places", tone: "muted" }] },
    ])
  })

  test("expanded group shows the count and the total seconds, and toggles by the first tool id", () => {
    const toggled: string[] = []

    const group = actionsOf(
      blocksOf(build([three], { expanded: new Set(["t1"]), onToggle: (id) => toggled.push(id) })),
    )

    expect(group.open).toBe(true)
    expect(group.label).toBe("3 actions · 9 s")
    group.onToggle?.()
    expect(toggled).toEqual(["t1"])
  })

  test("without a preceding text or durations the label is the plain count", () => {
    const running = {
      type: "tool",
      id: "r1",
      name: "read",
      time: { created: 1 },
      state: { status: "running", input: { path: "a.ts" }, metadata: {} },
    }

    const message = assistant("a1", [running])
    expect(actionsOf(blocksOf(build([message]))).label).toBe("1 actions")
    expect(actionsOf(blocksOf(build([message], { expanded: new Set(["r1"]) }))).label).toBe("1 actions")
  })

  test("a long first sentence is cut to 80 characters", () => {
    const long = "a".repeat(120) + ". Then more."
    const group = actionsOf(blocksOf(build([assistant("a1", [text(long), tool("t1", "read", { path: "x" })])])))
    expect(group.label).toBe("a".repeat(79) + "… · 1 actions")
  })

  test("an edit is a row with counts followed by a diff card", () => {
    const edit = tool("t1", "edit", {
      path: "lib/vpn/tunnel_controller.dart",
      oldString: "a\nb\nc\nd\nold1\nold2\ne\nf\ng",
      newString: "a\nb\nc\nd\nnew1\nnew2\nnew3\ne\nf\ng",
    })

    const blocks = blocksOf(build([assistant("a1", [edit])]))
    expect(blocks).toHaveLength(2)
    expect(actionsOf(blocks).rows).toEqual([
      {
        label: "edit",
        detail: ["tunnel_controller.dart ", { text: "+3", tone: "accent" }, " ", { text: "−2", tone: "del" }],
      },
    ])
    expect(blocks[1]).toEqual({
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
    })
  })

  test("a patch tool with unified diffs in its metadata gives one diff card per file", () => {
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
      { metadata: { files: [{ file: "x.ts", patch, additions: 1, deletions: 1, status: "modified" }] } },
    )

    const blocks = blocksOf(build([assistant("a1", [edit])]))
    expect(actionsOf(blocks).rows[0].detail).toEqual(["x.ts ", { text: "+1", tone: "accent" }, " ", { text: "−1", tone: "del" }])
    expect(blocks[1]).toEqual({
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

  test("a diff card is cut to 40 lines, and a write is all additions", () => {
    const content = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n")
    const blocks = blocksOf(build([assistant("a1", [tool("t1", "write", { path: "new.txt", content })])]))
    expect(actionsOf(blocks).rows[0].detail).toEqual(["new.txt ", { text: "+100", tone: "accent" }])
    const diff = blocks[1]

    if (diff.type !== "diff") throw new Error("no diff")
    expect(diff.lines).toHaveLength(40)
    expect(diff.lines.every((line) => line.kind === "add")).toBe(true)
  })

  test("a running edit has a row but no diff card", () => {
    const running = {
      type: "tool",
      id: "t1",
      name: "edit",
      time: { created: 1 },
      state: { status: "running", input: { path: "a/b.ts", oldString: "x", newString: "y" }, metadata: {} },
    }

    const blocks = blocksOf(build([assistant("a1", [running])]))
    expect(blocks).toHaveLength(1)
    expect(actionsOf(blocks).rows[0].label).toBe("edit")
  })

  test("a streaming tool still shows a row from its partial input", () => {
    const streaming = {
      type: "tool",
      id: "t1",
      name: "bash",
      time: { created: 1 },
      state: { status: "streaming", input: '{"command":"ls -la"}' },
    }

    expect(actionsOf(blocksOf(build([assistant("a1", [streaming])]))).rows).toEqual([
      { label: "run", detail: ["ls -la"] },
    ])
    const partial = { ...streaming, state: { status: "streaming", input: '{"comm' } }
    expect(actionsOf(blocksOf(build([assistant("a1", [partial])]))).rows).toEqual([{ label: "run", detail: [""] }])
  })

  test("a shell tool with output gives a shell block with its status and the last 40 lines", () => {
    const output = Array.from({ length: 60 }, (_, i) => `out ${i}`).join("\n")

    const run = tool(
      "t1",
      "shell",
      { command: "flutter test test/vpn/\nsecond line" },
      { content: [{ type: "text", text: output }], metadata: { exit: 0 } },
    )

    const blocks = blocksOf(build([assistant("a1", [run])]))
    expect(actionsOf(blocks).rows).toEqual([{ label: "run", detail: ["flutter test test/vpn/"] }])
    const shell = blocks[1]

    if (shell.type !== "shell") throw new Error("no shell block")
    expect(shell.command).toBe("flutter test test/vpn/\nsecond line")
    expect(shell.status).toBe("exit 0")
    const lines = shell.output?.split("\n") ?? []
    expect(lines).toHaveLength(40)
    expect(lines[0]).toBe("out 20")
    expect(lines[39]).toBe("out 59")
  })

  test("a command is cut to 80 characters and empty output gives no shell block", () => {
    const run = tool("t1", "bash", { command: "x".repeat(200) }, { content: [{ type: "text", text: "  \n" }] })
    const blocks = blocksOf(build([assistant("a1", [run])]))
    expect(blocks).toHaveLength(1)
    const [detail] = actionsOf(blocks).rows[0].detail
    expect(detail).toHaveLength(80)
  })

  test("web, agent and unknown tools", () => {
    const rows = actionsOf(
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
    ).rows

    expect(rows).toEqual([
      { label: "web", detail: ["https://example.com"] },
      { label: "web", detail: ["bun test"] },
      { label: "agent", detail: ["Find the race"] },
      { label: "skill", detail: ["release"] },
      { label: "mystery", detail: [] },
    ])
  })

  test("text between tool runs splits them into separate groups", () => {
    const blocks = blocksOf(
      build([
        assistant("a1", [
          tool("t1", "read", { path: "a" }),
          text("Now the fix."),
          tool("t2", "read", { path: "b" }),
          tool("t3", "read", { path: "c" }),
        ]),
      ]),
    )

    expect(blocks.map((block) => block.type)).toEqual(["actions", "markdown", "actions"])
    expect(blocks.map((block) => (block.type === "actions" ? block.rows.length : 0))).toEqual([1, 0, 2])
    expect(actionsOf(blocks.slice(2)).label).toBe("Now the fix · 2 actions")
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
    // Working only marks the text as still growing; it adds no "waiting" block (that is the caller's job).
    expect(blocksOf(build([assistant("a1", [text("Done.")])], { working: true, tail: [] }))).toEqual([md("a1:0", "Done.", true)])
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

  test("the summary of a group drops the markup of the sentence before it", () => {
    const summary = (value: string) =>
      actionsOf(blocksOf(build([assistant("a1", [text(value), tool("t1", "read", { path: "a" })])]))).label

    expect(summary("## Reading the [tunnel](https://x.test) code next.")).toBe("Reading the tunnel code next · 1 actions")
    expect(summary("- **Found** the `cause`. More.")).toBe("Found the cause · 1 actions")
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

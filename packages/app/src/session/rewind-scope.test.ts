import { expect, test } from "bun:test"
import type { SessionMessageAssistant, SessionMessageInfo, SessionMessageUser } from "@opencode/client/promise"
import { rewindFiles } from "./rewind-scope"

const user = (id: string): SessionMessageUser => ({ id, type: "user", text: id, time: { created: 0 } })

const assistant = (id: string, snapshot?: SessionMessageAssistant["snapshot"]): SessionMessageAssistant => {
  const message: SessionMessageAssistant = {
    id,
    type: "assistant",
    time: { created: 0 },
    agent: "build",
    model: { id: "model", providerID: "provider" },
    content: [],
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  }

  if (snapshot) message.snapshot = snapshot

  return message
}

// SAFETY: the ids are opaque strings in these tests; only their order matters.
const snap = (start: string, ...files: string[]) => ({ start, files }) as SessionMessageAssistant["snapshot"]

test("lists the files of the turns after the message, once each and sorted", () => {
  const messages: SessionMessageInfo[] = [
    user("msg_1"),
    assistant("msg_2", snap("s1", "src/old.ts")),
    user("msg_3"),
    assistant("msg_4", snap("s2", "src/b.ts", "src/a.ts")),
    assistant("msg_5", snap("s3", "src/a.ts", "README.md")),
  ]

  expect(rewindFiles(messages, "msg_3")).toEqual(["README.md", "src/a.ts", "src/b.ts"])
  expect(rewindFiles(messages, "msg_1")).toEqual(["README.md", "src/a.ts", "src/b.ts", "src/old.ts"])
})

test("says nothing is on disk when the later turns recorded no snapshot or no files", () => {
  const messages: SessionMessageInfo[] = [
    user("msg_1"),
    assistant("msg_2"),
    assistant("msg_3", { files: ["src/a.ts"] }),
    assistant("msg_4", snap("s1")),
  ]

  expect(rewindFiles(messages, "msg_1")).toEqual([])
})

test("ignores the turns before the message and the message itself", () => {
  const messages: SessionMessageInfo[] = [assistant("msg_1", snap("s0", "a.ts")), user("msg_2"), assistant("msg_3")]

  expect(rewindFiles(messages, "msg_2")).toEqual([])
})

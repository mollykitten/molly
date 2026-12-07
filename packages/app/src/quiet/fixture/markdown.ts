import type { SessionMessageInfo } from "@opencode/client/promise"
import { buildQuietTurns } from "../adapter/turns"

// A reply the way a model writes it: markdown. It goes through the real adapter, so the Lab shows what the app shows.
// No mockup has one, so the fidelity suite does not measure this state; `data-quiet` keys are on its blocks for when one exists.

const reply = [
  "## What changed",
  "",
  "The update flow now **retries** twice before it gives up, and it *only* talks to the release server. The notes live in [the changelog](https://example.com/changelog) and the [design doc](https://example.com/docs/updates#retries).",
  "",
  "Steps I took:",
  "",
  "1. Moved the retry policy into `updater.ts`",
  "2. Added a backoff of 1 s, then 4 s",
  "3. Covered both paths with tests",
  "",
  "```ts",
  "export async function check(url: string, attempts = 2) {",
  "  for (let n = 0; n <= attempts; n++) {",
  "    const res = await fetch(url).catch(() => undefined)",
  "    if (res?.ok) return res.json()",
  "    await sleep(n === 0 ? 1000 : 4000)",
  "  }",
  "}",
  "```",
  "",
  "![Latency chart](https://images.example/latency.png)",
  "",
  "> The server can answer 304, so an empty body is not an error.",
  "",
  "| Case | Result |",
  "| --- | --- |",
  "| First try fails | retries once |",
  "| Both fail | shows the notice |",
  "",
  "- Next: run the packaged build",
  "- Then: check the notice text",
].join("\n")

/** The reply as plain markdown, for the kit's Lab. */
export const markdownReply = reply

const assistant = (id: string, text: string, created: number) => ({
  id,
  type: "assistant",
  agent: "build",
  model: { id: "m", providerID: "p" },
  content: [{ type: "text", text }],
  time: { created },
})

const user = (text: string) => ({ id: "msg_md_user", type: "user", text, time: { created: 1000 } })

const turnsOf = (messages: unknown[], working: boolean) =>
  buildQuietTurns({
    // SAFETY: the fixtures carry exactly the fields the mapper reads from each message.
    messages: messages as SessionMessageInfo[],
    expanded: new Set(),
    onToggle: () => {},
    working,
    t: (key) => key,
  })

export const markdownTurns = turnsOf(
  [
    user("Make the update check retry, and tell me what changed."),
    assistant("msg_md_reply", reply, 2000),
    assistant("msg_md_plain", "Both paths pass.\n\nStill to do: check on the emulator. Start an arm64 build?", 3000),
  ],
  false,
)

/** The same reply as it arrives: each entry is the text so far, cut where a token can end, in the middle of a fence or a link. */
export const markdownStream = [
  "Here is the fix:\n\n```ts\nconst a",
  "Here is the fix:\n\n```ts\nconst a = 1\n```\n\nSee [the not",
  "Here is the fix:\n\n```ts\nconst a = 1\n```\n\nSee [the notes](http",
  "Here is the fix:\n\n```ts\nconst a = 1\n```\n\nSee [the notes](https://example.com/notes) for **why**.",
] as const

/** The turns after `step` chunks of the stream; the last one is the settled reply. */
export const markdownStreamTurns = (step: number) =>
  turnsOf(
    [user("Fix it."), assistant("msg_md_stream", markdownStream[Math.min(step, markdownStream.length - 1)], 2000)],
    step < markdownStream.length - 1,
  )

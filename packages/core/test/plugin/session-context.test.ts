import { expect, test } from "bun:test"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { PluginPromise } from "@opencode/core/plugin/promise"
import { Session } from "@opencode/core/session"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionTranscriptOnly } from "@opencode/core/session/transcript-only"
import { SubsessionNotes } from "@molly/plugin-team/sessions/notes"
import { Effect } from "effect"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(PluginTestLayer)

// Plugins turn a session's messages into text for a model (a review, a fork's context, a learn digest): a note for the
// user only, such as a routing row, is not among the messages they read.
it.live("plugins read a session's context without its notes for the transcript only", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const sessions = yield* Session.Service
    const db = (yield* Database.Service).db
    const bus = yield* Bus.Service
    const context = yield* PluginHost.make(plugins, "test")
    const session = yield* context.session.create({ title: "Routed" })
    yield* sessions.prompt({ sessionID: session.id, text: "run the reviewer role", resume: false })
    yield* context.session.synthetic({
      sessionID: session.id,
      text: "[molly routing] Not routed to claude-agent/haiku",
      metadata: { source: "routing", [SessionTranscriptOnly.KEY]: true },
      resume: false,
    })
    yield* context.session.synthetic({
      sessionID: session.id,
      text: "a background job finished",
      metadata: { source: "shell" },
      resume: false,
    })
    yield* SessionInbox.promote(db, bus, session.id, "steer")

    // The session itself keeps the row: the transcript shows it.
    expect((yield* sessions.context(session.id)).map((message) => message.type)).toEqual(["user", "synthetic", "synthetic"])
    const seen = yield* context.session.context({ sessionID: session.id })
    expect(seen.map((message) => message.type)).toEqual(["user", "synthetic"])
    expect(JSON.stringify(seen)).not.toContain("molly routing")

    yield* PluginPromise.fromPromise({
      id: "test.session-context",
      async setup(ctx) {
        const messages = await ctx.session.context({ sessionID: session.id })
        expect(JSON.stringify(messages)).not.toContain("molly routing")
        expect(JSON.stringify(messages)).toContain("a background job finished")
      },
    }).effect(context)
  }),
)

test("the team plugin's key for a note for the transcript only is core's", () => {
  expect(SubsessionNotes.TRANSCRIPT_ONLY).toBe(SessionTranscriptOnly.KEY)
})

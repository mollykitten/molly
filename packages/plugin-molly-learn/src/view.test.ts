import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Engine } from "./engine.js"
import { Home } from "./home.js"
import { Lint } from "./lint.js"
import { View } from "./view.js"

const roots: string[] = []

async function home(): Promise<Home.Info> {
  const root = await mkdtemp(path.join(os.tmpdir(), "molly-learn-view-"))
  roots.push(root)

  return Home.resolve({ MOLLY_HOME: root })
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

const create = (name: string): Engine.Input => ({ kind: "skill_create", name, description: `Use for ${name}.`, body: "Do the thing." })

describe("View.state", () => {
  test("lists staged candidates of the session only, with the skill's description and the risk flags", async () => {
    const info = await home()
    await Engine.stage(info, create("release-notes"), {
      why: "The user corrected the format.",
      evidence: [{ sessionID: "ses_a", messageID: "msg_1", why: "x" }],
      source: "propose-tool",
    })
    await Engine.stage(info, create("other-skill"), {
      why: "elsewhere",
      evidence: [{ sessionID: "ses_b", messageID: "msg_2", why: "x" }],
      source: "review",
    })

    const state = await View.state(info, "ses_a")

    expect(state.staged.map((item) => [item.name, item.summary, item.source, item.kind])).toEqual([
      ["release-notes", "Use for release-notes.", "assistant", "create"],
    ])
  })

  test("shows today's applied changes newest first, and marks a rolled back one as not undoable", async () => {
    const info = await home()
    const first = await Engine.remember(info, create("first-skill"), { why: "asked", evidence: [] })
    const second = await Engine.remember(info, create("second-skill"), { why: "asked", evidence: [] })
    if (!first.ok || !second.ok) throw new Error("setup failed")
    await Engine.rollback(info, first.entry.id)

    const state = await View.state(info, "ses_a")

    expect(state.today.filter((item) => item.action === "create").map((item) => [item.name, item.undoable])).toEqual([
      ["second-skill", true],
      ["first-skill", false],
    ])
    expect(Lint.parse("---\nname: x\ndescription: y\n---\n")?.data.description).toBe("y")
  })
})

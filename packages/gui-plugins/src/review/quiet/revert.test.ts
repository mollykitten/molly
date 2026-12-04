import { describe, expect, test } from "bun:test"
import type { FileDiffInfo } from "@opencode/client/promise"
import { createRevert, RevertError, type RevertClient, type RevertMode } from "./revert"

const before = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n"

const after = "one\nTWO\nthree\nfour\nfive\nsix\nseven\neight\nNINE\nten\n"

/** A full-file patch as the server's snapshots and `git diff` give it: one hunk spanning the file (equal line counts here). */
function fullPatch(old: string, next: string) {
  const oldLines = old.split("\n").slice(0, -1)
  const nextLines = next.split("\n").slice(0, -1)

  const body = oldLines.flatMap((line, index) =>
    line === nextLines[index] ? [` ${line}`] : [`-${line}`, `+${nextLines[index]}`],
  )

  return [
    "diff --git a/a.txt b/a.txt",
    "--- a/a.txt",
    "+++ b/a.txt",
    `@@ -1,${oldLines.length} +1,${nextLines.length} @@`,
    ...body,
    "",
  ].join("\n")
}

const diffOf = (status: FileDiffInfo["status"] = "modified"): FileDiffInfo => ({
  file: "a.txt",
  status,
  additions: 2,
  deletions: 2,
  patch: fullPatch(before, after),
})

function fake(file: string | null = after) {
  const log: string[] = []
  const files = new Map<string, string>(file === null ? [] : [["a.txt", file]])
  const raw = new Map<string, Uint8Array>()
  let fail: Error | undefined

  const client: RevertClient = {
    session: {
      restore: async (request) => {
        if (fail) throw fail
        log.push(`restore ${request.sessionID} ${request.scope} ${request.from ?? "-"} ${request.files.join(",")}`)
      },
    },
    file: {
      read: async (request) => {
        const bytes = raw.get(request.path)

        if (bytes) return bytes
        const text = files.get(request.path)

        if (text === undefined) throw new Error("not found")

        return new TextEncoder().encode(text)
      },
    },
    experimental: {
      file: {
        write: async (request) => {
          log.push(`write ${request.path}`)
          files.set(request.path, new TextDecoder().decode(request.payload))

          return {}
        },
      },
    },
  }

  class State {
    busy = false
    turn: string | undefined = "msg_turn"
  }

  const state = new State()

  const revert = (mode: RevertMode) =>
    createRevert({
      client: () => client,
      sessionID: () => "ses_1",
      turn: () => state.turn,
      busy: () => state.busy,
      directory: () => "/work",
      mode: () => mode,
      refresh: () => log.push("refresh"),
    })

  return { files, raw, log, revert, state, fail: (error: Error) => (fail = error) }
}

describe("file revert", () => {
  test("in the session and turn views the server restores the file and the review refreshes", async () => {
    const world = fake()

    await world.revert("session").file(diffOf())
    await world.revert("turn").file(diffOf("added"))

    // The last turn names the prompt its diff was read for; the whole session names no turn.
    expect(world.log).toEqual([
      "restore ses_1 session - a.txt",
      "refresh",
      "restore ses_1 turn msg_turn a.txt",
      "refresh",
    ])
  })

  test("a busy session is reported as busy and nothing refreshes", async () => {
    const world = fake()
    world.fail(Object.assign(new Error("Session is busy: ses_1"), { name: "SessionBusyError" }))

    const error = await world.revert("session").file(diffOf()).catch((cause) => cause)

    expect(error).toBeInstanceOf(RevertError)
    expect(error.failure).toBe("busy")
    expect(world.log).toEqual([])
  })

  test("in the git view the old side is written back, except for a new file", async () => {
    const world = fake()

    await world.revert("git").file(diffOf())

    expect(world.files.get("a.txt")).toBe(before)
    expect(world.revert("git").canFile(diffOf("added"))).toBe(false)
    expect((await world.revert("git").file(diffOf("added")).catch((cause) => cause)).failure).toBe("unsupported")
  })

  test("the last turn without a prompt to pin is refused instead of restoring whichever turn is last", async () => {
    const world = fake()
    world.state.turn = undefined

    expect((await world.revert("turn").file(diffOf()).catch((cause) => cause)).failure).toBe("stale")
    expect(world.log).toEqual([])
  })

  test("an unexpected failure is wrapped as one the view can word", async () => {
    const world = fake()
    world.fail(new Error("boom"))

    expect((await world.revert("turn").file(diffOf()).catch((cause) => cause)).failure).toBe("failed")
  })
})

describe("block revert", () => {
  test("writes the file with one change taken out while the file still matches the diff", async () => {
    const world = fake()

    await world.revert("git").block(diffOf(), 0)

    expect(world.files.get("a.txt")).toBe("one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nNINE\nten\n")
    expect(world.log).toEqual(["write a.txt", "refresh"])
  })

  test("refuses a file that changed after the diff was drawn, and writes nothing", async () => {
    const world = fake(`${after}extra\n`)

    expect((await world.revert("git").block(diffOf(), 0).catch((cause) => cause)).failure).toBe("stale")
    expect(world.log).toEqual([])
  })

  test("refuses a file that is gone and a block that does not exist", async () => {
    expect((await fake(null).revert("git").block(diffOf(), 0).catch((cause) => cause)).failure).toBe("stale")
    expect((await fake().revert("git").block(diffOf(), 7).catch((cause) => cause)).failure).toBe("unsupported")
  })

  test("a diff with no complete patch has no blocks to offer", () => {
    const partial: FileDiffInfo = { ...diffOf(), patch: "@@ -1,2 +1,2 @@\n-a\n+b\n c\n" }

    expect(fake().revert("git").canBlocks(partial)).toBe(false)
    expect(fake().revert("git").canBlocks(diffOf())).toBe(true)
  })
})

describe("while the agent works", () => {
  test("a file of the git view is not written back and a change is not read", async () => {
    const world = fake()
    world.state.busy = true

    expect((await world.revert("git").file(diffOf()).catch((cause) => cause)).failure).toBe("busy")
    expect((await world.revert("git").block(diffOf(), 0).catch((cause) => cause)).failure).toBe("busy")
    expect(world.log).toEqual([])
    expect(world.files.get("a.txt")).toBe(after)
  })

  test("a change is not written when the agent started while the file was read", async () => {
    const world = fake()
    const revert = world.revert("git")
    const read = world.files.get.bind(world.files)
    world.files.get = (key) => {
      // The agent starts as the file is read.
      world.state.busy = true

      return read(key)
    }

    expect((await revert.block(diffOf(), 0).catch((cause) => cause)).failure).toBe("busy")
    expect(world.log).toEqual([])
  })
})

describe("a file that is not text", () => {
  test("is refused for a change instead of being rewritten with replacement characters", async () => {
    const world = fake()
    // Bytes that are not UTF-8: a round trip through text would turn them into replacement characters.
    world.raw.set("a.txt", new Uint8Array([0xff, 0xfe, 0x41]))

    expect((await world.revert("git").block(diffOf(), 0).catch((cause) => cause)).failure).toBe("unsupported")
    expect(world.log).toEqual([])
  })
})

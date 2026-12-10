import { describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { createSessionLookup, type Wanted } from "./lookup"

const session = (id: string, archived?: number) => ({ id, time: { created: 1, updated: 2, archived } })

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const want = (id: string): Wanted<string> => ({ key: `s\0${id}`, ctx: "ctx", sessionID: id })

describe("session lookup", () => {
  test("a pinned session older than the window is found by id, a deleted one is called missing", async () => {
    const asked: string[] = []

    await createRoot(async (dispose) => {
      const lookup = createSessionLookup({
        wanted: () => [want("old"), want("gone")],
        find: async (_ctx, id) => {
          asked.push(id)

          return id === "old" ? session("old") : undefined
        },
      })

      await settle()

      expect(lookup.of("s\0old")).toEqual({ state: "found", session: session("old") })
      expect(lookup.of("s\0gone")).toEqual({ state: "missing" })
      expect(asked).toEqual(["old", "gone"])

      dispose()
    })
  })

  test("an archived session gets no row and is not called missing", async () => {
    await createRoot(async (dispose) => {
      const lookup = createSessionLookup({ wanted: () => [want("a")], find: async () => session("a", 5) })

      await settle()

      expect(lookup.of("s\0a")).toEqual({ state: "archived" })

      dispose()
    })
  })

  test("each id is asked once, and a failed ask is never called missing and is tried again when the wanted set changes", async () => {
    let calls = 0
    let fail = true

    await createRoot(async (dispose) => {
      const [list, setList] = createSignal([want("x")])

      const lookup = createSessionLookup({
        wanted: list,
        find: async () => {
          calls += 1

          if (fail) throw new Error("offline")

          return session("x")
        },
      })

      await settle()

      expect(lookup.of("s\0x")).toEqual({ state: "failed" })
      expect(calls).toBe(1)

      fail = false
      setList([want("x"), want("y")])

      await settle()

      expect(lookup.of("s\0x")).toEqual({ state: "found", session: session("x") })
      // x asked again, y asked once.
      expect(calls).toBe(3)

      setList([want("x"), want("y")])

      await settle()

      expect(calls).toBe(3)

      dispose()
    })
  })

  test("a session archived through the sidebar loses its row and is not asked about again", async () => {
    let calls = 0

    await createRoot(async (dispose) => {
      const [list, setList] = createSignal([want("a")])

      const lookup = createSessionLookup({
        wanted: list,
        find: async () => {
          calls += 1

          return session("a")
        },
      })

      await settle()

      lookup.archived("s\0a")
      setList([want("a"), want("b")])

      await settle()

      expect(lookup.of("s\0a")).toEqual({ state: "archived" })
      expect(calls).toBe(2)

      dispose()
    })
  })

  test("a pinned session older than the window that is unarchived through the sidebar is asked again and gets its row back", async () => {
    let archived = true

    await createRoot(async (dispose) => {
      const lookup = createSessionLookup({ wanted: () => [want("a")], find: async () => session("a", archived ? 5 : undefined) })

      await settle()

      expect(lookup.of("s\0a")).toEqual({ state: "archived" })

      archived = false
      lookup.unarchived("s\0a")

      await settle()

      expect(lookup.of("s\0a")).toEqual({ state: "found", session: session("a") })

      dispose()
    })
  })

  test("refresh asks again, and a row that shows stays while the new answer is coming", async () => {
    let archived = false

    await createRoot(async (dispose) => {
      const lookup = createSessionLookup({
        wanted: () => [want("a")],
        find: async () => session("a", archived ? 5 : undefined),
      })

      await settle()

      expect(lookup.of("s\0a")).toEqual({ state: "found", session: session("a") })

      // Archived from another window; coming back to this one asks again.
      archived = true
      lookup.refresh()

      expect(lookup.of("s\0a")?.state).toBe("found")

      await settle()

      expect(lookup.of("s\0a")).toEqual({ state: "archived" })

      dispose()
    })
  })
})

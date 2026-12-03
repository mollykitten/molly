import { describe, expect, test } from "bun:test"
import { removeWorktree, worktreeToOffer } from "./cleanup"

const session = { id: "ses_1", projectID: "prj_1", location: { directory: "/data/wt/abc/fix-vpn" } }

function api(input: {
  others?: { id: string; location: { directory: string } }[]
  worktrees?: { directory: string; strategy?: string }[]
  remove?: () => Promise<void>
  fail?: boolean
}) {
  const removed: unknown[] = []

  return {
    removed,
    api: {
      worktree: {
        list: async () => {
          if (input.fail) throw new Error("offline")

          return input.worktrees ?? [{ directory: "/dev/app" }, { directory: session.location.directory, strategy: "git" }]
        },
        remove: async (body: unknown) => {
          removed.push(body)
          await input.remove?.()
        },
      },
      project: { list: async () => [{ id: "prj_1", canonical: "/dev/app" }] },
      session: { list: async () => ({ data: input.others ?? [] }) },
    } as never,
  }
}

describe("worktreeToOffer", () => {
  test("offers the worktree of a session nobody else uses", async () => {
    expect(await worktreeToOffer(api({}).api, session)).toEqual({
      projectID: "prj_1",
      directory: session.location.directory,
      name: "fix-vpn",
    })
  })

  test("the archived session itself does not count, another live one does", async () => {
    const self = { id: "ses_1", location: session.location }
    const other = { id: "ses_2", location: session.location }

    expect(await worktreeToOffer(api({ others: [self] }).api, session)).toBeDefined()
    expect(await worktreeToOffer(api({ others: [other] }).api, session)).toBeUndefined()
  })

  test("nothing for the project's own checkout or an unmanaged folder", async () => {
    expect(await worktreeToOffer(api({}).api, { ...session, location: { directory: "/dev/app" } })).toBeUndefined()
    expect(await worktreeToOffer(api({ worktrees: [{ directory: session.location.directory }] }).api, session)).toBeUndefined()
  })

  test("a failed lookup offers nothing", async () => {
    expect(await worktreeToOffer(api({ fail: true }).api, session)).toBeUndefined()
  })
})

describe("removeWorktree", () => {
  const target = { projectID: "prj_1", directory: session.location.directory, name: "fix-vpn" }

  test("asks for a plain removal first", async () => {
    const fake = api({})

    expect(await removeWorktree(fake.api, target, false)).toEqual({ type: "removed" })
    expect(fake.removed).toEqual([{ projectID: "prj_1", directory: target.directory, force: false }])
  })

  test("reports uncommitted work instead of forcing", async () => {
    const fake = api({
      remove: async () => {
        throw { data: { message: "contains modified or untracked files", forceRequired: true } }
      },
    })

    expect(await removeWorktree(fake.api, target, false)).toEqual({ type: "dirty", message: "contains modified or untracked files" })
    expect(fake.removed).toHaveLength(1)
  })

  test("forces only when asked to", async () => {
    const fake = api({})
    await removeWorktree(fake.api, target, true)

    expect(fake.removed).toEqual([{ projectID: "prj_1", directory: target.directory, force: true }])
  })
})

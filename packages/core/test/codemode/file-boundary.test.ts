import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "fs"
import path from "path"
import { writeSessionFamily } from "@molly/plugin-sandbox/session-family"
import { CodeModeTool } from "@opencode/core/codemode/tool"
import { Tool } from "@opencode/core/tool"
import { Agent } from "@opencode/schema/agent"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import { Effect } from "effect"
import { codeModeServices } from "../fixture/codemode"
import { tmpdir } from "../fixture/tmpdir"
import { permissionService } from "../lib/permission"
import { noToolCalls } from "../lib/tool"

// Code Mode's `Bun.file` handle and `Bun.write` of a sub-session write under the same sandbox profile as the file tools: a handle opened
// through a link into the parent's folder cannot write, delete or stream into it, whatever the permission layer says.

const darwin = process.platform === "darwin"

describe.skipIf(!darwin)("Code Mode in a sub-session that keeps out of its parent's folder", () => {
  test("Bun.write(Bun.file(…)), file.write, file.delete and file.writer are refused; the child's own folder is writable", async () => {
    await using tmp = await tmpdir()
    const id = "ses_cm_boundary"
    const home = path.join(tmp.path, "molly-home")
    const parent = path.join(tmp.path, "parent")
    const mine = path.join(parent, ".worktrees", "child")
    mkdirSync(mine, { recursive: true })
    writeFileSync(path.join(parent, "a.txt"), "parent a")
    writeFileSync(path.join(parent, "b.txt"), "parent b")
    symlinkSync(parent, path.join(mine, "lnk"))
    const before = process.env.MOLLY_HOME
    process.env.MOLLY_HOME = home
    try {
      writeSessionFamily({ sessionID: id, parent: "ses_parent_cm", keepOut: [parent], env: { ...process.env, MOLLY_HOME: home }, home: tmp.path })
      const codeMode = CodeModeTool.create(
        { tools: new Map() },
        { full: true, agents: false },
        () => Effect.die("no tools"),
        permissionService({ assert: () => Effect.void }),
        codeModeServices(mine, { assert: () => Effect.void }),
      )
      const code = `
        const target = ${JSON.stringify(path.join(mine, "lnk", "a.txt"))}
        const other = ${JSON.stringify(path.join(mine, "lnk", "b.txt"))}
        const own = ${JSON.stringify(path.join(mine, "own.txt"))}
        const attempts = {
          bunWriteFile: () => Bun.write(Bun.file(target), "HACK"),
          fileWrite: () => Bun.file(target).write("HACK"),
          fileDelete: () => Bun.file(other).delete(),
          writer: async () => { const w = Bun.file(target).writer(); w.write("HACK"); await w.end() },
          bunWritePath: () => Bun.write(target, "HACK"),
        }
        const out = {}
        for (const name of Object.keys(attempts)) {
          try { await attempts[name](); out[name] = "wrote" } catch (error) { out[name] = "refused" }
        }
        await Bun.write(Bun.file(own), "mine")
        out.own = await Bun.file(own).text()
        return out
      `
      const executed = await Effect.runPromise(
        codeMode.execute(
          { code },
          {
            sessionID: Session.ID.make(id),
            agent: Agent.ID.make("build"),
            messageID: SessionMessage.ID.make("msg_cm_boundary"),
            id: Tool.CallID.make("call_cm_boundary"),
            progress: () => Effect.void,
            tool: noToolCalls,
          },
        ),
      )
      expect(executed.output.error, executed.output.output).toBeFalsy()
      expect(JSON.parse(executed.output.output)).toEqual({
        bunWriteFile: "refused",
        fileWrite: "refused",
        fileDelete: "refused",
        writer: "refused",
        bunWritePath: "refused",
        own: "mine",
      })
      expect(readFileSync(path.join(parent, "a.txt"), "utf8")).toBe("parent a")
      expect(existsSync(path.join(parent, "b.txt"))).toBe(true)
      expect(readFileSync(path.join(mine, "own.txt"), "utf8")).toBe("mine")
    } finally {
      if (before === undefined) delete process.env.MOLLY_HOME
      else process.env.MOLLY_HOME = before
    }
  })
})

import { describe, expect } from "bun:test"
import { Agent } from "@opencode/core/agent"
import { CodeModeApi } from "@opencode/core/codemode/api"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Environment } from "@opencode/core/environment/index"
import { FileMutation } from "@opencode/core/file-mutation"
import { FileWrite } from "@opencode/core/file-write"
import { Flag } from "@opencode/core/flag"
import { Formatter } from "@opencode/core/formatter"
import { InstructionBuiltIns } from "@opencode/core/instructions/builtins"
import { InstructionDiscovery } from "@opencode/core/instruction-discovery"
import { Instructions } from "@opencode/core/instructions/index"
import { Location } from "@opencode/core/location"
import { Mcp } from "@opencode/core/mcp/index"
import { Model } from "@opencode/core/model"
import { Project } from "@opencode/core/project"
import { Provider } from "@opencode/core/provider"
import { ReferenceInstructions } from "@opencode/core/reference/instructions"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionContext } from "@opencode/core/session/context"
import { SkillInstructions } from "@opencode/core/skill/instructions"
import { Workspace } from "@opencode/core/workspace"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Effect, Layer } from "effect"
import { testEffect } from "./lib/effect"
import { toolIdentity } from "./lib/tool"
import { PluginTestLayer } from "./plugin/fixture"

const workspaceID = Workspace.ID.make("wrk_codemode_api")
const directory = AbsolutePath.make("/workspace")
const project = { id: Project.ID.global, directory, canonical: directory }
const emptyInstructions = () => Effect.succeed(Instructions.empty)

/** What a real server's CodeModeApi returns; the sandbox must never reach it. */
const reached: string[] = []
const api = Layer.succeed(CodeModeApi.Service, {
  fetch: (request) => {
    reached.push(`${request.method} ${new URL(request.url).pathname}`)
    return Effect.succeed(new Response("api-ok"))
  },
})

const makeLayer = (sandbox: boolean) =>
  Layer.mergeAll(
    PluginTestLayer,
    AppNodeBuilder.build(LayerNode.group([SessionContext.node, FileMutation.node, FileWrite.node, Formatter.node]), [
      Location.node.replace(
        sandbox
          ? Layer.succeed(Location.Service, Location.Service.of({ directory, workspaceID, project }))
          : Location.boundNode({ directory: AbsolutePath.make("/project") }),
      ),
      ...(sandbox
        ? [
            Environment.node.replace(
              Layer.succeed(Environment.Service, Environment.workspace(workspaceID, Environment.makeMemoryDriver())),
            ),
          ]
        : []),
      CodeModeApi.node.replace(api),
      // molly: `opencode_api` is on only when the server's own OPENCODE_FLAGS names it.
      Flag.node.replace(Flag.testLayer([], { app: { channel: "local" }, overrides: "opencode_api" })),
      Mcp.node.replace(
        Layer.mock(Mcp.Service, {
          awaitStartup: () => Effect.void,
          instructions: () => Effect.succeed([]),
          tools: () => Effect.succeed([]),
        }),
      ),
      InstructionBuiltIns.node.replace(Layer.mock(InstructionBuiltIns.Service, { load: emptyInstructions })),
      InstructionDiscovery.node.replace(
        Layer.mock(InstructionDiscovery.Service, {
          project: true,
          global: true,
          claude: true,
          load: emptyInstructions,
        }),
      ),
      SkillInstructions.node.replace(Layer.mock(SkillInstructions.Service, { load: emptyInstructions })),
      ReferenceInstructions.node.replace(Layer.mock(ReferenceInstructions.Service, { load: emptyInstructions })),
    ]),
  )

const local = testEffect(makeLayer(false))
const sandbox = testEffect(makeLayer(true))

/** Selects a session in the layer's Location and runs one Code Mode program through its tool snapshot. */
const run = (ref: Location.Ref, code: string) =>
  Effect.gen(function* () {
    const agents = yield* Agent.Service
    const sessions = yield* Session.Service
    const context = yield* SessionContext.Service
    yield* agents.transform((editor) => editor.update(Agent.defaultID, (agent) => void (agent.mode = "primary")))
    const session = yield* sessions.create({
      location: ref,
      model: Model.Ref.make({ providerID: Provider.ID.make("openai"), id: Model.ID.make("gpt-5") }),
    })
    const selected = yield* context.select(session.id)
    const result = yield* selected.tools.execute({
      sessionID: session.id,
      agent: toolIdentity.agent,
      messageID: toolIdentity.messageID,
      call: { type: "tool-call", id: "call-codemode-api", name: "execute", input: { code } },
    })
    return result.content?.map((part) => (part.type === "text" ? part.text : "")).join("")
  })

const localRef = Location.Ref.make({ directory: AbsolutePath.make("/project") })
const sandboxRef = Location.Ref.make({ directory, workspaceID })

describe("SessionContext Code Mode API", () => {
  local.effect("reaches the server's API through opencode:// fetch on the local environment", () =>
    Effect.gen(function* () {
      expect(yield* run(localRef, 'return await (await fetch("opencode:///api/info")).text()')).toBe("api-ok")
    }),
  )

  // molly: even with the flag on, a script reaches only the routes of codemode/api-policy.ts, and the router is never
  // asked about the others.
  local.effect("refuses the trust gates, MCP, terminals, restore and other sessions' changes before the API is asked", () =>
    Effect.gen(function* () {
      reached.length = 0
      const routes = [
        ["POST", "/api/rpc/molly.extensions/list"],
        ["POST", "/api/rpc/molly.settings/set"],
        ["POST", "/api/rpc/molly.links/trust"],
        ["POST", "/api/session/current/command"],
        ["PUT", "/api/experimental/mcp/x"],
        ["POST", "/api/pty"],
        ["POST", "/api/experimental/session/current/terminal"],
        ["GET", "/api/experimental/persistent-pty/p1/snapshot"],
        ["POST", "/api/session/current/restore"],
        ["POST", "/api/session/ses_other/prompt"],
        ["GET", "/api/session/x/%2e%2e/%2e%2e/rpc/molly.extensions/list"],
      ]
      const code = `const out = []
        for (const [method, path] of ${JSON.stringify(routes)}) {
          try { await fetch("opencode://" + path, { method }); out.push("REACHED " + method + " " + path) }
          catch (error) { out.push("refused") }
        }
        return out.join("|")`
      const result = yield* run(localRef, code)
      expect(result).toBe(routes.map(() => "refused").join("|"))
      expect(reached).toEqual([])
      // And the routes it may use still work.
      expect(yield* run(localRef, 'return await (await fetch("opencode:///api/session/current/diff")).text()')).toBe("api-ok")
      expect(reached).toHaveLength(1)
      expect(reached[0]).toMatch(/^GET \/api\/session\/ses_[^/]+\/diff$/)
    }),
  )

  sandbox.effect("makes CodeModeApi unavailable in a wrk_ workspace environment", () =>
    Effect.gen(function* () {
      expect(
        yield* run(sandboxRef, 'try { await fetch("opencode:///api/info") } catch (error) { return error.message }'),
      ).toContain("opencode:// URLs are unavailable in this environment.")
    }),
  )
})

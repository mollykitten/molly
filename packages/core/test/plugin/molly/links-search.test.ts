import { describe, expect } from "bun:test"
import { mkdirSync, realpathSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Effect } from "effect"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Environment } from "@opencode/core/environment/index"
import { Location } from "@opencode/core/location"
import { LinksConfig } from "@opencode/core/plugin/molly/links-config"
import { Ripgrep } from "@opencode/core/ripgrep"
import { tempLocationLayer } from "../../fixture/location"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { testEffect } from "../../lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Ripgrep.node, Environment.node]), [Location.node.replace(tempLocationLayer)]),
)

// The read allowance is for the search root. A pattern with `..` in it must not widen what is searched beyond that root.
describe("searching a linked repo", () => {
  it.live("a glob or an include pattern with .. stays inside the linked root", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const base = realpathSync(tmp.path)
      const client = path.join(base, "client")
      const stranger = path.join(base, "stranger")
      for (const dir of [path.join(client, "src"), stranger]) mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(client, "src/api.ts"), "needle\n")
      writeFileSync(path.join(stranger, "secret.ts"), "needle\n")
      const environment = yield* Environment.Service
      const ripgrep = yield* Ripgrep.Service
      const found = (pattern: string) => ripgrep.glob({ environment, cwd: client, pattern, limit: 50 }).pipe(Effect.map((files) => files.map((file) => file.path as string)))
      expect(yield* found("**/*.ts")).toEqual(["src/api.ts"])
      for (const pattern of ["../stranger/*", "../stranger/**", "../../stranger/secret.ts", "**/../../stranger/secret.ts", `${stranger}/secret.ts`, "src/../../stranger/*"])
        expect(yield* found(pattern)).toEqual([])
    }),
  )

  it.effect("the directory a search starts in is settled before it is compared: .. in the path does not get out of the grant", () =>
    Effect.sync(() => {
      const client = { name: "client", written: "/a/client", path: "/a/client", state: "ok" as const }
      expect(LinksConfig.owner([client], "/a/client/../stranger/*")).toBeUndefined()
      expect(LinksConfig.owner([client], "/a/client/src/../src/*")?.name).toBe("client")
    }),
  )
})

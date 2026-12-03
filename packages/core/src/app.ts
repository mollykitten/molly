export * as App from "./app.js"

import { Context, Layer } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { MollyBrand } from "./plugin/molly/brand.js"

export interface Info {
  readonly name: string
  readonly version: string
  readonly channel: string
}

export class Service extends Context.Service<Service, Info>()("@opencode/App") {}

export function make(input: Partial<Info> = {}): Info {
  return {
    name: input.name ?? "opencode",
    version: input.version ?? "unknown",
    channel: input.channel ?? "unknown",
  }
}

export function useragent(app: Info) {
  // molly: `molly/<version>` for the packaged app's server, so providers and models.opencode.ai see Molly, not OpenCode.
  if (MollyBrand.active()) return `molly/${app.version}`
  return upstreamUseragent(app)
}

/** molly: what upstream sends. GitHub Copilot's sign-in and chat depend on it, so Copilot keeps it under Molly too. */
export function upstreamUseragent(app: Info) {
  return `opencode/${app.channel}/${app.version}/${app.name}`
}

export const layer = (input?: Partial<Info>) => Layer.succeed(Service, make(input))

export const configured = (input?: Partial<Info>) =>
  makeGlobalNode({ service: Service, layer: layer(input), deps: [] })

export const node = configured()

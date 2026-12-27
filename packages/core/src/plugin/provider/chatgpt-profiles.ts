export * as ChatGPTProfiles from "./chatgpt-profiles.js"

import path from "node:path"
import { TeamRoles } from "@molly/plugin-team/roles"
import { Effect, Option, Schema } from "effect"
import type { Credential } from "../../credential.js"
import type { RuntimeInfo } from "../../model.js"
import { MollyHome } from "../molly/home.js"
import { ModelsConfig } from "../molly/models-config.js"

export const file = () => path.join(MollyHome.routing(), "chatgpt.json")
export interface Selection {
  preferred: string | null
  credentials: Credential.Interface
  allows?: (id: Credential.ID, value: Credential.OAuth, model: RuntimeInfo) => Effect.Effect<boolean>
}
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)))

export function read(text = "") {
  const parsed = decode(text.trim() || "{}")
  if (Option.isNone(parsed)) throw new ModelsConfig.Invalid("Invalid ChatGPT role preferences.")
  return parsed.value
}

export function edit(text: string, role: string, id: string | null, profiles: readonly { id: string }[]) {
  if (!TeamRoles.byID(role)) throw new ModelsConfig.Invalid("Unknown role.")
  if (id !== null && !profiles.some((profile) => profile.id === id))
    throw new ModelsConfig.Invalid("This ChatGPT profile is no longer connected.")
  return JSON.stringify({ ...read(text), [role]: id ?? undefined }, null, 2) + "\n"
}

export function preferred(role: string) {
  if (!TeamRoles.byID(role)) return undefined
  return read(ModelsConfig.readText(file()))[role] ?? null
}

export function supported(value: Credential.Value | undefined): value is Credential.OAuth {
  return value?.type === "oauth" && ["chatgpt-browser", "chatgpt-token-sharing", "chatgpt-headless"].includes(value.methodID)
}

export function profiles(rows: readonly Credential.Info[]) {
  return rows.filter((row) => row.integrationID === "openai" && supported(row.value))
    .map((row) => ({ id: row.id, label: row.label }))
}

/** Snapshot only IDs, then resolve each at most once, just before its request. */
export function queue<E>(
  rows: readonly Credential.Info[],
  preferred: string | null,
  resolve: (entry: { id: Credential.ID; label: string }) => Effect.Effect<Credential.Value | undefined, E>,
) {
  const pending = profiles(rows).reverse().sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred))
  return Effect.gen(function* () {
    while (pending.length) {
      const value = yield* resolve(pending.shift()!)
      if (supported(value)) return value
    }
    return undefined
  })
}

export function decision(type: string, started: boolean, cancelled: boolean) {
  if (started || cancelled) return "stop"
  if (["provider.quota", "provider.chatgpt-limit", "provider.chatgpt-workspace-limit", "provider.auth", "provider.rate-limit"].includes(type))
    return "next"
  return "default"
}

export function overlay(model: RuntimeInfo, value: Credential.OAuth): RuntimeInfo {
  const sharing = value.methodID === "chatgpt-token-sharing"
  const account = value.metadata?.accountID
  const headers = Object.fromEntries(Object.entries(model.headers ?? {}).filter(([name]) =>
    !["authorization", "chatgpt-account-id", "originator", "x-codex-beta-features"].includes(name.toLowerCase()),
  ))
  if (!sharing) {
    headers.originator = "opencode"
    headers["x-codex-beta-features"] = "remote_compaction_v2"
    if (typeof account === "string") headers["chatgpt-account-id"] = account
  }
  return {
    ...model,
    headers,
    settings: {
      ...model.settings,
      baseURL: sharing ? "https://api.openai.com/v1" : "https://chatgpt.com/backend-api/codex",
      transport: "http",
      compaction: { type: "summary" },
      encoding: model.settings?.encoding ?? "zstd",
    },
    compatibility: { ...model.compatibility, supportsEffortUpdates: false },
  }
}

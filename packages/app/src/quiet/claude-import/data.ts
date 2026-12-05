import { createMemo } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettingsRpc } from "../settings/data"
import { whenAvailable } from "../settings/retry"
import { environmentsClient } from "../environments/client"
import { claudeImportClient, type ClaudeImportApi } from "./client"
import { createClaudeImportController } from "./controller"
import type { ClaudeImportDeps } from "./driver"
import type { ClaudeImportProps } from "./panel"

/**
 * What the import screen shows, read from and written to the server's `molly.claude-import` RPC (and the existing
 * `molly.environments` one for the presets tab). The calls are made only when the panel asks: it is mounted on demand,
 * so opening Settings reads nothing.
 */
export function createClaudeImportData(): Omit<ClaudeImportProps, "onClose" | "embedded" | "initialTab"> {
  const t = useLanguage().t
  const { ctx } = useSettingsRpc()

  const clients = createMemo(() => {
    const entry = ctx()

    if (!entry) return undefined

    // SAFETY: the real `rpc` is generic over the definition and answers each with its own client; `ClaudeImportApi` spells the two definitions it is called with out as overloads, which TypeScript does not match against a generic.
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- the generic-to-overloads gap is the whole reason for the cast
    const api = entry.sdk.api as unknown as ClaudeImportApi

    return { imports: claudeImportClient(api), environments: environmentsClient(entry.sdk.api) }
  })

  const need = () => {
    const found = clients()

    if (!found) throw new Error(t("quiet.settings.loading"))

    return found
  }

  const deps: ClaudeImportDeps = {
    // A server that has just started answers `rpc.unavailable` until its plugins are loaded.
    scan: () => whenAvailable(() => need().imports.scan()),
    apply: (choices) => need().imports.apply(choices),
    presets: () => whenAvailable(() => need().environments.presets()),
    importPresets: (keys) => need().environments.import(keys),
  }

  const controller = createClaudeImportController(deps)

  // Getters, so the panel reads the latest phase when it spreads this: one object, no remounting.
  return {
    get phase() {
      return controller.phase()
    },
    get presets() {
      return controller.presets()
    },
    actions: controller.actions,
  }
}

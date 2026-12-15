import { Show, type JSX } from "solid-js"
import { Composer } from "@/composer/composer"
import { ComposerDropzone } from "@/composer/dropzone"
import type { ComposerModel } from "@/composer/model"
import { useProviders } from "@/providers/catalog/providers"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useWorkspaceLocation } from "@/workspaces/location"
import { QuietNoModel } from "@/quiet/notice/no-model"
import { QuietHome, type QuietQuickAction } from "./home"

/** The start screen on real data: the real composer in the Quiet card, the place chip in its toolbar. */
export function QuietNewSession(props: {
  composer: ComposerModel
  /** The place chip (project, folder or worktree); rendered first in the composer's toolbar. */
  location: () => JSX.Element
  quickActions?: readonly QuietQuickAction[]
  /** Replaces the status line's parts (fixtures). */
  status?: readonly string[]
  /** Where the no-model card leads (Settings → Providers). Without it the card is not offered. */
  connectModel?: () => void
  /** Shows the no-model card whatever the providers say (fixtures). */
  noModel?: boolean
  /** A second notice above the composer: what the server asks before work starts on it. */
  notice?: JSX.Element
}) {
  const language = useLanguage()
  const platform = usePlatform()
  const sdk = useWorkspaceLocation()
  const providers = useProviders(() => sdk().directory)

  // The keyless OpenCode catalog is not something the user connected: with nothing else, no model is ready.
  const connected = () => providers.anyConnection() !== false || providers.paid().length > 0

  const models = () =>
    connected() ? providers.connected().reduce((total, provider) => total + Object.keys(provider.models).length, 0) : 0

  const status = () => [
    ...(platform.version ? [language.t("new-session.status.version", { version: platform.version })] : []),
    ...(providers.ready() && models() > 0 ? [language.plural("new-session.status.models", models())] : []),
  ]

  return (
    <>
      <ComposerDropzone
        active={props.composer.state.drag === "active"}
        input={props.composer.model.selection.current()?.capabilities.input}
      />
      <QuietHome
        notice={
          <>
            <Show when={props.connectModel && (props.noModel ?? (providers.anyConnection() === false && providers.paid().length === 0))}>
              <QuietNoModel onConnect={() => props.connectModel?.()} />
            </Show>
            {props.notice}
          </>
        }
        composer={<Composer model={props.composer} leadControl={<div class="q-lead">{props.location()}</div>} />}
        quickActions={props.quickActions ?? []}
        status={props.status ?? status()}
      />
    </>
  )
}

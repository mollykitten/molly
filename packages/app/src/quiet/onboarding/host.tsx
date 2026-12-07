import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from "solid-js"
import { prefersReducedMotion } from "@opencode/ui/motion"
import { useTheme } from "@opencode/ui/theme/context"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { windowDragEnabled } from "@/session/header/drag-area"
import { serverPagesConnection } from "@/settings/servers/machine"
import { SettingsServerDataScope } from "@/settings/server-scope"
import { useSettingsSurface } from "@/settings/surface"
import { useLayout } from "@/shell/state/layout"
import { createClaudeImportData } from "../claude-import/data"
import { openClaudeImport } from "../claude-import/open"
import { claudeImportClient, type ClaudeImportApi, type OnboardingState } from "../claude-import/client"
import { QuietClaudeImport } from "../claude-import/panel"
import { useSettingsRpc } from "../settings/data"
import { whenAnswered } from "../settings/retry"
import { EmptyState } from "@molly/quiet-kit"
import { QuietProviders } from "../settings/providers"
import { createFoldersStepData, createModelsStepData } from "./data"
import { initial, transition, type Event, type State } from "./machine"
import { QuietImportHint } from "./hint"
import { applyDefaultMode } from "./modes"
import { onboardingRequests } from "./open"
import { FoldersStep, ModelsStep } from "./steps"
import { hasBeenUsed, withoutOwnBlocks } from "./view"
import { QuietOnboarding } from "./wizard"

/** How long the setup takes to fade when it ends. */
const FADE_MS = 180

/** How long the first look waits for the window's layout before it asks anyway (the server's own `existing` answer still guards a returning person). */
const LAYOUT_PATIENCE_MS = 4000

function Status() {
  const t = useLanguage().t

  return (
    <EmptyState>{t("quiet.settings.loading")}</EmptyState>
  )
}

function ModelsInScope() {
  const data = createModelsStepData()

  return (
    <ModelsStep
      openrouter={data.ready() ? data.openrouter() : undefined}
      saving={data.savingKey}
      keyError={data.keyError}
      onSaveKey={data.saveKey}
      claude={data.ready() ? data.claude() : undefined}
      checking={data.checking}
      onCheck={data.check}
      keys={
        <Show when={data.ready()} fallback={<Status />}>
          <QuietProviders embedded {...data.providers()} view={withoutOwnBlocks(data.providers().view)} />
        </Show>
      }
    />
  )
}

/** The models step: Claude's sign-in and the providers list read the server's integrations, so they sit in its data scope. */
function ModelsBody() {
  const surface = useSettingsSurface()

  const reachable = createMemo(() => {
    const entry = surface.server()

    return entry && serverPagesConnection(entry.availability)
  })

  return (
    <Show
      when={reachable()}
      keyed
      fallback={<ModelsStep openrouter={undefined} saving={false} keyError={undefined} onSaveKey={async () => false} claude={undefined} checking={false} onCheck={() => {}} keys={<Status />} />}
    >
      {(server) => (
        <SettingsServerDataScope server={server}>
          <ModelsInScope />
        </SettingsServerDataScope>
      )}
    </Show>
  )
}

function FoldersBody() {
  const data = createFoldersStepData()

  return (
    <FoldersStep folders={data.folders} canAdd={data.canAdd} busy={data.busy} error={data.error} onAdd={data.add} />
  )
}

/** The import panel inside the last step: it reads Claude's files when it mounts, which is when that step is on screen. */
function ImportBody() {
  const data = createClaudeImportData()

  return <QuietClaudeImport {...data} embedded />
}

/**
 * The first-run setup on top of the app. It asks the server whether the setup was done (`molly.onboarding`) and opens only
 * when the answer is that it was not: an unreachable server, a server without the RPC or any other failure shows nothing,
 * so a window that cannot tell is never held up by it. Finishing and skipping both tell the server it is done. "Run setup
 * again" in About resets that on the server, and the setup opens without a reload.
 */
export function QuietOnboardingHost() {
  const platform = usePlatform()
  const theme = useTheme()
  const { ctx } = useSettingsRpc()
  const settings = useSettingsSurface()
  const layout = useLayout()
  const [shown, setShown] = createSignal(false)
  const [hint, setHint] = createSignal(false)
  const [closing, setClosing] = createSignal(false)
  const [state, setState] = createSignal<State>(initial(theme.colorScheme()))
  let timer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => clearTimeout(timer))

  const client = createMemo(() => {
    const entry = ctx()

    if (!entry) return undefined

    // SAFETY: the real `rpc` is generic over the definition and answers each with its own client; `ClaudeImportApi` spells the two definitions it is called with out as overloads, which TypeScript does not match against a generic.
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- the generic-to-overloads gap is the whole reason for the cast
    return claudeImportClient(entry.sdk.api as unknown as ClaudeImportApi)
  })

  const open = () => {
    clearTimeout(timer)
    setState(initial(theme.colorScheme()))
    setClosing(false)
    setShown(true)
  }

  const hide = () => {
    clearTimeout(timer)
    setShown(false)
    setClosing(false)
  }

  const apply = (answer: OnboardingState) => {
    if (answer.done) return shown() && !closing() ? hide() : undefined

    if (!shown()) open()
  }

  // The asks stop when the host goes away, and an ask for a change replaces the one still under way.
  let looking: AbortController | undefined

  onCleanup(() => looking?.abort())

  const look = (found: NonNullable<ReturnType<typeof client>>) => {
    looking?.abort()
    looking = new AbortController()
    whenAnswered(() => found.onboarding(), { signal: looking.signal }).then(apply, () => undefined)
  }

  // The first look of this window. A person who has used Molly before does not get the setup by itself: the server is told it is
  // done, and a card offers the one thing new to them (bringing their Claude Code setup over). Anything that asks later (a
  // reset from About, in this window or another) opens the setup whoever they are.
  //
  // On a fresh install the window and the server's background service start together, so the first calls fail in ways that are
  // not "rpc.unavailable" (a refused connection, a reset, a timeout). Giving up on the first failure, with the look marked as
  // taken, left the setup unopened until the window was reloaded: the look keeps asking until the server answers, and it is
  // marked as taken only by an answer. The asking is bounded (a minute) and stops with the host or when another server
  // context takes over: a server that stays silent for that long leaves the setup for the next start, and a later change the
  // server announces (`onOnboardingChanged`) asks again from scratch. The layout is waited for only a few seconds, so a layout
  // that never reports ready cannot hold the setup back either.
  let decided = false
  let firstAsk: AbortController | undefined
  let askedFor: NonNullable<ReturnType<typeof client>> | undefined
  const [patient, setPatient] = createSignal(false)

  onMount(() => {
    const wait = setTimeout(() => setPatient(true), LAYOUT_PATIENCE_MS)

    onCleanup(() => clearTimeout(wait))
  })

  onCleanup(() => firstAsk?.abort())

  const firstLook = (found: NonNullable<ReturnType<typeof client>>) => {
    firstAsk?.abort()
    firstAsk = new AbortController()
    whenAnswered(() => found.onboarding(), { signal: firstAsk.signal }).then(
      (answer) => {
        // Another server context took over while this one was asking, or an earlier answer already decided.
        if (decided || askedFor !== found) return

        decided = true

        if (answer.done || !hasBeenUsed({ projects: ctx()?.projects.used().length ?? 0, existing: answer.existing })) return apply(answer)

        void found.finishOnboarding().catch(() => undefined)
        setHint(true)
      },
      () => undefined,
    )
  }

  createEffect(
    on(client, (found) => {
      if (!found) return

      onCleanup(found.onOnboardingChanged(() => look(found)))
    }),
  )

  // The projects of the window are known once its layout is restored; asking sooner would take a person who has used Molly for a new one.
  createEffect(() => {
    const found = client()

    if (!found || decided || askedFor === found || !(layout.ready() || patient())) return

    askedFor = found
    firstLook(found)
  })

  createEffect(
    on(
      onboardingRequests,
      () => {
        const found = client()

        if (found) look(found)
      },
      { defer: true },
    ),
  )

  // Both ways out count as done. A server that does not answer leaves it for the next start.
  const end = (final: State) => {
    if (final.status === "finished" && !final.skipped.includes("permissions")) applyDefaultMode(final.mode)

    setClosing(true)
    void client()
      ?.finishOnboarding()
      .catch(() => undefined)
    timer = setTimeout(hide, prefersReducedMotion() ? 0 : FADE_MS)
  }

  const send = (event: Event) => {
    if (closing()) return

    const next = transition(state(), event)

    if (next === state()) return

    setState(next)

    // The theme applies as it is chosen, so the person sees what they picked.
    if (event.type === "theme") theme.setColorScheme(event.theme)

    if (next.status !== "running") end(next)
  }

  const importNow = () => {
    setHint(false)
    settings.open("extensions")
    openClaudeImport()
  }

  return (
    <>
      <Show when={hint() && !shown()}>
        <QuietImportHint scheme={theme.mode()} onImport={importNow} onDismiss={() => setHint(false)} />
      </Show>
      <Show when={shown()}>
        <QuietOnboarding
          state={state()}
          scheme={theme.mode()}
          send={send}
          closing={closing()}
          draggable={windowDragEnabled(platform)}
          models={() => <ModelsBody />}
          folders={() => <FoldersBody />}
          importer={() => <ImportBody />}
        />
      </Show>
    </>
  )
}

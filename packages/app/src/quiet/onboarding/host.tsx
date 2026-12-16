import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js"
import { prefersReducedMotion } from "@opencode/ui/motion"
import { useTheme } from "@opencode/ui/theme/context"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { windowDragEnabled } from "@/session/header/drag-area"
import { serverPagesConnection } from "@/settings/servers/machine"
import { SettingsServerDataScope } from "@/settings/server-scope"
import { useSettingsSurface } from "@/settings/surface"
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
import { createLearnApply } from "../settings/learning-data"
import { FoldersStep, ModelsStep, LearningStep } from "./steps"
import { createFirstLook } from "./first-look"
import { withoutOwnBlocks } from "./view"
import { QuietOnboarding } from "./wizard"

/** How long the setup takes to fade when it ends. */
const FADE_MS = 180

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
/** The setup's question about the learner; it writes the setting as it is answered, like the theme. */
function LearningBody() {
  const learning = createLearnApply()

  return <LearningStep apply={learning.apply()} error={learning.error()} onApply={learning.set} />
}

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
    // The card and the setup never stand together: the import is a step of the setup, so the card has no work left.
    setHint(false)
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
  // done, and a card offers the one thing new to them (bringing their Claude Code setup over). A person who has just installed it
  // gets the setup, whose last step is that import. Anything that asks later (a reset from About, in this window or another)
  // opens the setup whoever they are.
  //
  // The look needs the server's answer and nothing else: not the layout, not a timer. On a fresh install the window and the
  // server's background service start together, so the first calls fail in ways that are not "rpc.unavailable" (a refused
  // connection, a reset, a timeout); `whenAnswered` keeps asking until the server answers (bounded to a minute; after that the
  // look asks again with a growing pause while the window lives), and the look is taken by an answer only. A later change the server announces (`onOnboardingChanged`) asks again from scratch.
  createFirstLook({
    client,
    ask: (found, signal) => whenAnswered(() => found.onboarding(), { signal }),
    decide: (look, found, answer) => {
      if (look === "card") {
        // The person opened the setup from About while the answer was on its way: the setup stays, and the server is not
        // told it is done.
        if (shown()) return

        void found.finishOnboarding().catch(() => undefined)
        setHint(true)

        return
      }

      apply(answer)
    },
  })

  createEffect(
    on(client, (found) => {
      if (!found) return

      onCleanup(found.onOnboardingChanged(() => look(found)))
    }),
  )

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
          learning={() => <LearningBody />}
          importer={() => <ImportBody />}
        />
      </Show>
    </>
  )
}

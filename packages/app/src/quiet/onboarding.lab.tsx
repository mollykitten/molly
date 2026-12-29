import { createMemo, createSignal } from "solid-js"
import { useTheme } from "@opencode/ui/theme/context"
import { Bare } from "./fixture/frame"
import { QuietClaudeImport } from "./claude-import/panel"
import { createClaudeImportController } from "./claude-import/controller"
import { fakeDeps, ready } from "./claude-import/fixture"
import { QuietProviders } from "./settings/providers"
import { folders as sampleFolders, picked, providersView } from "./onboarding/fixture"
import { initial, STEPS, transition, type Event, type State, type Step } from "./onboarding/machine"
import { FoldersStep, LearningStep, ModelsStep } from "./onboarding/steps"
import { openRouterStatus, withoutOwnBlocks, type ClaudeStatus } from "./onboarding/view"
import { QuietOnboarding } from "./onboarding/wizard"

// The first-run setup on invented content: no server, the real screens. `?globals=theme:dark|light` picks the scheme. Every
// state is the live screen on a machine that starts on its step, so any of them can be clicked through.

export default {
  title: "Quiet/Onboarding",
  id: "quiet-onboarding",
  parameters: { layout: "fullscreen" },
}

function Page(props: { step: Step; claude?: ClaudeStatus; folders?: boolean; import?: boolean; openrouter?: boolean }) {
  const theme = useTheme()
  const index = STEPS.indexOf(props.step)

  // Walks the machine to its step the way a person would, so the progress shows where they have been.
  const start = Array.from({ length: index }).reduce<State>(
    (state) => transition(state, { type: "next" }),
    initial(theme.colorScheme()),
  )

  const [state, setState] = createSignal(start)
  const [claude, setClaude] = createSignal<ClaudeStatus>(props.claude ?? { type: "missing" })
  const [checking, setChecking] = createSignal(false)
  const [openrouter, setOpenrouter] = createSignal(props.openrouter ?? false)
  const [saving, setSaving] = createSignal(false)
  const [added, setAdded] = createSignal(props.folders === false ? [] : sampleFolders)

  const controller = createClaudeImportController(fakeDeps(), props.import ? { phase: ready() } : undefined)

  const send = (event: Event) => {
    const next = transition(state(), event)

    setState(next)

    if (event.type === "theme") theme.setColorScheme(event.theme)
  }

  // "Check again" finds the sign-in after a moment, as the server would once the person has run the command.
  const check = () => {
    setChecking(true)
    setTimeout(() => (setClaude({ type: "connected" }), setChecking(false)), 700)
  }

  // The server takes the key a moment after "Save key", and OpenRouter moves to the connected ones.
  const saveKey = async () => {
    setSaving(true)
    await new Promise((resolve) => setTimeout(resolve, 700))
    setOpenrouter(true)
    setSaving(false)

    return true
  }

  const view = createMemo(() => providersView(claude().type === "connected", openrouter()))

  return (
    <Bare>
      <QuietOnboarding
        state={state()}
        scheme={theme.mode()}
        send={send}
        models={() => (
          <ModelsStep
            openrouter={openRouterStatus(view())}
            saving={saving()}
            keyError={undefined}
            onSaveKey={saveKey}
            claude={claude()}
            checking={checking()}
            onCheck={check}
            keys={<QuietProviders embedded view={withoutOwnBlocks(view())} busy={undefined} error={undefined} actions={providerActions} />}
          />
        )}
        folders={() => (
          <FoldersStep
            folders={added()}
            canAdd
            busy={false}
            error={undefined}
            onAdd={() => setAdded((list) => (list.some((item) => item.key === picked.key) ? list : [...list, picked]))}
          />
        )}
        learning={() => <LearningStep apply="auto" onApply={() => undefined} />}
        importer={() => (
          <QuietClaudeImport phase={controller.phase()} presets={controller.presets()} actions={controller.actions} embedded />
        )}
      />
    </Bare>
  )
}

const providerActions = {
  connectKey: async () => true,
  connectExternal: async () => true,
  disconnect: async () => {},
  startSignIn: () => true,
  signInInput: () => {},
  cancelSignIn: () => {},
  closeWelcome: () => {},
  openLink: () => {},
  copy: async () => true,
}

/** The first screen: Molly, who made her, and the two ways on. */
export const OnboardingWelcome = {
  render: () => <Page step="welcome" />,
}

/** OpenRouter first, with its key field open; other providers below, then the Claude subscription as an option. */
export const OnboardingModels = {
  render: () => <Page step="models" />,
}

/** The key is saved: the block says OpenRouter is connected, and the table lists it. */
export const OnboardingModelsConnected = {
  render: () => <Page step="models" openrouter />,
}

/** The projects Molly already has, and a way to add folders without opening a session. */
export const OnboardingFolders = {
  render: () => <Page step="folders" />,
}

/** Five modes; Bypass asks before it is chosen. */
export const OnboardingPermissions = {
  render: () => <Page step="permissions" />,
}

/** System, Light or Dark, applied as it is chosen, with a sample of what it looks like. */
export const OnboardingTheme = {
  render: () => <Page step="theme" />,
}

/** The last step: Claude Code's CLAUDE.md, agents, skills and servers, read only now that it is on screen. */
export const OnboardingImport = {
  render: () => <Page step="import" import />,
}

/** From the first screen to Finish, every control live (the sign-in is found a moment after "Check again"). */
export const OnboardingInteractive = {
  render: () => <Page step="welcome" folders={false} />,
}

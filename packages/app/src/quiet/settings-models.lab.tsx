import { createSignal } from "solid-js"
import type { MollyModels } from "@opencode/schema/molly-models"
import {
  claudeApi,
  claudeSubscription,
  connectedModels,
  modelsNav,
  modelsView,
  modelsViewNoAdvisor,
  modelsViewSetup,
} from "./fixture/models"
import { Frame } from "./fixture/frame"
import { QuietModels } from "./settings/models"
import { noModelsActions, type ClaudeAgent, type ModelsActions } from "./settings/models-view"

// Settings → Models on sample content: no server, the real component. There is no artboard for this page, so the
// layout is measured against itself later: every block carries the `data-quiet` key the fidelity suite reads, and
// `?globals=theme:dark|light` picks the scheme, as for the other Settings pages.

export default {
  title: "Quiet/Settings Models",
  id: "quiet-settings-models",
  parameters: { layout: "fullscreen" },
}

const topbar = { type: "title", text: "Settings", suffix: "Models" } as const

const projects = [
  { key: "/Users/me/dev/acme-kit", name: "acme-kit" },
  { key: "/Users/me/dev/acme-core", name: "acme-core" },
]

function Page(props: {
  view: MollyModels.View
  claude: ClaudeAgent
  project?: boolean
  actions?: ModelsActions
  models?: typeof connectedModels
}) {
  return (
    <Frame screen="settings" page="models" topbar={topbar} nav={modelsNav}>
      <QuietModels
        view={props.view}
        models={props.models ?? connectedModels}
        claude={props.claude}
        projects={props.project === false ? [] : projects}
        project={props.project === false ? "" : projects[0]!.key}
        canOpen
        actions={props.actions ?? noModelsActions}
      />
    </Frame>
  )
}

/** Claude Agent signed in on the subscription, a project that lowers the day cap, a project profile file not approved yet. */
export const Models = {
  render: () => <Page view={modelsView} claude={claudeSubscription} />,
}

/** Claude Agent billed to an API key, the advisor with no model, an approved project profile file. */
export const ModelsApiKey = {
  render: () => (
    <Page
      view={{ ...modelsViewNoAdvisor, profiles: { ...modelsViewNoAdvisor.profiles, projectTrust: "trusted", projectCode: null } }}
      claude={claudeApi}
     
    />
  ),
}

/** Nothing connected, so no model to pick: the hint says so and leads to OpenRouter's key. It is gone once OpenRouter is connected. */
export const ModelsNoOpenRouter = {
  render: () => <Page view={modelsViewSetup("none")} models={[]} claude={{ connected: false, signedIn: false, billing: null }} />,
}

/** Another provider's models are connected: the hint speaks only of what one key adds. */
export const ModelsOtherProvider = {
  render: () => <Page view={modelsViewSetup("other")} claude={{ connected: false, signedIn: false, billing: null }} />,
}

/** Only Claude Agent connected: its models are mapped, but the defaults still wait for OpenRouter. */
export const ModelsClaudeOnly = {
  render: () => <Page view={modelsViewSetup("claude-agent")} claude={claudeSubscription} />,
}

/** A window with no project: no "This project" choice, no project column in the caps. */
export const ModelsNoProject = {
  render: () => (
    <Page
      view={{
        ...modelsView,
        directory: null,
        roles: modelsView.roles.map((role) => ({ ...role, project: null })),
        caps: modelsView.caps.map((cap) => ({ ...cap, project: null, effective: cap.global })),
        profiles: { ...modelsView.profiles, projectTrust: "absent", projectCode: null },
      }}
      claude={{ connected: false, signedIn: false, billing: null }}
      project={false}
    />
  ),
}

/** The page on a memory instead of a server: the pickers and the cap cells change it, as the server would answer. */
export const ModelsInteractive = {
  render: () => {
    const [view, setView] = createSignal<MollyModels.View>(modelsViewSetup("none"))
    const patch = (next: (current: MollyModels.View) => MollyModels.View) => setView(next(view()))

    const actions: ModelsActions = {
      // The Providers page is not in this story: connecting OpenRouter is taken as done, and the hint goes.
      connectOpenRouter: () => patch((current) => ({ ...current, setup: { provider: "openrouter", hint: null } })),
      setChatGPT: (role, id) =>
        patch((current) => ({
          ...current,
          roles: current.roles.map((item) => item.id === role ? { ...item, chatgpt: id } : item),
        })),
      setRole: (layer, role, model) =>
        patch((current) => ({
          ...current,
          roles: current.roles.map((item) => {
            if (item.id !== role) return item
            const next = { ...item, [layer]: model }
            const named = next.project ?? next.global

            return { ...next, model: named ?? item.model, source: named ? "config" : "default" }
          }),
        })),
      setSlot: (slot, model) =>
        patch((current) => ({
          ...current,
          slots: current.slots.map((item) =>
            item.slot === slot ? { ...item, override: model, effective: model ?? item.defaults[0] ?? null } : item,
          ),
        })),
      setRouting: (change) =>
        patch((current) => ({
          ...current,
          routing: {
            cheap: change.cheap === undefined ? current.routing.cheap : change.cheap,
            cheapEffective: change.cheap === undefined ? current.routing.cheapEffective : change.cheap,
            escalation: {
              ...current.routing.escalation,
              model: change.escalationModel === undefined ? current.routing.escalation.model : change.escalationModel,
              auto: change.auto ?? current.routing.escalation.auto,
            },
          },
        })),
      setCap: (layer, scope, amount) =>
        patch((current) => ({
          ...current,
          caps: current.caps.map((cap) => {
            if (cap.scope !== scope) return cap
            const next = { ...cap, [layer]: amount }
            const values = [next.global, next.project].filter((value): value is number => value !== null)

            return { ...next, effective: values.length > 0 ? Math.min(...values) : null }
          }),
        })),
      openFile: () => {},
      setProject: () => {},
    }

    return <Page view={view()} claude={claudeSubscription} actions={actions} />
  },
}

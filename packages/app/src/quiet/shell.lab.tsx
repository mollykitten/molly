import { createEffect, createSignal, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useTheme } from "@opencode/ui/theme/context"
import { createComposerEditor } from "@/composer/editor/interaction"
import type { ComposerPersistedState } from "@/composer/types"
import { DialogLabRuntime, LAB_DIRECTORY, LAB_PROJECTS, LAB_SERVER } from "@/lab/dialog-runtime"
import { NewSessionLocation } from "@/new-session/view"
import { QuietNewSession } from "@/new-session/quiet/screen"
import { createPromptProjectController } from "@/new-session/project/selector"
import { createNewSessionWorkspaceController } from "@/new-session/workspace/controller"
import { useLocal } from "@/providers/models/selection"
import { useLanguage } from "@/runtime/i18n/language"
import { useDirectoryPicker } from "@/workspaces/selection/picker"
import { LocationProvider } from "@/workspaces/location"
import { QuietShell } from "./shell/shell"
import { homeNav, homeQuickActions, homeStatus } from "./fixture/mockup"

// The Quiet shell on the mockups' sample content: no server, the real components. The fidelity suite measures these
// states (quiet-fidelity/), and `?globals=theme:dark|light` picks the scheme.

const projects = LAB_PROJECTS.map((project) => ({
  ...project,
  used: true,
  worktrees: project.sandboxes.map((directory) => ({ directory, strategy: "git" })),
}))

function Frame(props: { screen: "home"; children: any }) {
  const theme = useTheme()

  createEffect(() => theme.themeId() !== "quiet" && theme.setTheme("quiet"))

  return (
    <div style={{ display: "flex", "flex-direction": "column", height: "100vh", width: "100vw", overflow: "hidden" }}>
      <Show when={theme.themeId() === "quiet"}>
        <QuietShell
          theme={theme.mode()}
          screen={props.screen}
          topbar={{ type: "label", text: "molly" }}
          nav={homeNav}
          emulateWindow
        >
          {props.children}
        </QuietShell>
      </Show>
    </div>
  )
}

function HomeLab() {
  const language = useLanguage()
  const local = useLocal()
  const pickDirectory = useDirectoryPicker()
  const [directory, setDirectory] = createSignal(LAB_DIRECTORY)

  const [state, setState] = createStore<{ worktree?: string; agent: string }>({ worktree: "main", agent: "build" })

  const project = createPromptProjectController({
    controls: () => ({
      available: projects,
      directory: directory(),
      select: (next: string) => setDirectory(next),
      add: (title) =>
        pickDirectory({ server: LAB_SERVER, location: { directory: LAB_DIRECTORY }, title, onSelect: () => {} }),
    }),
  })

  const workspace = createNewSessionWorkspaceController({
    selectedWorktree: () => state.worktree,
    selectedBranch: () => undefined,
    setSelectedWorktree: (next) => setState({ worktree: next }),
    setSelectedBranch: () => {},
  })

  const draft = createStore<ComposerPersistedState>({ prompt: [], cursor: 0, context: { items: [] } })

  const editor = createComposerEditor({
    store: draft,
    commands: () => [],
    context: () => [],
    searchContextFiles: () => [],
    view: {
      placeholder: () => language.t("quiet.home.placeholder"),
      agent: {
        options: () => local.agent.list().map((agent) => ({ id: agent.name, label: agent.name })),
        current: () => state.agent,
        onSelect: (agent) => setState("agent", agent),
      },
      variant: {
        options: () => local.model.variant.list().map((id) => ({ id, label: id })),
        current: () => local.model.variant.current() ?? "default",
        onSelect: local.model.variant.set,
      },
      submit: { stopping: () => false, onStop() {}, onSubmit() {} },
    },
  })

  const composer = { ...editor, model: { selection: local.model, paid: true, loading: false } }

  return (
    <QuietNewSession
      composer={composer}
      location={() => (
        <Show when={project.selected()}>
          {(selected) => (
            <NewSessionLocation
              project={selected()}
              workspace={workspace}
              onDone={editor.restoreFocus}
              onboarding={false}
              onProjects={() => {}}
            />
          )}
        </Show>
      )}
      quickActions={homeQuickActions}
      status={homeStatus}
    />
  )
}

export default {
  title: "Quiet/Shell",
  id: "quiet-shell",
  parameters: { layout: "fullscreen" },
}

export const Home = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame screen="home">
          <HomeLab />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

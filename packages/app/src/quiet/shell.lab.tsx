import { createEffect, createSignal, Show, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { useTheme } from "@opencode/ui/theme/context"
import { Composer } from "@/composer/composer"
import { createComposerEditor } from "@/composer/editor/interaction"
import type { ComposerPersistedState } from "@/composer/types"
import { DialogLabRuntime, LAB_DIRECTORY, LAB_PROJECTS, LAB_SERVER } from "@/lab/dialog-runtime"
import { QuietNewSession } from "@/new-session/quiet/screen"
import { createPromptProjectController } from "@/new-session/project/selector"
import { createNewSessionWorkspaceController } from "@/new-session/workspace/controller"
import { NewSessionLocation } from "@/new-session/view"
import { useLocal } from "@/providers/models/selection"
import { useLanguage } from "@/runtime/i18n/language"
import { useDirectoryPicker } from "@/workspaces/selection/picker"
import { LocationProvider } from "@/workspaces/location"
import { homeNav, homeQuickActions, homeStatus, sessionNav } from "./fixture/mockup"
import { focusTurns, inspector, sessionProject, sessionTitle, workingTurns } from "./fixture/session"
import { QuietSessionBody } from "./session/body"
import { QuietInspector } from "./session/inspector"
import type { QuietNav, QuietScreen, QuietTopbarModel } from "./shell/model"
import { QuietShell } from "./shell/shell"

// The Quiet shell on the mockups' sample content: no server, the real components. The fidelity suite measures these
// states (quiet-fidelity/), and `?globals=theme:dark|light` picks the scheme.

const projects = LAB_PROJECTS.map((project) => ({
  ...project,
  used: true,
  worktrees: project.sandboxes.map((directory) => ({ directory, strategy: "git" })),
}))

function Frame(props: {
  screen: QuietScreen
  topbar: QuietTopbarModel
  nav: QuietNav
  aside?: JSX.Element
  children: JSX.Element
}) {
  const theme = useTheme()

  createEffect(() => theme.themeId() !== "quiet" && theme.setTheme("quiet"))

  return (
    <div style={{ display: "flex", "flex-direction": "column", height: "100vh", width: "100vw", overflow: "hidden" }}>
      <Show when={theme.themeId() === "quiet"}>
        <QuietShell
          theme={theme.mode()}
          screen={props.screen}
          topbar={props.topbar}
          nav={props.nav}
          aside={props.aside}
          emulateWindow
        >
          {props.children}
        </QuietShell>
      </Show>
    </div>
  )
}

function useLabComposer(placeholder: string) {
  const local = useLocal()
  const [state, setState] = createStore<{ agent: string }>({ agent: "build" })
  const draft = createStore<ComposerPersistedState>({ prompt: [], cursor: 0, context: { items: [] } })

  const editor = createComposerEditor({
    store: draft,
    commands: () => [],
    context: () => [],
    searchContextFiles: () => [],
    view: {
      placeholder: () => placeholder,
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

  return { ...editor, model: { selection: local.model, paid: true, loading: false } }
}

function HomeLab() {
  const language = useLanguage()
  const pickDirectory = useDirectoryPicker()
  const [directory, setDirectory] = createSignal(LAB_DIRECTORY)
  const [state, setState] = createStore<{ worktree?: string }>({ worktree: "main" })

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

  const composer = useLabComposer(language.t("quiet.home.placeholder"))

  return (
    <QuietNewSession
      composer={composer}
      location={() => (
        <Show when={project.selected()}>
          {(selected) => (
            <NewSessionLocation
              project={selected()}
              workspace={workspace}
              onDone={composer.restoreFocus}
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

function SessionLab(props: { focus: boolean }) {
  const language = useLanguage()
  const composer = useLabComposer(language.t("quiet.session.placeholder"))

  return (
    <QuietSessionBody
      turns={props.focus ? focusTurns : workingTurns}
      composer={<Composer model={composer} />}
      counter={props.focus ? undefined : "64k of 200k · $0.41"}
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
        <Frame screen="home" topbar={{ type: "label", text: "molly" }} nav={homeNav}>
          <HomeLab />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

export const Session = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "pending",
            mode: "chat",
            inspector: false,
          }}
          nav={sessionNav}
        >
          <SessionLab focus={false} />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

export const Inspector = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="focus"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "passed",
            mode: "chat",
            inspector: true,
          }}
          nav={{ type: "rail" }}
          aside={<QuietInspector model={inspector} label="Session inspector" />}
        >
          <SessionLab focus />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

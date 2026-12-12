import { createPromptProjectController } from "@/new-session/project/selector"
import { keepsFallback, keptWorktree, writeLastPlace } from "@/quiet/location/last-place"
import { useTabs, type DraftTab } from "@/shell/tabs/tabs"
import { useLayout } from "@/shell/state/layout"
import { useSearchParams } from "@solidjs/router"
import { createEffect, createMemo, createResource, createSignal, on, untrack } from "solid-js"
import { sameDirectory } from "@opencode/util/path"
import { MollyProjects } from "@opencode/schema/molly-projects"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { useLanguage } from "@/runtime/i18n/language"
import { useWorkspaceLocation } from "@/workspaces/location"
import { ServerSandboxNotice } from "@/quiet/sandbox-consent/server-notice"
import { modelOf, settingsOf, wantsWorktree } from "@/quiet/projects/picker"
import { markWorktreeApplied, removedFolders, toggleFolder, worktreeApplied } from "@/quiet/projects/draft"
import { projectsClient } from "@/quiet/projects/client"
import { announceMigration } from "@/quiet/projects/migration"
import { createComposerModel } from "@/composer/model"
import { useComposerCommands } from "@/composer/commands"
import { createNewSessionComposerAdapter, createNewSessionStartStore } from "./composer-adapter"
import { NewSessionView } from "./view"
import { failure } from "@/quiet/projects/deps"
import { createNewSessionWorkspaceController } from "./workspace/controller"
import { useNewSessionCommands } from "./commands"
import { createDraftMcpControls } from "./mcp"

/** The draft-only Session page. Submitting promotes the draft into a real Session. */
export default function NewSessionPage(props: { draftId: string }) {
  const [search, setSearch] = useSearchParams<{ draftId?: string; prompt?: string }>()
  const tabs = useTabs()
  const layout = useLayout()

  const draftTab = createMemo(() =>
    tabs.store.find((tab): tab is DraftTab => tab.type === "draft" && tab.draftID === search.draftId),
  )

  const workspace = createNewSessionWorkspaceController({
    selectedWorktree: () => draftTab()?.worktree,
    selectedBranch: () => draftTab()?.branch,
    setSelectedWorktree: (worktree) => {
      if (search.draftId) tabs.updateDraft(search.draftId, { worktree })
    },
    setSelectedBranch: (branch) => {
      if (search.draftId) tabs.updateDraft(search.draftId, { branch })
    },
  })

  const [newBranch, setNewBranch] = createSignal("")

  // The project settings, when the server answers for them (a server without them hides that part of the popover, nothing else).
  const serverSDK = useServerSDK()
  const folder = useWorkspaceLocation()
  const data = useData()
  const language = useLanguage()

  const [projects, { refetch: reloadProjects }] = createResource(
    () => folder().directory,
    (directory) =>
      serverSDK.api
        .rpc(MollyProjects.Definition)
        .list({}, { location: { directory } })
        .catch(() => undefined),
  )

  // Read only once it has answered: the start screen shows without the project part until then, never a Suspense blank.
  const list = () => (projects.state === "ready" || projects.state === "refreshing" ? projects.latest : undefined)

  const projectID = () => data.location.info({ directory: folder().directory })?.project.id

  const projectStart = () => {
    const current = list()
    const id = projectID()

    return current ? { settings: settingsOf(current, id), removed: id ? removedFolders(props.draftId, id) : [], prefix: current.branchPrefix } : undefined
  }

  createEffect(() => {
    const current = list()

    if (current) announceMigration(current, projectsClient(serverSDK.api, untrack(() => folder().directory)), language)
  })

  const start = tabs.state(tabs.draft(props.draftId), "new-session-start", createNewSessionStartStore)

  const mcp = createDraftMcpControls({
    draftID: props.draftId,
    worktree: workspace.selection.value,
    preparing: () => start.view().preparingMcp,
  })

  const composer = createNewSessionComposerAdapter({
    draftID: props.draftId,
    worktree: workspace.selection.value,
    root: workspace.project.root,
    branch: workspace.bar.branch,
    newBranch,
    project: projectStart,
    projectModel: () => {
      const current = list()

      return current ? modelOf(current, projectID()) : undefined
    },
    submitted: workspace.selection.remember,
    mcp,
    start,
  })

  const model = createComposerModel(composer.adapter)
  useComposerCommands({ model: composer.model })

  const project = createPromptProjectController({ controls: composer.project })

  // The project search key and "search projects" open the place popover: the folder is chosen there.
  const [placeAsked, setPlaceAsked] = createSignal(false)
  const openPlace = () => setPlaceAsked(true)

  // The project's worktree default goes on the draft once for each project it lands in: a new worktree when the settings
  // (or the defaults) ask for one, the folder itself otherwise. A worktree that exists (the last place's, or one picked)
  // stays, and so does whatever the person chooses afterwards.
  createEffect(() => {
    const id = projectID()
    const current = list()
    const tab = draftTab()

    if (!id || !current || !tab || !workspace.bar.visible()) return

    untrack(() => {
      if (worktreeApplied(props.draftId, id)) return
      markWorktreeApplied(props.draftId, id)
      const selected = tab.worktree

      if (selected && selected !== "main" && selected !== "create" && !sameDirectory(selected, tab.directory)) return

      if (wantsWorktree(current, id)) tabs.updateDraft(props.draftId, { worktree: "create", branch: settingsOf(current, id)?.branch })
      else if (selected === "create") tabs.updateDraft(props.draftId, { worktree: "main", branch: undefined })
    })
  })

  // The place this draft is in becomes the last place: `/` and New session open the next draft there. A draft the
  // fallback opened (the last place's server was not ready) keeps that place until the user moves it.
  createEffect(() => {
    const tab = draftTab()

    if (!tab) return
    const id = projectID()

    const place = {
      server: tab.server,
      directory: tab.directory,
      worktree: keptWorktree(workspace.selection.value()),
      projectID: id,
    }

    if (keepsFallback(props.draftId, place)) return
    writeLastPlace(place)
  })

  useNewSessionCommands({
    restoreFocus: model.restoreFocus,
    project: {
      empty: () => false,
      open: openPlace,
    },
    workspace: {
      enabled: workspace.bar.visible,
      cycle: workspace.selection.cycle,
    },
  })
  // Focus once the draft loads. restoreFocus reads the stored cursor, so tracking it here would reapply
  // a stale cursor a frame after every key-up and yank the caret from a key pressed in that frame.
  createEffect(
    on(composer.ready, (ready) => {
      if (!ready) return

      // Search projects opened this draft; the picker returns focus to the composer when it closes.
      if (layout.draft.projectSearch.take(props.draftId)) {
        openPlace()

        return
      }

      const selection = tabs.takeDraftSelection(props.draftId)

      if (selection) {
        model.restoreFocus(selection.start, selection.end)

        return
      }

      model.restoreFocus()
    }),
  )
  createEffect(() => {
    if (!composer.ready()) return
    untrack(() => {
      const text = search.prompt

      if (!text) return
      composer.adapter.state.set([{ type: "text", content: text, start: 0, end: text.length }], text.length)
      setSearch({ ...search, prompt: undefined })
    })
  })
  const ready = Promise.resolve()

  const [suspendUntilPromptReady] = createResource(
    () => composer.ready.promise ?? ready,
    (promise) => promise.then(() => true),
  )

  return (
    <div class="relative size-full overflow-hidden flex flex-col">
      {suspendUntilPromptReady()}
      <div class="flex-1 min-h-0 flex flex-col gap-2 px-[var(--shell-inline-inset,8px)] pb-[var(--shell-bottom-inset,8px)] pt-[var(--shell-top-inset,8px)]">
        <NewSessionView
          notice={<ServerSandboxNotice directory={folder().directory} />}
          composer={model}
          project={project}
          controls={composer.project}
          directory={() => folder().directory}
          workspace={workspace}
          openRequest={{ pending: placeAsked, take: () => setPlaceAsked(false) }}
          newBranch={newBranch}
          setNewBranch={setNewBranch}
          settings={{
            list,
            projectID,
            removed: () => {
              const id = projectID()

              return id ? removedFolders(props.draftId, id) : []
            },
            toggle: (path) => {
              const id = projectID()

              if (id) toggleFolder(props.draftId, id, path)
            },
            reload: () => void reloadProjects(),
            save: async (settings) => {
              const id = projectID()

              if (!id) return
              await serverSDK.api
                .rpc(MollyProjects.Definition)
                .save({ projectID: id, settings }, { location: { directory: folder().directory } })
                .catch((error: Parameters<typeof failure>[0]) => Promise.reject(new Error(failure(error))))
              await reloadProjects()
            },
          }}
        />
      </div>
    </div>
  )
}

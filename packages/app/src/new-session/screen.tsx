import { createPromptProjectController } from "@/new-session/project/selector"
import { keepsFallback, keptWorktree, writeLastPlace } from "@/quiet/location/last-place"
import { useTabs, type DraftTab } from "@/shell/tabs/tabs"
import { useLayout } from "@/shell/state/layout"
import { useSearchParams } from "@solidjs/router"
import { createEffect, createMemo, createResource, createSignal, on, untrack } from "solid-js"
import { MollyEnvironments } from "@opencode/schema/molly-environments"
import { useServerSDK } from "@/runtime/server/client"
import { useWorkspaceLocation } from "@/workspaces/location"
import { chosen, withoutWorktrees } from "@/quiet/environments/picker"
import { choiceOf, choose, skipsWorktrees, skipWorktrees } from "@/quiet/environments/choice"
import { createComposerModel } from "@/composer/model"
import { useComposerCommands } from "@/composer/commands"
import { createNewSessionComposerAdapter, createNewSessionStartStore } from "./composer-adapter"
import { NewSessionView } from "./view"
import { failure } from "@/quiet/environments/deps"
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

  // The saved environments, when the server answers for them (a server without them hides the picker, nothing else).
  const serverSDK = useServerSDK()
  const folder = useWorkspaceLocation()

  const [environments, { refetch: reloadEnvironments }] = createResource(
    () => folder().directory,
    (directory) =>
      serverSDK.api
        .rpc(MollyEnvironments.Definition)
        .list({}, { location: { directory } })
        .catch(() => undefined),
  )

  const environment = () => {
    const list = environments.latest
    const picked = chosen(list, choiceOf(props.draftId))
    const current = picked && skipsWorktrees(props.draftId) ? withoutWorktrees(picked) : picked

    return current && list ? { environment: current, prefix: list.branchPrefix } : undefined
  }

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
    environment,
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

  // The place this draft is in becomes the last place: `/` and New session open the next draft there. A draft the
  // fallback opened (the last place's server was not ready) keeps that place until the user moves it.
  createEffect(() => {
    const tab = draftTab()

    if (!tab) return
    const environment = choiceOf(props.draftId)

    const place = {
      server: tab.server,
      directory: tab.directory,
      worktree: keptWorktree(workspace.selection.value()),
      environment: environment === "local" ? undefined : environment,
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
          composer={model}
          project={project}
          controls={composer.project}
          directory={() => folder().directory}
          workspace={workspace}
          openRequest={{ pending: placeAsked, take: () => setPlaceAsked(false) }}
          newBranch={newBranch}
          setNewBranch={setNewBranch}
          environment={{
            list: () => environments.latest,
            selected: () => choiceOf(props.draftId),
            select: (id) => choose(props.draftId, id),
            withoutWorktrees: () => skipsWorktrees(props.draftId),
            setWithoutWorktrees: (skip) => skipWorktrees(props.draftId, skip),
            reload: () => void reloadEnvironments(),
            save: async (input) => {
              const saved = await serverSDK.api
                .rpc(MollyEnvironments.Definition)
                .save({ environment: input }, { location: { directory: folder().directory } })
                .catch((error: unknown) => Promise.reject(new Error(failure(error))))
              await reloadEnvironments()
              choose(props.draftId, saved.id)
            },
          }}
        />
      </div>
    </div>
  )
}

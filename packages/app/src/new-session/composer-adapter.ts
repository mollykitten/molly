import { startInProject, undoInProject } from "@/quiet/projects/deps"
import type { ProjectStart } from "@/new-session/machine"
import type { ProjectSettings } from "@/quiet/projects/client"
import { projectStart } from "@/quiet/projects/picker"
import { appliedModel, setAppliedModel, type AppliedModel } from "@/quiet/projects/draft"
import type { Started as ProjectStarted } from "@/quiet/projects/start"
import { Predicate } from "effect"
import { base64Encode } from "@opencode/util/encode"
import { Session } from "@opencode/schema/session"
import { createEffect, createMemo, createSignal, onCleanup, startTransition, untrack } from "solid-js"
import type { ComposerSession, NewSessionComposerAdapter } from "@/composer/adapter"
import { useComposerState } from "@/composer/persistence"
import { createComposerControls, createComposerModelSelection } from "@/composer/selection"
import { createComposerProjectControls } from "./project/controller"
import { useLanguage } from "@/runtime/i18n/language"
import { useLocal } from "@/providers/models/selection"
import { useData, useServer } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { useTabs } from "@/shell/tabs/tabs"
import { useWorkspaceLocation } from "@/workspaces/location"
import { createDraftPermissionMode, createPermissionControl } from "@/composer/permission"
import { carryBypass } from "@/composer/permission-mode"
import { createWorktreeOn } from "@/workspaces/create"
import { WORKTREES_KEY } from "@/new-session/workspace/plan"
import { showToast } from "@/shell/notifications/toast"
import { newBranchOf } from "./workspace/plan"
import type { DraftMcpControls } from "./mcp"
import {
  createNewSessionStartState,
  isNewSessionStartActive,
  transitionNewSessionStart,
  viewNewSessionStart,
  type NewSessionStartEffect,
  type NewSessionStartEvent,
  type NewSessionStartTransition,
} from "./machine"

// The phase each request runs in, which its timer ends.
const PHASES = { "worktree.create": "worktree", "mcp.prepare": "mcp", "session.create": "session" } as const

// Lives in the draft's tab memory, so an attempt outlives the draft screen that the pending tab replaces.
export function createNewSessionStartStore() {
  const [state, setState] = createSignal(createNewSessionStartState())
  // Only one attempt is active at a time, and one that has settled runs no further effects.
  let runner: { attempt: number; run: (effect: NewSessionStartEffect) => Promise<void> } | undefined

  const commit = (result: NewSessionStartTransition) => {
    setState(result.state)
    const current = runner

    if (!isNewSessionStartActive(result.state)) runner = undefined
    result.effects.forEach((effect) => {
      if (current?.attempt !== effect.attempt) return
      void Promise.try(() => current.run(effect)).catch((cause: unknown) => console.error("[new-session]", cause))
    })
  }

  const dispatch = (event: NewSessionStartEvent) => {
    const result = transitionNewSessionStart(untrack(state), event)

    if (result.state !== untrack(state)) commit(result)
  }

  onCleanup(() => dispatch({ type: "dispose" }))

  return {
    view: createMemo(() => viewNewSessionStart(state())),
    dispatch,
    // Opens the attempt's runner, which shows the pending tab, only when the machine accepts the start.
    start(
      event: Extract<NewSessionStartEvent, { type: "start" }>,
      open: (attempt: number) => (effect: NewSessionStartEffect) => Promise<void>,
    ) {
      const result = transitionNewSessionStart(untrack(state), event)

      if (!isNewSessionStartActive(result.state)) return false
      runner = { attempt: result.state.attempt, run: open(result.state.attempt) }
      commit(result)

      return true
    },
  }
}

export type NewSessionStartStore = ReturnType<typeof createNewSessionStartStore>

type Started = Awaited<ReturnType<NewSessionComposerAdapter["start"]>>

type SessionMetadata = {
  [WORKTREES_KEY]?: { directory: string; branch?: string }[]
}

/** The metadata a started session carries: the worktrees the start made, the only ones it may later offer to remove. */
function sessionMetadata(worktrees: readonly { directory: string; branch?: string }[] | undefined): { metadata?: SessionMetadata } {
  return worktrees?.length ? { metadata: { [WORKTREES_KEY]: worktrees.map((item) => ({ ...item })) } } : {}
}

const sameModel = (a: AppliedModel, b: AppliedModel) => a.providerID === b.providerID && a.modelID === b.modelID && (a.variant ?? null) === (b.variant ?? null)

export function createNewSessionComposerAdapter(props: {
  draftID: string
  worktree: () => string
  root: () => string
  branch: () => string | undefined
  /** The name the user typed for the new worktree's branch; without one it comes from the task. */
  newBranch?: () => string | undefined
  /** The settings of the draft's project and the extra folders the draft leaves out; absent before the server answers. */
  project?: () => { settings: ProjectSettings | undefined; removed: readonly string[]; prefix: string } | undefined
  /** The model and effort the draft's project starts with; absent before the server answers. */
  projectModel?: () => { model?: { providerID: string; id: string }; variant?: string } | undefined
  submitted: () => void
  mcp: DraftMcpControls
  start: NewSessionStartStore
}) {
  const prompt = useComposerState()
  const state = prompt.capture()
  const local = useLocal()
  const data = useData()
  const server = useServer()
  const serverSDK = useServerSDK()
  const tabs = useTabs()
  const language = useLanguage()
  const model = createComposerModelSelection({ agent: () => local.agent.current() })
  const controls = createComposerControls({ model })
  const folder = useWorkspaceLocation()

  // The mode the session starts in is held here until the session exists; the picker starts from the default in Settings.
  const draftKey = `draft:${props.draftID}`
  const draftMode = createDraftPermissionMode({ api: serverSDK.api, directory: () => folder().directory })

  // The project's model and effort go on the draft while the person has not chosen their own: the draft has no model, or
  // still has the one the project put there. Another project's settings then replace it; a choice of the person's stays.
  createEffect(() => {
    const wanted = props.projectModel?.()

    if (!wanted || !prompt.ready()) return

    untrack(() => {
      const current = prompt.model.current()
      const applied = appliedModel(props.draftID)

      if (current && !(applied && sameModel(current, applied))) return

      const next: AppliedModel | undefined = wanted.model
        ? { providerID: wanted.model.providerID, modelID: wanted.model.id, variant: wanted.variant }
        : undefined

      if (!next) {
        if (current) prompt.model.set(undefined)
        setAppliedModel(props.draftID, undefined)

        return
      }

      if (current && sameModel(current, next)) return
      prompt.model.set({ ...next })
      setAppliedModel(props.draftID, next)
    })
  })

  const adapter: NewSessionComposerAdapter = {
    kind: "new-session",
    state,
    ready: prompt.ready,
    controls,
    permission: createPermissionControl({ key: () => draftKey, current: draftMode.current, set: draftMode.set }),
    working: () => false,
    submitted: props.submitted,
    start(selection, submission, message) {
      const projectDirectory = props.root()
      const worktree = props.worktree()
      const directory = worktree === "main" ? projectDirectory : worktree
      const sessionID = Session.ID.create()
      const project = props.project?.()
      let madeInProject: ProjectStarted | undefined

      // The project's extra folders that the draft keeps: the start then makes their worktrees and binds them.
      const withFolders: ProjectStart | undefined =
        project &&
        projectStart({
          settings: project.settings,
          removed: project.removed,
          main: worktree === "create" ? { path: projectDirectory, worktree: true, base: props.branch() } : { path: directory, worktree: false },
          prefix: project.prefix,
          typed: props.newBranch?.(),
          task: message.text,
        })

      const settled = Promise.withResolvers<Started>()

      const accepted = props.start.start(
        {
          type: "start",
          sessionID,
          workspace: withFolders
            ? { type: "project", project: withFolders }
            : worktree === "create"
              ? { type: "new", projectDirectory, branch: props.branch(), newBranch: newBranchOf(props.newBranch?.(), message.text) }
              : { type: "existing", directory },
          mcp: props.mcp.capture(),
          toggling: !withFolders && worktree !== "create" && props.mcp.toggling(directory),
        },
        (attempt) => {
          const pending = tabs.prepareSession(
            props.draftID,
            { server: server.key, sessionId: sessionID },
            { message, selection, view: props.start.view },
          )

          // Aborted when the attempt ends: MCP preparation stops between steps and a late Session create is undone.
          const ended = new AbortController()
          let timer: ReturnType<typeof setTimeout> | undefined

          const end = () => {
            clearTimeout(timer)
            ended.abort()
          }

          return async (effect) => {
            // Settles before awaiting the tab, so a disposed attempt starts no request.
            // What a start with extra folders made is the session's only once the session is promoted; before that, an attempt
            // that ends (a failed create, a timeout, an abandoned draft) takes it back so no worktree or binding is left for a
            // session that never came to be.
            const undoProject = () => {
              const done = madeInProject
              madeInProject = undefined

              if (!done || !withFolders) return
              void undoInProject({ api: serverSDK.api, data, sessionID, start: withFolders, started: done }).then((left) => {
                if (left.length > 0) showToast({ variant: "error", title: language.t("quiet.projects.undo.failed"), description: left.join(", ") })
              })
            }

            if (effect.type === "attempt.abort") {
              end()
              undoProject()
              settled.resolve(undefined)

              return
            }

            if (effect.type === "session.promote") madeInProject = undefined

            if (effect.type === "tab.rollback") undoProject()

            if (effect.type === "tab.rollback" || effect.type === "session.promote") end()

            if (
              effect.type === "worktree.create" ||
              effect.type === "mcp.prepare" ||
              effect.type === "session.create"
            ) {
              const phase = PHASES[effect.type]

              clearTimeout(timer)
              timer = setTimeout(() => props.start.dispatch({ type: "timed-out", attempt, phase }), effect.timeoutMs)
            }

            await pending.ready

            // The worktree request is not aborted: cutting it off can stop the project's setup script midway. A
            // worktree it creates after the attempt ended stays, and shows up in the worktree list.
            if (effect.type === "worktree.create") {
              if (ended.signal.aborted) return

              if (effect.project) {
                props.start.dispatch(
                  await startInProject({ api: serverSDK.api, data, sessionID: effect.sessionID, start: effect.project }).then(
                    (done) => {
                      madeInProject = done

                      // The attempt ended (a timeout) while this was still being made: take it back at once.
                      if (ended.signal.aborted) undoProject()

                      return {
                        type: "worktree.created",
                        attempt,
                        directory: done.directory,
                        // Every worktree this start made, so the session can offer to take each back.
                        worktrees: done.folders.filter((folder) => folder.worktree).map((folder) => ({ directory: folder.directory, branch: folder.branch })),
                      } as const
                    },
                    (error) => ({ type: "worktree.failed", attempt, message: errorMessage(language, error) }) as const,
                  ),
                )

                return
              }

              props.start.dispatch(
                await createWorktreeOn({
                  api: serverSDK.api,
                  data,
                  directory: effect.projectDirectory,
                  project: data.location.info({ directory: effect.projectDirectory })?.project,
                  branch: effect.branch,
                  newBranch: effect.newBranch,
                }).then(
                  (made) =>
                    ({ type: "worktree.created", attempt, directory: made.directory, worktrees: [made] }) as const,
                  (error) => ({ type: "worktree.failed", attempt, message: errorMessage(language, error) }) as const,
                ),
              )

              return
            }

            if (effect.type === "mcp.prepare") {
              if (ended.signal.aborted) return
              props.start.dispatch(
                await props.mcp.prepare(effect.directory, effect.mcp, ended.signal).then(
                  (prepared) => ({ type: prepared ? "mcp.prepared" : "mcp.failed", attempt }) as const,
                  (error) => ({ type: "mcp.failed", attempt, message: errorMessage(language, error) }) as const,
                ),
              )

              return
            }

            if (effect.type === "session.create") {
              if (ended.signal.aborted) return
              props.start.dispatch(
                await data.session
                  .create({
                    id: effect.sessionID,
                    agent: selection.agent,
                    model: {
                      id: selection.model.modelID,
                      providerID: selection.model.providerID,
                      variant: selection.variant,
                    },
                    location: { directory: effect.directory },
                    ...sessionMetadata(effect.worktrees),
                  })
                  .request.then(
                    async () => {
                      // The attempt ended first, so the prompt was never sent and the Session is still empty.
                      if (ended.signal.aborted) {
                        void data.session.remove(effect.sessionID).catch(() => undefined)

                        return { type: "session.created", attempt } as const
                      }

                      // The choice made before the session existed becomes its mode, before the first prompt goes in.
                      carryBypass(draftKey, effect.sessionID)

                      // A session that could not be put in the mode the user chose does not get their first prompt: it would run
                      // in the default instead, which may be looser.
                      if (draftMode.current() !== undefined && !(await draftMode.apply(effect.sessionID, effect.directory))) {
                        void data.session.remove(effect.sessionID).catch(() => undefined)

                        return { type: "session.failed", attempt, message: language.t("composer.permission.applyFailed") } as const
                      }

                      return { type: "session.created", attempt } as const
                    },
                    (error) => ({ type: "session.failed", attempt, message: errorMessage(language, error) }) as const,
                  ),
              )

              return
            }

            if (effect.type === "session.promote") {
              const cleanupReady = startTransition(() => {
                local.session.promote(effect.directory, effect.sessionID, {
                  agent: selection.agent,
                  model: selection.model,
                  variant: selection.variant,
                  choices: model.remembered(),
                })
                submission.retarget(
                  prompt.capture(
                    { dir: base64Encode(effect.directory), id: effect.sessionID },
                    { server: server.key, scope: serverSDK.scope },
                  ),
                  { preserveDraft: true },
                )
              })

              settled.resolve({
                cleanupReady,
                complete: () => pending.complete(submission.target()),
                session: createdSession(effect.sessionID, effect.directory),
              })

              return
            }

            if (effect.type === "toast" || effect.type === "toast.timed-out") {
              showToast({
                variant: effect.title === "session.summary.mcp.prepareFailed" ? "error" : undefined,
                title: language.t(effect.title),
                description: effect.type === "toast" ? effect.message : language.t("session.new.timedOut"),
              })

              return
            }

            // A plain new worktree is kept as the draft's workspace; the ones a start with extra folders made were just taken back.
            const kept = withFolders ? undefined : effect.worktree

            if (kept) {
              data.project.invalidate()
              await data.project.sync().catch(() => undefined)
            }

            await pending.rollback(kept?.directory)

            if (kept) props.mcp.remember(kept.directory, kept.mcp)
            settled.resolve(undefined)
          }
        },
      )

      if (!accepted) return Promise.resolve(undefined)

      return settled.promise
    },
  }

  const createdSession = (id: Session.ID, directory: string): ComposerSession => ({
    id,
    directory,
    handoff: server.ctx.handoff.forSession(id),
    api: serverSDK.api.session,
    file: serverSDK.api.file,
    data,
    current: () => data.session.get(id),
    admitted: (messageID) => data.session.input.has(id, messageID) || !!data.session.message.get(id, messageID),
  })

  return {
    adapter,
    project: createComposerProjectControls({ draftId: props.draftID, worktree: props.worktree }),
    model,
    ready: prompt.ready,
  }
}

function errorMessage(language: ReturnType<typeof useLanguage>, cause: unknown) {
  if (Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message)) return cause.message

  if (
    Predicate.hasProperty(cause, "data") &&
    Predicate.hasProperty(cause.data, "message") &&
    Predicate.isString(cause.data.message) &&
    cause.data.message
  )
    return cause.data.message

  return language.t("common.requestFailed")
}

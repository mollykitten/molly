import { Predicate } from "effect"
import { createEffect, createMemo, createResource, onCleanup, Show, type Accessor, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import type { MountedSession, SessionScreen } from "@opencode/plugin/gui"
import { displayName } from "@opencode/ui/project-avatar"
import { PluginSlot } from "@/runtime/plugin/render"
import { useLanguage } from "@/runtime/i18n/language"
import { useData, useServer } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { createSessionInbox } from "@/shell/titlebar/inbox-model"
import { MollyEnvironments } from "@opencode/schema/molly-environments"
import { Sandbox } from "@opencode/plugin-molly-sandbox/rpc"
import { announcePermissionMode } from "@opencode/gui-plugins/inspector/permission-event"
import type { PermissionMode } from "@/composer/permission-mode"
import { sessionPlace } from "@/new-session/workspace/plan"
import { useTabs } from "@/shell/tabs/tabs"
import type { SessionModel } from "@/session/model"
import { quietApproval } from "../adapter/approval"
import { planModel, sessionPlan } from "../adapter/plan"
import { createSubsessionProposals } from "../adapter/proposals"
import { quietProposal } from "../adapter/proposals-map"
import { statusOf } from "../adapter/subsessions"
import { buildQuietTurns, type QuietTurnKey } from "../adapter/turns"
import { useQuietLayout, useQuietScreen, useQuietTopbar } from "../shell/layout"
import { QuietSessionBody } from "./body"
import "./real.css"
import type { QuietBlock } from "./model"

/** Where the plan keeps its open state among the groups the reader has opened (a group is keyed by its first tool call). */
const PLAN_KEY = "plan"

type Requests = {
  permissionRequest: () => Parameters<typeof quietApproval>[0]["request"] | undefined
  permissionResponding: () => boolean
  decide: (response: "once" | "always" | "reject", message?: string) => void
}

/**
 * The conversation of a session on real data, in the mockups' column: collapsed tool-call summaries, diff and shell
 * cards, the live permission request as an inline approval card, and the composer below. It publishes the top bar (title,
 * project, the header slot of the plugins, the inspector toggle) and the screen (the open inspector is the focus screen)
 * to the shell.
 */
export function QuietSessionPanel(props: {
  session: SessionModel
  view: Accessor<MountedSession>
  screen: SessionScreen
  requests: Requests
  /** The composer region of the session, docks and all. */
  composer: JSX.Element
  ready: Accessor<boolean>
  sideOpen: Accessor<boolean>
  toggleSide: () => void
}) {
  const language = useLanguage()
  const server = useServer()
  const tabs = useTabs()
  const quiet = useQuietLayout()
  const session = props.session

  // The count picks the singular or plural form: "1 action", "4 actions".
  const t = (key: QuietTurnKey, params?: Record<string, string | number>) => {
    if (key === "quiet.reply.waiting") return language.t(key, params)

    const count = params?.count

    return language.plural(key, Predicate.isNumber(count) ? count : 0, params)
  }

  // SAFETY: `quietApproval` passes only literal dictionary keys (`ui.permission.*`, `ui.approval.*`).
  const translate = (key: string, params?: Record<string, string | number>) =>
    language.t(key as Parameters<typeof language.t>[0], params)

  const [state, setState] = createStore<{ open: Record<string, boolean | undefined> }>({ open: {} })

  const expanded = createMemo(() => new Set(Object.entries(state.open).flatMap(([id, open]) => (open ? [id] : []))))

  const project = createMemo(() => {
    const info = session.data.info()

    return info ? server.ctx.projects.forSession(info) : undefined
  })

  // The sessions the brain suggested on its own wait under the last message until the user answers them.
  const proposals = createSubsessionProposals({
    sessionID: session.identity.sessionID,
    directory: session.workspace.directory,
    refreshOn: session.data.working,
    fallbackError: () => language.t("common.requestFailed"),
  })

  const proposalBlocks = createMemo<readonly QuietBlock[]>(() =>
    proposals.cards().map((card) => ({
      type: "proposal",
      model: quietProposal({ card, t: translate, start: proposals.start, dismiss: proposals.dismiss }),
    })),
  )

  // The worktree the session runs in, with the branch checked out there. Only this session's directory is read: the
  // branch of every worktree would boot each one on the server.
  const data = useData()

  const worktree = createMemo(() => {
    const info = session.data.info()
    const root = project()?.worktree

    return info
      ? { directory: info.location.directory, name: sessionPlace({ directory: info.location.directory, root }) }
      : undefined
  })

  createEffect(() => {
    const current = worktree()

    if (current?.name) void data.location.vcs.sync({ directory: current.directory }).catch(() => undefined)
  })

  const place = createMemo(() => {
    const current = worktree()

    if (!current?.name) return undefined

    return { name: current.name, branch: data.location.vcs.info({ directory: current.directory })?.branch.current }
  })

  // The extra folders of a session that runs in an environment (the server records them for the sandbox).
  const serverSDK = useServerSDK()

  const [bound] = createResource(
    () => {
      const info = session.data.info()

      return info ? { id: info.id, directory: info.location.directory } : undefined
    },
    (key) =>
      serverSDK.api
        .rpc(MollyEnvironments.Definition)
        .folders({ sessionID: key.id }, { location: { directory: key.directory } })
        .then((result) => result.folders)
        .catch((): readonly string[] => []),
  )

  // The plan card's approvals put the session in a mode through the sandbox plugin's RPC, as the picker does, and announce it
  // so the picker and the header's badge follow at once. A refusal throws: the card then answers nothing.
  const setMode = async (mode: PermissionMode) => {
    const sessionID = session.identity.sessionID()

    if (!sessionID) throw new Error("No session")

    const result = await serverSDK.api
      .rpc(Sandbox.Definition)
      .setPermissionMode({ sessionID, mode }, { location: { directory: session.workspace.directory() } })

    announcePermissionMode(sessionID, result.permissionMode)
  }
  // The plan sits under the last message, first among the blocks that wait there: what the agent is doing comes before
  // what it asks of the user. A step that a sub-session does shows that session's live state.
  const inbox = createSessionInbox()

  const plan = createMemo(() =>
    planModel({
      plan: sessionPlan({
        messages: session.history.messages(),
        session: session.data.info(),
        boundary: session.data.revertMessageID(),
      }),
      open: !!state.open[PLAN_KEY],
      onToggle: () => setState("open", PLAN_KEY, (open) => !open),
      // A sub-session's state reads as it does in the sidebar.
      t: (key, params) =>
        language.t(
          // SAFETY: both prefixes are literal dictionary keys (`quiet.plan.*`, `quiet.subsessions.status.*`).
          (key.startsWith("child.")
            ? `quiet.subsessions.status.${key.slice("child.".length)}`
            : `quiet.plan.${key}`) as Parameters<typeof language.t>[0],
          params,
        ),
      childStatus: (sessionID) => {
        const entry = inbox.entries().find((item) => item.session.id === sessionID)

        return entry ? statusOf(entry.status) : undefined
      },
    }),
  )

  const planBlocks = createMemo<readonly QuietBlock[]>(() => {
    const model = plan()

    return model ? [{ type: "plan", model }] : []
  })

  const tail = createMemo<readonly QuietBlock[]>(() => {
    const request = props.requests.permissionRequest()

    if (request) {
      return [
        ...planBlocks(),
        ...proposalBlocks(),
        {
          type: "approval",
          model: quietApproval({
            request,
            t: translate,
            decide: props.requests.decide,
            setMode,
            responding: props.requests.permissionResponding(),
          }),
        },
      ]
    }

    const last = session.history.messages().at(-1)

    if (!session.data.working() && last?.type === "assistant")
      return [...planBlocks(), ...proposalBlocks(), { type: "waiting", label: language.t("quiet.reply.waiting") }]

    return [...planBlocks(), ...proposalBlocks()]
  })

  // A note names a session of this server, written by the plugin (only it sets the note's source), and the session page
  // loads it by id: the window need not hold it already, which the sidebar's list does not guarantee.
  const openSession = (sessionID: string) => () => tabs.select(tabs.addSessionTab({ server: server.key, sessionId: sessionID }))

  const turns = createMemo(() =>
    buildQuietTurns({
      messages: session.history.messages(),
      expanded: expanded(),
      onToggle: (id) => setState("open", id, (open) => !open),
      tail: tail(),
      working: session.data.working(),
      sessions: {
        label: language.t("quiet.subsessions.fromSession"),
        openLabel: language.t("quiet.subsessions.open"),
        open: openSession,
      },
      t,
    }),
  )

  useQuietScreen(() => (props.sideOpen() ? "focus" : "session"))

  useQuietTopbar(() => ({
    type: "session",
    title: session.data.info()?.title?.trim() || "",
    project: project() ? displayName(project()!) : "",
    place: place(),
    folders: bound.latest?.length
      ? { count: bound.latest.length, names: bound.latest.map((path) => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1)).join(", ") }
      : undefined,
    sandbox: false,
    checks: "none",
    mode: "chat",
    inspector: props.sideOpen(),
    status: (
      <PluginSlot
        at="session.header"
        input={{ session: props.view(), screen: props.screen, active: true, compact: false }}
      />
    ),
    onMode: (mode) => mode === "kanban" && quiet?.setBoard(true),
    onInspector: props.toggleSide,
  }))

  // Follow the conversation while the reader is at its end. A reply's markdown renders after the turns change and grows as
  // it does (a code block, a table), so this watches the column's size, which every change to the conversation moves, and
  // not the turns. While the reader is at the end the end stays in view; once they scroll up, nothing pulls them back. The
  // flag is the reader's position before the column grew: measured after, a tall block would look like scrolling up.
  // Set up when the scroller exists: the body mounts once the session is ready.
  const follow = (element: HTMLDivElement) => {
    const column = element.querySelector("[data-quiet='column']")

    if (!column || typeof ResizeObserver === "undefined") return
    let following = true

    const atEnd = () => element.scrollHeight - element.scrollTop - element.clientHeight < 120
    const track = () => (following = atEnd())
    const observer = new ResizeObserver(() => following && element.scrollTo({ top: element.scrollHeight }))

    element.addEventListener("scroll", track, { passive: true })
    observer.observe(column)
    onCleanup(() => {
      element.removeEventListener("scroll", track)
      observer.disconnect()
    })
  }

  return (
    <Show when={props.ready()}>
      <QuietSessionBody turns={turns()} composer={props.composer} scrollRef={follow} />
    </Show>
  )
}

import { Predicate } from "effect"
import { createEffect, createMemo, on, onCleanup, Show, type Accessor, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import type { MountedSession, SessionScreen } from "@opencode/plugin/gui"
import { displayName } from "@opencode/ui/project-avatar"
import { PluginSlot } from "@/runtime/plugin/render"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import type { SessionModel } from "@/session/model"
import { quietApproval } from "../adapter/approval"
import { buildQuietTurns, type QuietTurnKey } from "../adapter/turns"
import { useQuietLayout, useQuietScreen, useQuietTopbar } from "../shell/layout"
import { QuietSessionBody } from "./body"
import "./real.css"
import type { QuietBlock } from "./model"

type Requests = {
  permissionRequest: () => Parameters<typeof quietApproval>[0]["request"] | undefined
  permissionResponding: () => boolean
  decide: (response: "once" | "always" | "reject") => void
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

  const tail = createMemo<readonly QuietBlock[]>(() => {
    const request = props.requests.permissionRequest()

    if (request) {
      return [
        {
          type: "approval",
          model: quietApproval({
            request,
            t: translate,
            decide: props.requests.decide,
          }),
        },
      ]
    }

    const last = session.history.messages().at(-1)

    if (!session.data.working() && last?.type === "assistant") return [{ type: "waiting", label: language.t("quiet.reply.waiting") }]

    return []
  })

  const turns = createMemo(() =>
    buildQuietTurns({
      messages: session.history.messages(),
      expanded: expanded(),
      onToggle: (id) => setState("open", id, (open) => !open),
      tail: tail(),
      working: session.data.working(),
      t,
    }),
  )

  useQuietScreen(() => (props.sideOpen() ? "focus" : "session"))

  useQuietTopbar(() => ({
    type: "session",
    title: session.data.info()?.title?.trim() || "",
    project: project() ? displayName(project()!) : "",
    sandbox: false,
    checks: "none",
    mode: "chat",
    inspector: props.sideOpen(),
    status: <PluginSlot at="session.header" input={{ session: props.view(), screen: props.screen, active: true, compact: false }} />,
    onMode: (mode) => mode === "kanban" && quiet?.setBoard(true),
    onInspector: props.toggleSide,
  }))

  // Follow the conversation while the reader is at its end.
  let scroller: HTMLDivElement | undefined

  const nearEnd = () => !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120

  createEffect(
    on(turns, () => {
      if (!nearEnd()) return
      requestAnimationFrame(() => scroller?.scrollTo({ top: scroller.scrollHeight }))
    }),
  )

  // A reply's markdown renders after the turns change, and grows as it does (a code block, a table), so the end moves
  // later than the effect above looks. While the reader is at the end, the end stays in view as the column grows; once
  // they scroll up, it does not pull them back. Set up when the scroller exists: the body mounts once the session is ready.
  const follow = (element: HTMLDivElement) => {
    scroller = element

    const column = element.firstElementChild

    if (!column || typeof ResizeObserver === "undefined") return
    let following = true
    const track = () => (following = nearEnd())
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

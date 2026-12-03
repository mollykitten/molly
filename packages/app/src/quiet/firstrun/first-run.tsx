import { Predicate } from "effect"
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { uuid } from "@opencode/util/uuid"
import { useProjectStart } from "@/home/projects/start"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useServers } from "@/runtime/server/registry"
import { directoryPickerKind } from "@/workspaces/selection/policy"
import { useDirectoryPicker } from "@/workspaces/selection/picker"
import { QuietNotice, type QuietNoticeAction } from "../notice/notice"
import {
  INITIAL_FIRST_RUN,
  selectCanClone,
  transitionFirstRun,
  type FirstRunEffect,
  type FirstRunEvent,
  type FirstRunState,
} from "./machine"

/** What the first-run screen shows and does, so the real screen and the Lab states run the same markup. */
export type FirstRunModel = {
  state: FirstRunState
  /** `loading` while the projects are still being looked up, `reconnect` while the server is not reachable. */
  door: "ready" | "loading" | "reconnect"
  /** Whether this build can clone (the desktop app can). */
  canClone: boolean
  open(): void
  openClone(): void
  closeClone(): void
  setUrl(url: string): void
  chooseParent(): void
  submit(): void
}

/**
 * The first start, with no project yet: Molly's Quiet home with two ways in. Replaces upstream's onboarding page.
 */
export function QuietFirstRunView(props: { model: FirstRunModel }) {
  const language = useLanguage()
  const model = () => props.model

  const form = () => {
    const state = model().state

    return state.status === "form" || state.status === "cloning" ? state : undefined
  }

  const error = () => {
    const state = model().state

    return state.status === "form" ? state.error : undefined
  }

  return (
    <Show
      when={form()}
      fallback={
        <QuietNotice
          state="first-run"
          tone="info"
          large
          title={language.t("quiet.firstrun.title")}
          body={language.t("quiet.firstrun.body")}
          actions={chooseActions(model(), language.t)}
        />
      }
    >
      {(state) => (
        <QuietNotice
          state="clone"
          tone="info"
          title={language.t("quiet.clone.title")}
          body={language.t("quiet.clone.body")}
          actions={formActions(model(), language.t)}
        >
          <form
            class="q-notice-form"
            data-quiet="cloneForm"
            onSubmit={(event) => {
              event.preventDefault()
              model().submit()
            }}
          >
            <label>
              {language.t("quiet.clone.address")}
              <input
                ref={(input) => onMount(() => input.focus())}
                type="text"
                inputmode="url"
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                placeholder={language.t("quiet.clone.placeholder")}
                value={state().url}
                disabled={state().status === "cloning"}
                onInput={(event) => model().setUrl(event.currentTarget.value)}
              />
            </label>
            <div class="q-notice-form-row">
              <span>{language.t("quiet.clone.into")}</span>
              <code>{state().parent ?? language.t("quiet.clone.noFolder")}</code>
              <button type="button" disabled={state().status === "cloning"} onClick={() => model().chooseParent()}>
                {language.t("quiet.clone.choose")}
              </button>
            </div>
            <Show when={error()}>
              {(message) => (
                <div class="q-notice-error" role="alert">
                  {message()}
                </div>
              )}
            </Show>
          </form>
        </QuietNotice>
      )}
    </Show>
  )
}

function chooseActions(model: FirstRunModel, t: ReturnType<typeof useLanguage>["t"]): QuietNoticeAction[] {
  const labels = {
    loading: "quiet.firstrun.loading",
    reconnect: "quiet.firstrun.reconnect",
    ready: "quiet.firstrun.open",
  } as const

  const primary: QuietNoticeAction = {
    label: t(labels[model.door]),
    kind: "primary",
    disabled: model.door === "loading",
    onSelect: () => model.open(),
  }

  return [
    primary,
    ...(model.canClone && model.door === "ready"
      ? [{ label: t("quiet.firstrun.clone"), onSelect: () => model.openClone() }]
      : []),
  ]
}

function formActions(model: FirstRunModel, t: ReturnType<typeof useLanguage>["t"]): QuietNoticeAction[] {
  const cloning = model.state.status === "cloning"

  return [
    {
      label: t(cloning ? "quiet.clone.busy" : "quiet.clone.submit"),
      kind: "primary",
      disabled: cloning || !selectCanClone(model.state),
      onSelect: () => model.submit(),
    },
    { label: t("quiet.clone.back"), kind: "text", disabled: cloning, onSelect: () => model.closeClone() },
  ]
}

/** The first-run screen on real data. */
export function QuietFirstRun() {
  const platform = usePlatform()
  const servers = useServers()
  const start = useProjectStart()
  const pick = useDirectoryPicker()
  const language = useLanguage()
  const [state, setState] = createSignal(INITIAL_FIRST_RUN)
  let attempts = 0

  onCleanup(() => dispatch({ type: "disposed" }))

  const dispatch = (event: FirstRunEvent) => {
    const next = transitionFirstRun(state(), event)

    if (next.state !== state()) setState(next.state)
    next.effects.forEach(run)
  }

  function run(effect: FirstRunEffect) {
    if (effect.type === "project.open") return void start.add(effect.directory)

    const attempt = effect.attempt

    void Promise.try(() => platform.cloneRepository?.({ url: effect.url, parent: effect.parent }))
      .then((directory) =>
        directory
          ? dispatch({ type: "clone.succeeded", attempt, directory })
          : dispatch({ type: "clone.failed", attempt, message: language.t("quiet.clone.unavailable") }),
      )
      .catch((cause) => dispatch({ type: "clone.failed", attempt, message: cloneMessage(cause, effect.parent) }))
  }

  // The desktop app throws an Error carrying the failure's `code` (and `folder` or `detail`); the words are ours.
  const cloneMessage = (cause: unknown, parent: string) => {
    const code = Predicate.hasProperty(cause, "code") ? cause.code : undefined
    const folder = Predicate.hasProperty(cause, "folder") ? String(cause.folder) : ""
    const detail = Predicate.hasProperty(cause, "detail") ? String(cause.detail) : ""

    if (code === "invalid-url") return language.t("quiet.clone.error.invalidUrl")

    if (code === "invalid-parent") return language.t("quiet.clone.error.invalidParent")

    if (code === "exists") return language.t("quiet.clone.error.exists", { folder, parent })

    if (code === "git-missing") return language.t("quiet.clone.error.gitMissing")

    if (code === "timeout") return language.t("quiet.clone.error.timeout")

    if (code === "failed" && detail) return language.t("quiet.clone.error.failed", { detail })

    return language.t("quiet.clone.error.unknown")
  }

  const door = () => {
    const type = start.target().type

    if (type === "loading" || type === "reconnect") return type

    return "ready"
  }

  return (
    <QuietFirstRunView
      model={{
        get state() {
          return state()
        },
        get door() {
          return door()
        },
        // The clone runs on this computer, so its folder has to be chosen on this computer: the local server only.
        get canClone() {
          const conn = start.target().connection

          return (
            !!platform.cloneRepository &&
            !!conn &&
            directoryPickerKind(platform.platform, conn, servers.ownUrl()) === "native"
          )
        },
        open: () => void start.start(uuid()),
        openClone: () => dispatch({ type: "clone.opened" }),
        closeClone: () => dispatch({ type: "form.closed" }),
        setUrl: (url) => dispatch({ type: "url.changed", url }),
        chooseParent: () => {
          const conn = start.target().connection

          if (!conn) return
          pick({
            server: conn,
            title: language.t("quiet.clone.choose"),
            onSelect(result) {
              const parent = Array.isArray(result) ? result[0] : result

              if (parent) dispatch({ type: "parent.chosen", parent })
            },
          })
        },
        submit: () => dispatch({ type: "clone.submitted", attempt: ++attempts }),
      }}
    />
  )
}

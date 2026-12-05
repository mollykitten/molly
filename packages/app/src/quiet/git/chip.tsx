import { createEffect, createSignal, For, on, onCleanup, Show, type JSX } from "solid-js"
import { Portal } from "solid-js/web"
import { MollyGit } from "@opencode/schema/molly-git"
import { useLanguage } from "@/runtime/i18n/language"
import { BranchIcon } from "../location/icons"
import type { GitState } from "./state"
import { available, chipOf, live, type Part, type QuietPr, type Tone } from "./view"
import "./git.css"

/** The pull-request mark: two nodes and a line, on the 24 grid of the other Quiet marks. */
export function PrIcon(props: { size?: number }): JSX.Element {
  const size = () => props.size ?? 14

  return (
    <svg aria-hidden="true" width={size()} height={size()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="6.5" cy="5.5" r="2.2" />
      <circle cx="6.5" cy="18.5" r="2.2" />
      <circle cx="17.5" cy="18.5" r="2.2" />
      <path d="M6.5 7.7v8.6" />
      <path d="M17.5 16.3V10a3 3 0 0 0-3-3H11" />
      <path d="m13 4-2.5 3L13 10" />
    </svg>
  )
}

function Dot(props: { tone: Tone }) {
  return <span class="q-git-dot" data-tone={props.tone} aria-hidden="true" />
}

const METHODS: readonly MollyGit.MergeMethod[] = ["squash", "merge", "rebase"]

const CHECK_TONE: Record<MollyGit.CheckState, Tone> = { pass: "ok", fail: "bad", pending: "warn", skipped: "muted", cancelled: "muted" }

/**
 * The branch of the session and, when it has a pull request, a chip with its number, state, CI and whether it merges. A click
 * opens the popover: the checks with their links, the reviews and comments, the actions that fit (Fix CI, Address comments,
 * Resolve conflicts, Merge behind a confirmation), the Auto-fix switch, and unlinking. Without a pull request the popover
 * offers Commit, Create PR and linking one by number or link. Nothing here merges on its own: Merge asks, and the server
 * checks the pull request again before it runs.
 */
export function GitHeader(props: {
  sessionID: string
  git: GitState
  /** The branch checked out in the session's folder, once known. */
  branch: () => string | undefined
  /** The worktree the session runs in, when it runs in one. */
  place: () => string | undefined
  /** Raised by the next-step box's Merge button: opens the popover on the confirmation. */
  mergeRequest: () => number
  openExternal: (url: string) => void
}) {
  const language = useLanguage()
  // SAFETY: every key below is a literal `quiet.git.*` key of the dictionary, or built from a closed set of states.
  const t = (key: string, params?: Record<string, string | number>) => language.t(key as Parameters<typeof language.t>[0], params)

  const pr = () => props.git.pr(props.sessionID)
  const [open, setOpen] = createSignal(false)
  const [confirming, setConfirming] = createSignal(false)
  const [method, setMethod] = createSignal<MollyGit.MergeMethod>("squash")
  const [busy, setBusy] = createSignal<"merge" | "link" | undefined>()
  // The pull request and commit the confirmation was opened on: what Merge sends, so a commit pushed meanwhile is refused.
  const [seen, setSeen] = createSignal<{ url: string; headSha: string } | undefined>()

  const confirm = () => {
    const current = pr()

    if (!current) return
    setSeen({ url: current.url, headSha: current.headSha })
    setConfirming(true)
  }

  const [problem, setProblem] = createSignal<string | undefined>()
  const [target, setTarget] = createSignal("")
  const [rect, setRect] = createSignal({ left: 0, top: 0 })
  let trigger: HTMLButtonElement | undefined
  let pop: HTMLDivElement | undefined
  let root: HTMLSpanElement | undefined

  const place = () => {
    const box = trigger?.getBoundingClientRect()

    if (box) setRect({ left: Math.max(12, Math.min(box.left, window.innerWidth - 392)), top: box.bottom + 8 })
  }

  const inside = (node: EventTarget | null) => node instanceof Node && (!!root?.contains(node) || !!pop?.contains(node))

  const close = () => {
    setOpen(false)
    setConfirming(false)
    setProblem(undefined)
  }

  createEffect(() => {
    if (!open()) return
    const away = (event: PointerEvent) => !inside(event.target) && close()

    place()
    document.addEventListener("pointerdown", away)
    // On the document, not the popover: what had focus (the Link button) may be gone by the time Escape is pressed.
    document.addEventListener("keydown", keydown, true)
    window.addEventListener("resize", place)
    onCleanup(() => {
      document.removeEventListener("pointerdown", away)
      document.removeEventListener("keydown", keydown, true)
      window.removeEventListener("resize", place)
    })
  })

  function keydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !open()) return
    event.preventDefault()
    event.stopPropagation()

    if (confirming()) return setConfirming(false)
    close()
    trigger?.focus()
  }

  // The box's Merge button: the confirmation, in the popover, never a merge by itself.
  createEffect(
    on(
      props.mergeRequest,
      () => {
        if (!pr()) return
        place()
        setOpen(true)
        confirm()
      },
      { defer: true },
    ),
  )

  // Looking at the pull request when its popover opens: the chip may be a minute old.
  createEffect(on(open, (now) => now && pr() && void props.git.refresh(props.sessionID), { defer: true }))

  const act = (action: Exclude<MollyGit.Action, "merge">) => {
    close()
    void props.git.run(props.sessionID, action)
  }

  const merge = async () => {
    const confirmed = seen()

    if (!confirmed) return
    setBusy("merge")
    setProblem(undefined)

    try {
      await props.git.merge(props.sessionID, method(), confirmed)
      close()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
      setConfirming(false)
    } finally {
      setBusy(undefined)
    }
  }

  const link = async (event: Event) => {
    event.preventDefault()

    if (busy() || target().trim() === "") return
    setBusy("link")
    setProblem(undefined)

    try {
      await props.git.bind(props.sessionID, target())
      setTarget("")
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(undefined)
    }
  }

  const toggle = () => {
    if (open()) return close()
    place()
    setOpen(true)
  }

  const label = (action: MollyGit.Action) => t(`quiet.git.action.${action}`)

  return (
    <Show when={props.branch() || pr()}>
      <span class="q-git" ref={root} data-quiet="git">
        <button
          ref={trigger}
          type="button"
          class="q-git-trigger"
          data-quiet="gitTrigger"
          data-state={pr()?.state}
          aria-haspopup="dialog"
          aria-expanded={open()}
          aria-label={pr() ? t("quiet.git.chip", { number: pr()!.number, state: t(`quiet.git.state.${pr()!.state}`) }) : t("quiet.git.branch", { name: props.branch() ?? "" })}
          onClick={toggle}
        >
          <Show when={props.branch()}>
            <BranchIcon size={12} />
            <span
              class="q-mono q-ellipsis q-git-branch"
              data-quiet={props.place() ? "headerPlace" : undefined}
              title={props.place() ? t("quiet.session.worktree", { name: props.place()! }) : undefined}
            >
              {props.branch()}
            </span>
          </Show>
          <Show when={pr()}>
            {(current) => (
              <>
                <Show when={props.branch()}>
                  <span class="q-git-sep" aria-hidden="true" />
                </Show>
                <ChipBody pr={current()} t={t} />
              </>
            )}
          </Show>
        </button>
        <Show when={open()}>
          <Portal mount={trigger?.closest<HTMLElement>(".q-root") ?? document.body}>
            <div
              ref={pop}
              class="q-git-pop"
              role="dialog"
              tabindex="-1"
              aria-label={t("quiet.git.popover")}
              data-quiet="gitPopover"
              style={{ left: `${rect().left}px`, top: `${rect().top}px` }}
            >
              <Show
                when={pr()}
                fallback={
                  <>
                    <header class="q-git-head">
                      <span class="q-git-title">
                        <BranchIcon size={14} /> <span class="q-mono q-ellipsis">{props.branch()}</span>
                      </span>
                    </header>
                    <div class="q-git-actions">
                      <button type="button" class="q-btn q-btn--outline q-git-btn" data-quiet="gitCommit" onClick={() => act("commit")}>
                        {label("commit")}
                      </button>
                      <button type="button" class="q-btn q-btn--outline q-git-btn" data-quiet="gitCreatePr" onClick={() => act("create_pr")}>
                        {label("create_pr")}
                      </button>
                    </div>
                    <form class="q-git-link" onSubmit={link}>
                      <label class="q-git-label" for="q-git-target">
                        {t("quiet.git.link.title")}
                      </label>
                      <div class="q-git-row">
                        <input
                          id="q-git-target"
                          class="q-git-input q-mono"
                          data-quiet="gitTarget"
                          autocomplete="off"
                          spellcheck={false}
                          placeholder={t("quiet.git.link.placeholder")}
                          value={target()}
                          onInput={(event) => setTarget(event.currentTarget.value)}
                        />
                        <button type="submit" class="q-btn q-btn--outline q-git-btn" data-quiet="gitLink" disabled={busy() === "link" || target().trim() === ""}>
                          {busy() === "link" ? t("quiet.git.link.busy") : t("quiet.git.link.button")}
                        </button>
                      </div>
                      <p class="q-git-hint">{t("quiet.git.link.hint")}</p>
                    </form>
                  </>
                }
              >
                {(current) => (
                  <Details
                    pr={current()}
                    sessionID={props.sessionID}
                    git={props.git}
                    t={t}
                    method={method()}
                    setMethod={setMethod}
                    confirming={confirming()}
                    confirm={confirm}
                    setConfirming={setConfirming}
                    busy={busy() === "merge"}
                    onMerge={() => void merge()}
                    onAct={act}
                    openExternal={props.openExternal}
                    close={close}
                    label={label}
                  />
                )}
              </Show>
              <Show when={problem()}>
                {(message) => (
                  <p class="q-git-problem" role="alert" data-quiet="gitProblem">
                    {message()}
                  </p>
                )}
              </Show>
            </div>
          </Portal>
        </Show>
      </span>
    </Show>
  )
}

function Tag(props: { part: Part; kind: string }) {
  return (
    <span class="q-git-tag" data-tone={props.part.tone} data-kind={props.kind}>
      <Dot tone={props.part.tone} />
      {props.part.text}
    </span>
  )
}

function ChipBody(props: { pr: QuietPr; t: (key: string, params?: Record<string, string | number>) => string }) {
  const chip = () => chipOf(props.pr, (key, params) => props.t(key, params))

  return (
    <>
      <PrIcon size={13} />
      <span class="q-mono">{chip().label}</span>
      <Tag part={chip().state} kind="state" />
      <Show when={chip().ci}>{(ci) => <Tag part={ci()} kind="ci" />}</Show>
      <Show when={chip().merge}>{(merge) => <Tag part={merge()} kind="merge" />}</Show>
    </>
  )
}

function Details(props: {
  pr: QuietPr
  sessionID: string
  git: GitState
  t: (key: string, params?: Record<string, string | number>) => string
  method: MollyGit.MergeMethod
  setMethod: (method: MollyGit.MergeMethod) => void
  confirming: boolean
  setConfirming: (value: boolean) => void
  confirm: () => void
  busy: boolean
  onMerge: () => void
  onAct: (action: Exclude<MollyGit.Action, "merge">) => void
  openExternal: (url: string) => void
  close: () => void
  label: (action: MollyGit.Action) => string
}) {
  const actions = () => [...available(props.pr)].filter((action) => action !== "commit" && action !== "create_pr")
  const chip = () => chipOf(props.pr, (key, params) => props.t(key, params))
  const tone = (state: MollyGit.CheckState): Tone => CHECK_TONE[state]
  const host = () => (props.pr.host === "gitlab" ? "quiet.git.open.gitlab" : "quiet.git.open.github")

  return (
    <>
      <header class="q-git-head">
        <span class="q-git-title">
          <PrIcon size={14} />
          <span class="q-mono">#{props.pr.number}</span>
          <Tag part={chip().state} kind="state" />
          <Show when={chip().ci}>{(ci) => <Tag part={ci()} kind="ci" />}</Show>
          <Show when={chip().merge}>{(merge) => <Tag part={merge()} kind="merge" />}</Show>
        </span>
      </header>
      <Show when={props.pr.title}>
        <p class="q-git-pr-title" data-quiet="gitPrTitle">
          {props.pr.title}
        </p>
      </Show>
      <Show when={props.pr.head}>
        <p class="q-git-branches q-mono">
          {props.pr.head} → {props.pr.base}
        </p>
      </Show>
      <Show when={props.pr.error}>
        <p class="q-git-problem" role="status" data-quiet="gitLookError">
          {props.pr.error}
        </p>
      </Show>

      <Show
        when={props.confirming}
        fallback={
          <>
            <Show when={actions().length > 0}>
              <div class="q-git-actions" data-quiet="gitActions">
                <For each={actions()}>
                  {(action) => (
                    <button
                      type="button"
                      class="q-btn q-git-btn"
                      classList={{ "q-btn--primary": action === "fix_ci" || action === "merge", "q-btn--outline": action !== "fix_ci" && action !== "merge" }}
                      data-quiet={`git-${action}`}
                      onClick={() => (action === "merge" ? props.confirm() : props.onAct(action))}
                    >
                      {props.label(action)}
                    </button>
                  )}
                </For>
              </div>
            </Show>

            <section class="q-git-section" aria-label={props.t("quiet.git.checks")}>
              <h3 class="q-git-label">{props.t("quiet.git.checks")}</h3>
              <ul class="q-git-list" data-quiet="gitChecks">
                <For each={props.pr.checks} fallback={<li class="q-git-hint">{props.t("quiet.git.checks.none")}</li>}>
                  {(check) => (
                    <li class="q-git-check">
                      <Dot tone={tone(check.state)} />
                      <span class="q-ellipsis" title={check.name}>
                        {check.name}
                      </span>
                      <span class="q-git-state">{props.t(`quiet.git.checks.state.${check.state}`)}</span>
                      <Show when={check.link}>
                        <button type="button" class="q-git-open" onClick={() => props.openExternal(check.link)}>
                          {props.t("quiet.git.checks.open")}
                        </button>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </section>

            <Show when={props.pr.remarks.length > 0 || props.pr.review}>
              <section class="q-git-section" aria-label={props.t("quiet.git.reviews")}>
                <h3 class="q-git-label">{props.t("quiet.git.reviews")}</h3>
                <ul class="q-git-list" data-quiet="gitRemarks">
                  <For each={props.pr.remarks}>
                    {(remark) => (
                      <li class="q-git-remark">
                        <span class="q-git-who">
                          {remark.author}
                          <Show when={remark.verdict}>
                            {(verdict) => (
                              <span class="q-git-state" data-verdict={verdict()}>
                                {" · "}
                                {props.t(`quiet.git.reviews.${verdict() === "changes_requested" ? "changes" : verdict()}`)}
                              </span>
                            )}
                          </Show>
                        </span>
                        {/* What a person wrote: shown as text and nothing else. */}
                        <Show when={remark.text}>
                          <span class="q-git-said">{remark.text}</span>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </section>
            </Show>

            <Show when={live(props.pr)}>
              <label class="q-git-switch" data-quiet="gitAutoFix">
                <span class="q-git-switch-text">
                  <span class="q-git-switch-title">{props.t("quiet.git.autofix.title")}</span>
                  <span class="q-git-hint">{props.t("quiet.git.autofix.hint")}</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  class="q-git-toggle"
                  aria-checked={props.pr.autoFix}
                  aria-label={props.t("quiet.git.autofix.title")}
                  data-quiet="gitAutoFixSwitch"
                  onClick={() => void props.git.setAutoFix(props.sessionID, !props.pr.autoFix).catch(() => undefined)}
                />
              </label>
            </Show>

            <footer class="q-git-foot">
              <button type="button" class="q-git-open" onClick={() => props.openExternal(props.pr.url)}>
                {props.t(host())}
              </button>
              <span class="q-grow" />
              <button type="button" class="q-git-open" data-quiet="gitRefresh" onClick={() => void props.git.refresh(props.sessionID)}>
                {props.t("quiet.git.refresh")}
              </button>
              <button type="button" class="q-git-open" data-quiet="gitUnlink" onClick={() => void props.git.unbind(props.sessionID).then(props.close, () => undefined)}>
                {props.t("quiet.git.unlink")}
              </button>
            </footer>
          </>
        }
      >
        <section class="q-git-confirm" role="group" aria-label={props.t("quiet.git.merge.confirm.title", { number: props.pr.number, base: props.pr.base })} data-quiet="gitMergeConfirm">
          <h3 class="q-git-confirm-title">{props.t("quiet.git.merge.confirm.title", { number: props.pr.number, base: props.pr.base })}</h3>
          <p class="q-git-hint">{props.t("quiet.git.merge.confirm.hint", { base: props.pr.base })}</p>
          <div role="radiogroup" class="q-git-methods">
            <For each={METHODS}>
              {(item) => (
                <button type="button" role="radio" class="q-git-method" aria-checked={props.method === item} onClick={() => props.setMethod(item)}>
                  {props.t(`quiet.git.merge.method.${item}`)}
                </button>
              )}
            </For>
          </div>
          <div class="q-git-actions">
            <button type="button" class="q-btn q-btn--primary q-git-btn" data-quiet="gitMergeConfirmButton" disabled={props.busy} onClick={() => props.onMerge()}>
              {props.busy ? props.t("quiet.git.merge.confirm.busy") : props.t("quiet.git.merge.confirm.button")}
            </button>
            <button type="button" class="q-btn q-btn--ghost q-git-btn" disabled={props.busy} onClick={() => props.setConfirming(false)}>
              {props.t("quiet.git.merge.cancel")}
            </button>
          </div>
        </section>
      </Show>
    </>
  )
}

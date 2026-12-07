import { createEffect, createSignal, For, on, Show, type JSX } from "solid-js"
import { MollyGit } from "@opencode/schema/molly-git"
import { useLanguage } from "@/runtime/i18n/language"
import { Button, Chip, ChoiceList, Confirm, Inline, LinkButton, List, Mono, Notice, Popover, StatusDot, Stack, Text, TextField, Toggle, type StatusTone } from "@molly/quiet-kit"
import { BranchIcon } from "../location/icons"
import type { GitState } from "./state"
import { available, chipOf, live, wording, type Part, type QuietPr, type Tone } from "./view"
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

/**
 * The GitLab mark: the fox's head, drawn as a plain outline on the same 24 grid and stroke as the pull-request mark, so the two
 * sit alike in the chip. Two ears, a pointed chin.
 */
export function GitlabIcon(props: { size?: number }): JSX.Element {
  const size = () => props.size ?? 14

  return (
    <svg aria-hidden="true" width={size()} height={size()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 21.2 3.2 14.6 2 10.6 5 3.4 8 10.4h8l3-7 3 7.2-1.2 4z" />
    </svg>
  )
}

/** The mark of the forge a change lives on: the pull-request graph for GitHub, the fox for GitLab. */
export function ForgeMark(props: { host: MollyGit.Host; size?: number }): JSX.Element {
  return MollyGit.terms(props.host).icon === "fox" ? <GitlabIcon size={props.size} /> : <PrIcon size={props.size} />
}

/** A tone of the pull request as the kit's status dot knows it. */
const DOT: Record<Tone, StatusTone> = { ok: "ok", warn: "warn", bad: "failed", muted: "muted", accent: "accent" }

function Dot(props: { tone: Tone }) {
  return <StatusDot tone={DOT[props.tone]} size={7} />
}

/** What the header and the details of a pull request call on the state: a look, an action, a link, a merge, the Auto-fix switch. */
export type GitControls = Pick<GitState, "pr" | "refresh" | "merge" | "bind" | "unbind" | "setAutoFix" | "detect" | "find"> & {
  /** Sends the action's message; the header never reads what the send returns. */
  run: (...params: Parameters<GitState["run"]>) => void
}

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
  git: GitControls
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

    // The project may allow fewer ways than the three: the choice starts on one it allows.
    if (!current.mergeMethods.includes(method())) setMethod(current.mergeMethods[0] ?? "merge")
    setConfirming(true)
  }

  const [problem, setProblem] = createSignal<string | undefined>()
  const [target, setTarget] = createSignal("")

  const close = () => {
    setOpen(false)
    setConfirming(false)
    setProblem(undefined)
  }

  // The box's Merge button: the confirmation, in the popover, never a merge by itself.
  createEffect(
    on(
      props.mergeRequest,
      () => {
        if (!pr()) return
        setOpen(true)
        confirm()
      },
      { defer: true },
    ),
  )

  // Looking at the pull request when its popover opens: the chip may be a minute old.
  createEffect(on(open, (now) => now && pr() && void props.git.refresh(props.sessionID), { defer: true }))

  // Before a pull request exists the words come from the folder's remote: what it is and, where molly may ask on its own, the one that
  // is already open for this branch. A failed look leaves GitHub's words, as before.
  const [remoteForge, setRemoteForge] = createSignal<MollyGit.Host | undefined>()
  const [found, setFound] = createSignal<MollyGit.Ref | undefined>()
  const free = () => remoteForge() ?? "github"

  createEffect(
    on(
      open,
      (now) => {
        const branch = props.branch()

        if (!now || pr() || !branch) return
        void props.git.detect(props.sessionID).then((remote) => setRemoteForge(remote?.host), () => undefined)
        void props.git.find(props.sessionID, branch).then(
          (ref) => {
            setFound(ref)

            if (ref && target() === "") setTarget(ref.url)
          },
          () => undefined,
        )
      },
      { defer: true },
    ),
  )

  const act = (action: Exclude<MollyGit.Action, "merge">) => {
    close()
    void props.git.run(props.sessionID, action, remoteForge())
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

  const label = (action: MollyGit.Action) => t(wording(`quiet.git.action.${action}`, free()))

  return (
    <Show when={props.branch() || pr()}>
      <span class="q-git" data-quiet="git">
        {/* Hung from the chip in the Quiet root, so the top bar cannot clip it. A press elsewhere closes it; Escape closes the
            confirmation first, then the popover (the kit's layers). */}
        <Popover
          open={open()}
          onClose={close}
          anchor="trigger"
          align="start"
          surface="panel"
          width={380}
          role="dialog"
          label={t("quiet.git.popover")}
          quiet="gitPopover"
          trigger={
            <Chip
              quiet="gitTrigger"
              haspopup="dialog"
              expanded={open()}
              icon={props.branch() ? <BranchIcon size={12} /> : undefined}
              aria-label={pr() ? t(wording("quiet.git.chip", pr()!.host), { mark: pr()!.mark, state: t(wording(`quiet.git.state.${pr()!.state}`, pr()!.host)) }) : t("quiet.git.branch", { name: props.branch() ?? "" })}
              onClick={() => (open() ? close() : setOpen(true))}
            >
              <Show when={props.branch()}>
                <Mono
                  clip
                  class="q-git-branch"
                  quiet={props.place() ? "headerPlace" : undefined}
                  title={props.place() ? t("quiet.session.worktree", { name: props.place()! }) : undefined}
                >
                  {props.branch()}
                </Mono>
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
            </Chip>
          }
        >
          <Stack gap={3}>
            <Show
              when={pr()}
              fallback={
                <>
                  <Inline gap={2}>
                    <BranchIcon size={14} />
                    <Mono clip>{props.branch()}</Mono>
                  </Inline>
                  <Inline gap={2} wrap>
                    <Button quiet="gitCommit" onClick={() => act("commit")}>
                      {label("commit")}
                    </Button>
                    <Button quiet="gitCreatePr" onClick={() => act("create_pr")}>
                      {label("create_pr")}
                    </Button>
                  </Inline>
                  <form onSubmit={link}>
                    <Stack gap={2}>
                      <Text as="div" size="caption" tone="muted">
                        {t(wording("quiet.git.link.title", free()))}
                      </Text>
                      <Show when={found()}>
                        {(ref) => (
                          <Text as="p" size="caption" tone="muted">
                            {t("quiet.git.link.found", { mark: MollyGit.markOf(ref().host, ref().number) })}
                          </Text>
                        )}
                      </Show>
                      <Inline gap={2}>
                        <TextField
                          label={t(wording("quiet.git.link.title", free()))}
                          placeholder={t("quiet.git.link.placeholder")}
                          mono
                          width="fill"
                          quiet="gitTarget"
                          value={target()}
                          onInput={setTarget}
                        />
                        <Button type="submit" quiet="gitLink" disabled={busy() === "link" || target().trim() === ""}>
                          {busy() === "link" ? t("quiet.git.link.busy") : t("quiet.git.link.button")}
                        </Button>
                      </Inline>
                      <Text as="p" size="caption" tone="muted">
                        {t("quiet.git.link.hint")}
                      </Text>
                    </Stack>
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
                <Notice variant="filled" tone="danger" role="alert" quiet="gitProblem">
                  {message()}
                </Notice>
              )}
            </Show>
          </Stack>
        </Popover>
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
      <ForgeMark host={props.pr.host} size={13} />
      <Mono>{chip().label}</Mono>
      <Tag part={chip().state} kind="state" />
      <Show when={chip().ci}>{(ci) => <Tag part={ci()} kind="ci" />}</Show>
      <Show when={chip().merge}>{(merge) => <Tag part={merge()} kind="merge" />}</Show>
    </>
  )
}

function Details(props: {
  pr: QuietPr
  sessionID: string
  git: GitControls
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
  const host = () => `quiet.git.open.${props.pr.host}`
  const w = (key: string) => wording(key, props.pr.host)
  const confirmTitle = () => props.t("quiet.git.merge.confirm.title", { mark: props.pr.mark, base: props.pr.base })
  // Where the forge has stages, a check is named by its stage; elsewhere (GitHub) the name already carries the workflow.
  const checkName = (check: MollyGit.Check) => (check.group ? `${check.group} / ${check.name}` : check.name)

  return (
    <>
      <Inline gap={2} wrap>
        <ForgeMark host={props.pr.host} size={14} />
        <Mono>{props.pr.mark}</Mono>
        <Tag part={chip().state} kind="state" />
        <Show when={chip().ci}>{(ci) => <Tag part={ci()} kind="ci" />}</Show>
        <Show when={chip().merge}>{(merge) => <Tag part={merge()} kind="merge" />}</Show>
      </Inline>
      <Show when={props.pr.title || props.pr.head}>
        <Stack gap={1}>
          <Show when={props.pr.title}>
            <Text as="p" tone="strong" class="q-git-wrap" quiet="gitPrTitle">
              {props.pr.title}
            </Text>
          </Show>
          <Show when={props.pr.head}>
            <Text as="p" size="mono" tone="muted" class="q-git-wrap">
              {props.pr.head} → {props.pr.base}
            </Text>
          </Show>
        </Stack>
      </Show>
      <Show when={live(props.pr) && props.pr.merge === "blocked" && props.pr.blockReason}>
        {(reason) => (
          <Text as="p" size="caption" tone="muted" quiet="gitBlockReason">
            {props.t(`quiet.git.reason.${reason()}`)}
          </Text>
        )}
      </Show>
      <Show when={live(props.pr) && (props.pr.approvals || (props.pr.threads && props.pr.threads.total > 0))}>
        <Inline gap={3} wrap quiet="gitReviewFacts">
          <Show when={props.pr.approvals}>
            {(approvals) => (
              <Text as="span" size="caption" tone="muted">
                {approvals().required > 0
                  ? props.t("quiet.git.approvals.of", { given: approvals().given, required: approvals().required })
                  : props.t("quiet.git.approvals.count", { count: approvals().given })}
              </Text>
            )}
          </Show>
          <Show when={props.pr.threads && props.pr.threads.total > 0}>
            <Text as="span" size="caption" tone={props.pr.threads && props.pr.threads.open > 0 ? "danger" : "muted"}>
              {props.t("quiet.git.threads", { open: props.pr.threads?.open ?? 0, total: props.pr.threads?.total ?? 0 })}
            </Text>
          </Show>
        </Inline>
      </Show>
      <Show when={props.pr.error}>
        <Notice variant="filled" tone="danger" role="status" quiet="gitLookError">
          {props.pr.error}
        </Notice>
      </Show>

      <Show
        when={props.confirming}
        fallback={
          <>
            <Show when={actions().length > 0}>
              <Inline gap={2} wrap quiet="gitActions">
                <For each={actions()}>
                  {(action) => (
                    <Button
                      variant={action === "fix_ci" || action === "merge" ? "primary" : "secondary"}
                      quiet={`git-${action}`}
                      onClick={() => (action === "merge" ? props.confirm() : props.onAct(action))}
                    >
                      {props.label(action)}
                    </Button>
                  )}
                </For>
              </Inline>
            </Show>

            <Stack gap={1} role="group" aria-label={props.t(w("quiet.git.checks"))}>
              <Text as="div" size="caption" tone="muted" role="heading" aria-level={3}>
                {props.t(w("quiet.git.checks"))}
              </Text>
              <List quiet="gitChecks">
                <For
                  each={props.pr.checks}
                  fallback={
                    <li class="q-git-none">
                      <Text size="caption" tone="muted">
                        {props.t(w("quiet.git.checks.none"))}
                      </Text>
                    </li>
                  }
                >
                  {(check) => (
                    <li class="q-git-check">
                      <Dot tone={tone(check.state)} />
                      <Text size="small" clip title={checkName(check)}>
                        {checkName(check)}
                      </Text>
                      <Text size="caption" tone="muted">
                        {props.t(`quiet.git.checks.state.${check.state}`)}
                      </Text>
                      <Show when={check.link}>
                        <LinkButton tone="muted" onClick={() => props.openExternal(check.link)}>
                          {props.t("quiet.git.checks.open")}
                        </LinkButton>
                      </Show>
                    </li>
                  )}
                </For>
              </List>
            </Stack>

            <Show when={props.pr.remarks.length > 0 || props.pr.review}>
              <Stack gap={1} role="group" aria-label={props.t("quiet.git.reviews")}>
                <Text as="div" size="caption" tone="muted" role="heading" aria-level={3}>
                  {props.t("quiet.git.reviews")}
                </Text>
                <List quiet="gitRemarks">
                  <For each={props.pr.remarks}>
                    {(remark) => (
                      <li class="q-git-remark">
                        <Text size="small">
                          {remark.author}
                          <Show when={remark.verdict}>
                            {(verdict) => (
                              <Text size="caption" tone={verdict() === "changes_requested" ? "danger" : "muted"} data-verdict={verdict()}>
                                {" · "}
                                {props.t(`quiet.git.reviews.${verdict() === "changes_requested" ? "changes" : verdict()}`)}
                              </Text>
                            )}
                          </Show>
                          <Show when={remark.resolved !== undefined}>
                            <Text size="caption" tone={remark.resolved ? "muted" : "danger"} data-thread={remark.resolved ? "resolved" : "open"}>
                              {" · "}
                              {props.t(remark.resolved ? "quiet.git.reviews.resolved" : "quiet.git.reviews.unresolved")}
                            </Text>
                          </Show>
                        </Text>
                        {/* What a person wrote: shown as text and nothing else. */}
                        <Show when={remark.text}>
                          <Text size="small" tone="muted" class="q-git-said">
                            {remark.text}
                          </Text>
                        </Show>
                      </li>
                    )}
                  </For>
                </List>
              </Stack>
            </Show>

            <Show when={live(props.pr)}>
              <label class="q-git-switch" data-quiet="gitAutoFix">
                <Stack gap={1}>
                  <Text size="small" tone="strong">
                    {props.t("quiet.git.autofix.title")}
                  </Text>
                  <Text size="caption" tone="muted">
                    {props.t("quiet.git.autofix.hint")}
                  </Text>
                </Stack>
                <Toggle
                  size="sm"
                  label={props.t("quiet.git.autofix.title")}
                  checked={props.pr.autoFix}
                  quiet="gitAutoFixSwitch"
                  onChange={(next) => void props.git.setAutoFix(props.sessionID, next).catch(() => undefined)}
                />
              </label>
            </Show>

            <Inline gap={3} justify="between" class="q-git-foot">
              <LinkButton tone="muted" onClick={() => props.openExternal(props.pr.url)}>
                {props.t(host())}
              </LinkButton>
              <Inline gap={3}>
                <LinkButton tone="muted" quiet="gitRefresh" onClick={() => void props.git.refresh(props.sessionID)}>
                  {props.t("quiet.git.refresh")}
                </LinkButton>
                <LinkButton tone="muted" quiet="gitUnlink" onClick={() => void props.git.unbind(props.sessionID).then(props.close, () => undefined)}>
                  {props.t("quiet.git.unlink")}
                </LinkButton>
              </Inline>
            </Inline>
          </>
        }
      >
        <Confirm
          inline
          open
          title={confirmTitle()}
          description={props.t("quiet.git.merge.confirm.hint", { base: props.pr.base })}
          confirmLabel={props.busy ? props.t("quiet.git.merge.confirm.busy") : props.t("quiet.git.merge.confirm.button")}
          cancelLabel={props.t("quiet.git.merge.cancel")}
          loading={props.busy}
          cancelDisabled={props.busy}
          quiet="gitMergeConfirm"
          confirmQuiet="gitMergeConfirmButton"
          onConfirm={() => props.onMerge()}
          onCancel={() => props.setConfirming(false)}
        >
          <ChoiceList
            label={confirmTitle()}
            dense
            value={props.method}
            onChange={props.setMethod}
            items={props.pr.mergeMethods.map((item) => ({ value: item, title: props.t(w(`quiet.git.merge.method.${item}`)) }))}
          />
        </Confirm>
      </Show>
    </>
  )
}

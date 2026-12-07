import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js"
import { Button, Checkbox, Confirm, Inline, LinkButton, List, Mono, Notice, Stack, StatusDot, Text } from "@molly/quiet-kit"
import type { GitControls } from "./chip"
import type { QuietPr, ReviewModel } from "./view"

/**
 * The background review in the pull request's popover: the notes an independent model left for the last commit, what each says
 * and where, and what the person can do with the ones they tick. Fix sends them to the session's agent as the person's own
 * message; Post writes one comment to the pull request, behind a confirmation; Dismiss keeps them away for this pull request.
 * Nothing here runs on its own: every one of them is a click, and the server checks the pull request and the commit again.
 */
export function ReviewGroup(props: {
  sessionID: string
  pr: QuietPr
  review: ReviewModel
  git: GitControls
  t: (key: string, params?: Record<string, string | number>) => string
  plural: (count: number) => string
  close: () => void
}) {
  // Every note starts ticked: the person unticks what they do not want to send.
  const [unticked, setUnticked] = createSignal<ReadonlySet<string>>(new Set())
  const [confirming, setConfirming] = createSignal(false)
  // Fix of notes about an older commit asks first: the agent would work from notes on code that may have moved.
  const [confirmingFix, setConfirmingFix] = createSignal(false)
  const [busy, setBusy] = createSignal<"post" | "dismiss" | "again" | undefined>()
  const [problem, setProblem] = createSignal<string | undefined>()

  // A confirmation is about these notes at this commit: a review of another commit starts over.
  createEffect(
    on(
      () => props.review.sha,
      () => {
        setConfirming(false)
        setConfirmingFix(false)
      },
      { defer: true },
    ),
  )

  const chosen = createMemo(() => props.review.items.filter((item) => !unticked().has(item.id)))
  const postable = createMemo(() => chosen().filter((item) => !item.posted))
  const entry = () => props.git.review(props.sessionID)

  const toggle = (id: string, on: boolean) =>
    setUnticked((set) => {
      const next = new Set(set)

      if (on) next.delete(id)
      else next.add(id)

      return next
    })

  const guarded = async (name: "post" | "dismiss" | "again", run: () => Promise<void>) => {
    if (busy()) return
    setBusy(name)
    setProblem(undefined)

    try {
      await run()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(undefined)
    }
  }

  const fix = () => {
    const found = entry()
    const ids = new Set(chosen().map((item) => item.id))
    const findings = found?.review.findings.filter((finding) => ids.has(finding.id)) ?? []

    if (findings.length === 0 || !found) return
    void props.git.reviewFix(props.sessionID, findings, { headSha: found.review.headSha, stale: props.review.stale })
    setConfirmingFix(false)
    props.close()
  }

  const askFix = () => (props.review.stale ? setConfirmingFix(true) : fix())

  const post = () =>
    guarded("post", async () => {
      const found = entry()

      if (!found) return
      await props.git.reviewPost(props.sessionID, postable().map((item) => item.id), { url: props.pr.url, headSha: found.review.headSha })
      setConfirming(false)
    })

  const dismiss = () => guarded("dismiss", () => props.git.reviewDismiss(props.sessionID, chosen().map((item) => item.id)))

  const again = () => guarded("again", () => props.git.reviewNow(props.sessionID))

  return (
    <Stack gap={2} role="group" aria-label={props.t("quiet.git.review.title")} quiet="gitReview">
      <Inline gap={3} justify="between">
        <Inline gap={2}>
          <Text as="div" size="caption" tone="muted" role="heading" aria-level={3}>
            {props.t("quiet.git.review.title")}
          </Text>
          <Show when={props.review.state === "found"}>
            <Text size="caption" tone={props.review.important > 0 ? "danger" : "muted"} quiet="gitReviewCount">
              {props.plural(props.review.items.length)}
            </Text>
          </Show>
        </Inline>
        <LinkButton tone="muted" quiet="gitReviewAgain" disabled={props.review.state === "running" || busy() === "again"} onClick={() => void again()}>
          {props.t("quiet.git.review.again")}
        </LinkButton>
      </Inline>

      <Show when={props.review.state === "running"}>
        <Text size="small" tone="muted" role="status" quiet="gitReviewRunning">
          {props.t("quiet.git.review.running", { sha: props.review.sha })}
        </Text>
      </Show>

      <Show when={props.review.state === "clean"}>
        <Text size="small" tone="muted" quiet="gitReviewClean">
          {props.t("quiet.git.review.clean", { sha: props.review.sha })}
        </Text>
      </Show>

      <Show when={props.review.state === "skipped" && props.review.hint}>
        {(hint) => (
          <Text size="small" tone="muted" quiet="gitReviewHint">
            {hint()}
          </Text>
        )}
      </Show>

      <Show when={props.review.state === "found"}>
        <List quiet="gitReviewList">
          <For each={props.review.items}>
            {(item) => (
              <li class="q-git-note" data-severity={item.severity}>
                <Checkbox
                  quiet="gitReviewNote"
                  checked={!unticked().has(item.id)}
                  onChange={(on) => toggle(item.id, on)}
                  label={
                    <span class="q-git-note-title">
                      <StatusDot tone={item.severity === "important" ? "failed" : "muted"} size={7} />
                      <Text size="small" tone="strong" class="q-git-wrap">
                        {item.title}
                      </Text>
                      <Show when={item.posted}>
                        <Text size="caption" tone="muted">
                          {props.t("quiet.git.review.posted")}
                        </Text>
                      </Show>
                    </span>
                  }
                  description={
                    <>
                      <Show when={item.place}>
                        <Mono tone="muted" class="q-git-wrap">
                          {item.place}
                        </Mono>
                      </Show>
                      <Show when={item.body}>
                        {/* What a model wrote after reading somebody's diff: text, and nothing else. */}
                        <Text as="span" size="caption" tone="muted" class="q-git-said q-git-wrap">
                          {item.body}
                        </Text>
                      </Show>
                    </>
                  }
                />
              </li>
            )}
          </For>
        </List>
      </Show>

      <Show when={props.review.state === "found" && props.review.stale}>
        <Text size="caption" tone="muted" role="note" quiet="gitReviewStale">
          {props.t("quiet.git.review.stale")}
        </Text>
      </Show>
      <Show when={props.review.partial && props.review.state !== "skipped"}>
        <Text size="caption" tone="muted" role="note" quiet="gitReviewPartial">
          {props.t("quiet.git.review.partial")}
        </Text>
      </Show>
      <Show when={props.review.model && props.review.state !== "running" && props.review.state !== "skipped"}>
        <Text size="caption" tone="muted" quiet="gitReviewModel">
          {props.t("quiet.git.review.by", { model: props.review.model ?? "", sha: props.review.sha })}
        </Text>
      </Show>

      <Show when={props.review.state === "found"}>
        <Show when={confirmingFix()}>
          <Confirm
            inline
            open
            title={props.t("quiet.git.review.fix.stale.title", { sha: props.review.sha })}
            description={props.t("quiet.git.review.fix.stale.hint")}
            confirmLabel={props.t("quiet.git.review.fix.stale.button")}
            cancelLabel={props.t("quiet.git.merge.cancel")}
            quiet="gitReviewFixConfirm"
            confirmQuiet="gitReviewFixConfirmButton"
            onConfirm={fix}
            onCancel={() => setConfirmingFix(false)}
          />
        </Show>
        <Show
          when={confirming()}
          fallback={
            <Inline gap={2} wrap quiet="gitReviewActions">
              <Button variant="primary" quiet="gitReviewFix" disabled={chosen().length === 0 || confirmingFix()} onClick={askFix}>
                {props.t("quiet.git.review.fix")}
              </Button>
              <Button
                quiet="gitReviewPost"
                disabled={postable().length === 0 || props.review.stale || busy() !== undefined}
                onClick={() => setConfirming(true)}
              >
                {props.t("quiet.git.review.post", { mark: props.pr.mark })}
              </Button>
              <Button variant="ghost" quiet="gitReviewDismiss" disabled={chosen().length === 0 || busy() !== undefined} onClick={() => void dismiss()}>
                {props.t("quiet.git.review.dismiss")}
              </Button>
            </Inline>
          }
        >
          <Confirm
            inline
            open
            title={props.t("quiet.git.review.post.title", { mark: props.pr.mark })}
            description={props.t("quiet.git.review.post.hint")}
            confirmLabel={busy() === "post" ? props.t("quiet.git.review.post.busy") : props.t("quiet.git.review.post.button")}
            cancelLabel={props.t("quiet.git.merge.cancel")}
            loading={busy() === "post"}
            cancelDisabled={busy() === "post"}
            quiet="gitReviewConfirm"
            confirmQuiet="gitReviewConfirmButton"
            onConfirm={() => void post()}
            onCancel={() => setConfirming(false)}
          />
        </Show>
      </Show>

      <Show when={problem()}>
        {(message) => (
          <Notice variant="filled" tone="danger" role="alert" quiet="gitReviewProblem">
            {message()}
          </Notice>
        )}
      </Show>
    </Stack>
  )
}

import { ChangeNote, LinkButton } from "@opencode/quiet-kit"
import { createMemo, createResource, onCleanup, Show } from "solid-js"
import { Dynamic } from "solid-js/web"
import type { FileDiffInfo } from "@opencode/client/promise"
import { useFileComponent } from "@opencode/ui/context/file"
import { useI18n } from "@opencode/ui/context/i18n"
import { LineCommentOverflowIcon } from "@opencode/ui/line-comment"
import { Menu } from "@opencode/ui/menu"
import { mediaKindFromPath } from "@opencode/session-ui/pierre/media"
import { previewSelectedLines } from "@opencode/session-ui/pierre/selection-bridge"
import { virtualizeLineThreshold } from "@opencode/session-ui/pierre/virtualizer"
import { createReviewFocusDriver } from "@opencode/session-ui/review-focus-driver"
import { normalize, text, type ViewDiff } from "@opencode/session-ui/session-diff"
import type {
  SessionReviewComment,
  SessionReviewCommentActions,
} from "@opencode/session-ui/session-review"
import { createLineCommentControllerV2 } from "@opencode/session-ui/v2/line-comment-annotations-v2"
import { reviewDiffNeedsLoad } from "../kinds"
import type { ReviewModel } from "../model"

/** The lines a viewer reports as selected, as its comment controller takes them. */
type SelectedLineRange = NonNullable<Parameters<ReturnType<typeof createLineCommentControllerV2>["onLineSelected"]>[0]>

const selectionSide = (range: SelectedLineRange) => range.endSide ?? range.side ?? "additions"

function selectionPreview(diff: ViewDiff, range: SelectedLineRange) {
  const contents = text(diff, selectionSide(range))

  return contents.length === 0 ? undefined : previewSelectedLines(contents, range)
}

function CommentMenu(props: { labels: SessionReviewCommentActions; onEdit: VoidFunction; onDelete: VoidFunction }) {
  return (
    <div onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
      <Menu gutter={4}>
        <Menu.Trigger as="button" type="button" data-slot="line-comment-v2-overflow" aria-label={props.labels.moreLabel}>
          <LineCommentOverflowIcon />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content>
            <Menu.Item onSelect={props.onEdit}>{props.labels.editLabel}</Menu.Item>
            <Menu.Item onSelect={props.onDelete}>{props.labels.deleteLabel}</Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu>
    </div>
  )
}

/**
 * A listed patch that arrives without hunks (an oversized full-file patch) is read again with bounded context. The
 * file's own directory is tried first when the diff is of the repository, as the upstream review does.
 */
function useFullDiff(props: { review: ReviewModel; diff: FileDiffInfo }) {
  const target = createMemo(() =>
    reviewDiffNeedsLoad(props.diff) ? props.review.detail.target(props.diff, props.review.diffVersion()) : undefined,
  )

  const [loaded, { refetch }] = createResource(target, async (current) => {
    const cached = props.review.detail.cached(current)

    if (cached) return cached

    const controller = new AbortController()
    onCleanup(() => controller.abort())

    const stages = current.kind === "vcs" && current.scoped !== current.root ? (["scoped", "bounded"] as const) : (["bounded"] as const)
    let failure: unknown

    for (const stage of stages) {
      try {
        const diff = await props.review.detail.load(current, stage, controller.signal)

        if (diff) return diff
      } catch (cause) {
        failure = cause
      }
    }

    throw failure ?? new Error("No diff")
  })

  return { target, loaded, retry: () => void refetch() }
}

/**
 * The diff viewer of one file for the Quiet Changes tab: unified or split, unchanged runs folded, lines selectable for a
 * comment that goes to the composer for the reader to send. Large files draw only the rows near the viewport.
 */
export function QuietDiffBody(props: {
  review: ReviewModel
  diff: FileDiffInfo
  diffStyle: "unified" | "split"
  expandUnchanged: boolean
  strings: { binary: string; loading: string; failed: string; retry: string }
}) {
  const i18n = useI18n()
  const fileComponent = useFileComponent()
  const full = useFullDiff(props)
  let root: HTMLDivElement | undefined

  const source = createMemo(() => full.loaded.latest ?? props.diff)

  const view = createMemo(() => normalize(source()))
  const mediaKind = createMemo(() => mediaKindFromPath(props.diff.file))
  const canRender = createMemo(() => view().additions !== 0 || view().deletions !== 0)
  const comments = createMemo(() => props.review.comments.all().filter((comment) => comment.file === props.diff.file))
  const labels = createMemo(() => props.review.comments.actions())

  const commentsUi = createLineCommentControllerV2<SessionReviewComment>({
    comments,
    label: i18n.t("ui.lineComment.submit"),
    draftKey: () => props.diff.file,
    getSide: selectionSide,
    onSubmit: ({ comment, selection, send }) =>
      props.review.comments.add({
        file: props.diff.file,
        selection,
        comment,
        preview: selectionPreview(view(), selection),
        send,
      }),
    onUpdate: ({ id, comment, selection, send }) =>
      props.review.comments.update({
        id,
        file: props.diff.file,
        selection,
        comment,
        preview: selectionPreview(view(), selection),
        send,
      }),
    send: () => props.review.comments.send(),
    onDelete: (comment) => props.review.comments.remove({ id: comment.id, file: props.diff.file }),
    editSubmitLabel: labels().saveLabel,
    renderCommentActions: (_comment, controls) => (
      <CommentMenu labels={labels()} onEdit={controls.edit} onDelete={controls.remove} />
    ),
  })

  // A comment's link in the composer reveals the comment in its diff.
  const focus = createReviewFocusDriver({
    focusedComment: () => props.review.comments.focus(),
    isAvailable: (target) => target.file === props.diff.file && (canRender() || !!mediaKind()),
    root: () => root,
    findComment: (_, commentId) => {
      const anchor = root?.querySelector(`[data-comment-id="${CSS.escape(commentId)}"]`)

      return anchor instanceof HTMLElement ? anchor : undefined
    },
    scrollTo: (target) => target.scrollIntoView({ block: "center" }),
    onOpenComment: (_, commentId) => {
      const comment = comments().find((item) => item.id === commentId)

      if (comment) commentsUi.focusComment(comment.id, comment.selection)
    },
    onAcknowledge: () => props.review.comments.changeFocus(null),
  })

  const viewer = () => (
    <Dynamic
      component={fileComponent}
      mode="diff"
      fileDiff={view().fileDiff}
      diffStyle={props.diffStyle}
      expandUnchanged={props.expandUnchanged && !view().fileDiff.isPartial}
      virtualize={Math.max(view().fileDiff.additionLines.length, view().fileDiff.deletionLines.length) > virtualizeLineThreshold}
      hunkSeparators={view().fileDiff.isPartial ? "simple" : "line-info-basic"}
      onRendered={focus.poke}
      enableLineSelection
      enableGutterUtility
      onLineSelected={(range: SelectedLineRange | null) => commentsUi.onLineSelected(range)}
      onLineSelectionEnd={(range: SelectedLineRange | null) => commentsUi.onLineSelectionEnd(range)}
      annotations={commentsUi.annotations()}
      renderAnnotation={commentsUi.renderAnnotation}
      renderGutterUtility={commentsUi.renderGutterUtility}
      onCommentSelection={commentsUi.commentSelection()}
      selectedLines={commentsUi.selected()}
      commentedLines={comments().map((comment) => comment.selection)}
      media={{
        mode: "auto",
        path: props.diff.file,
        deleted: view().status === "deleted",
        readFile: view().status === "deleted" ? undefined : props.review.readFile,
      }}
    />
  )

  return (
    <div ref={(element) => (root = element)} data-quiet="diff">
      <Show
        when={!full.target() || full.loaded.state === "ready" || full.loaded.latest}
        fallback={
          <Show
            when={full.loaded.error}
            fallback={<ChangeNote>{props.strings.loading}</ChangeNote>}
          >
            <ChangeNote role="alert">
              <span>{props.strings.failed}</span>{" "}
              <LinkButton plain onClick={full.retry}>
                {props.strings.retry}
              </LinkButton>
            </ChangeNote>
          </Show>
        }
      >
        <Show when={canRender() || mediaKind()} fallback={<ChangeNote>{props.strings.binary}</ChangeNote>}>
          {viewer()}
        </Show>
      </Show>
    </div>
  )
}

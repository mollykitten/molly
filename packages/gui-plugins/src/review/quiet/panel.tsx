import { createMemo, Show } from "solid-js"
import { Dynamic } from "solid-js/web"
import type { FileDiffInfo } from "@opencode/client/promise"
import { normalize } from "@opencode/session-ui/session-diff"
import { showToast } from "@opencode/ui/toast"
import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { OpenInApp } from "@opencode/plugin/gui/file"
import type Review from "../index"
import { isReviewFolder } from "../kinds"
import type { ChangeMode, ReviewModel } from "../model"
import { changeBlocks } from "./blocks"
import { QuietChangeCard, type QuietChangeBlock } from "./card"
import { OpenIcon, QuietChanges, type QuietChangesState } from "./changes"
import { isLargeChange, quietChangeFiles, quietChangeTotals, quietScopes } from "./map"
import { RevertError } from "./revert"
import { QuietDiffBody } from "./diff-body"

/**
 * The Changes tab on the real review: what the agent changed in the session, the last turn, the working tree or the
 * branch, drawn in the Quiet look. The review model (diffs, modes, comments, reverts) is the upstream plugin's; only the
 * view is molly's.
 */
export default function QuietChangesPanel(props: {
  review: ReviewModel
  session: MountedSession
  diffStyle: "unified" | "split"
  onDiffStyleChange: (style: "unified" | "split") => void
  expandMode: "expand" | "collapse"
  onExpandModeChange: (mode: "expand" | "collapse") => void
}) {
  const ctx = usePlugin<typeof Review>()
  const review = () => props.review

  const diffs = createMemo(() => review().renderable().filter((diff) => !isReviewFolder(diff.file)))
  const byPath = createMemo(() => new Map(diffs().map((diff) => [diff.file, diff])))
  const files = createMemo(() => quietChangeFiles(diffs()))
  const totals = createMemo(() => quietChangeTotals(files()))

  const openIn = () => {
    const live = ctx.use(OpenInApp)()

    return live.status === "active" ? live.value : undefined
  }

  const state = createMemo((): QuietChangesState => {
    const current = review().diff()

    if (current.status === "loading") return { type: "loading" }

    if (current.status === "no-vcs")
      return {
        type: "no-git",
        title: ctx.t("quiet.noGit.title"),
        message: ctx.t("quiet.noGit.body"),
        create: {
          label: review().initializingGit() ? ctx.t("quiet.noGit.creating") : ctx.t("quiet.noGit.create"),
          pending: review().initializingGit(),
          onSelect: () => review().initializeGit(),
        },
      }

    if (current.status === "offline" || current.status === "error")
      return {
        type: "unavailable",
        message: current.status === "offline" ? ctx.t("offline") : ctx.t("load.failed"),
        detail:
          current.status === "error"
            ? current.failure.type === "timeout"
              ? ctx.t("load.timeout")
              : current.failure.message
            : undefined,
        retry: { label: ctx.t("quiet.retry"), onSelect: () => review().retry() },
      }

    if (files().length === 0) return { type: "empty", message: ctx.t(`quiet.empty.${review().mode()}`) }

    return { type: "ready" }
  })

  const revertAsk = (diff: FileDiffInfo) => {
    const mode = review().mode()

    if ((mode === "session" || mode === "turn") && diff.status === "added") return ctx.t("quiet.revert.ask.created")

    return ctx.t(`quiet.revert.ask.${mode}`)
  }

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- the argument of a catch clause
  const failureText = (error: unknown) => {
    const failure = error instanceof RevertError ? error.failure : "failed"

    return ctx.t(failure === "failed" ? "quiet.revert.unknown" : `quiet.revert.${failure}`)
  }

  const run = async (file: string, action: () => Promise<void>) => {
    try {
      await action()
      showToast({ variant: "success", title: ctx.t("quiet.revert.done", { file }) })
    } catch (error) {
      showToast({ variant: "error", title: ctx.t("quiet.revert.failed", { file }), description: failureText(error) })

      throw error
    }
  }

  const blockLabel = (block: { additionLineIndex: number; additions: number; deletionLineIndex: number; deletions: number }) => {
    if (block.additions === 0) return ctx.t("quiet.block.removed", { line: block.deletionLineIndex + 1 })

    if (block.additions === 1) return ctx.t("quiet.block.line", { line: block.additionLineIndex + 1 })

    return ctx.t("quiet.block.range", { from: block.additionLineIndex + 1, to: block.additionLineIndex + block.additions })
  }

  const strings = {
    fold: ctx.t("quiet.card.fold"),
    unfold: ctx.t("quiet.card.unfold"),
    loading: ctx.t("quiet.card.loading"),
    revertFile: ctx.t("quiet.revert.file"),
    revertDo: ctx.t("quiet.revert.do"),
    revertCancel: ctx.t("quiet.revert.cancel"),
    blockRevert: ctx.t("quiet.block.revert"),
    blockAsk: ctx.t("quiet.block.ask"),
  }

  return (
    <QuietChanges
      label={ctx.t("quiet.title")}
      title={ctx.t("quiet.title")}
      state={state()}
      files={files()}
      active={review().activeFile()}
      onSelect={(path) => review().focusFile(path)}
      totals={totals()}
      summary={ctx.plural("quiet.summary.files", totals().files)}
      scopes={review().canReview() ? quietScopes(review().options(), (key) => ctx.t(key)) : []}
      scope={review().mode()}
      onScope={(scope: ChangeMode) => review().setMode(scope)}
      scopeLabel={ctx.t("quiet.scope.label")}
      scopeHint={(scope) => ctx.t(`quiet.scope.${scope}.hint`)}
      layout={props.diffStyle}
      onLayout={props.onDiffStyleChange}
      layoutLabel={ctx.t("quiet.layout.label")}
      layoutNames={{ unified: ctx.t("quiet.layout.unified"), split: ctx.t("quiet.layout.split") }}
      unchanged={{
        on: props.expandMode === "expand",
        label: props.expandMode === "expand" ? ctx.t("quiet.unchanged.hide") : ctx.t("quiet.unchanged.show"),
        onToggle: () => props.onExpandModeChange(props.expandMode === "expand" ? "collapse" : "expand"),
      }}
      filesLabel={ctx.t("quiet.files.label")}
      loadingLabel={ctx.t("quiet.loading")}
      card={(file, scroller) => {
        const diff = () => byPath().get(file.path)

        return (
          <Show when={diff()}>
            {(current) => (
              <QuietChangeCard
                file={file}
                scroller={scroller}
                large={isLargeChange(file)}
                strings={{
                  ...strings,
                  large: ctx.t("quiet.card.large", { count: file.additions + file.deletions }),
                  blocksSummary: (count: number) => ctx.plural("quiet.blocks.summary", count),
                  blocksLabel: ctx.t("quiet.blocks.label", { file: file.path }),
                }}
                open={
                  <Show when={openIn()}>
                    {(api) => (
                      <Dynamic component={api().File} screen={review().screen} session={props.session} path={file.path}>
                        {(action: { canOpen: boolean; label: string; open: () => void }) => (
                          <Show when={action.canOpen}>
                            <button
                              type="button"
                              class="qc-icon"
                              aria-label={ctx.t("quiet.card.open", { app: action.label })}
                              title={ctx.t("quiet.card.open", { app: action.label })}
                              data-quiet="changesOpen"
                              onClick={() => action.open()}
                            >
                              <OpenIcon />
                            </button>
                          </Show>
                        )}
                      </Dynamic>
                    )}
                  </Show>
                }
                revert={() =>
                  review().revert.canFile(current())
                    ? { ask: revertAsk(current()), run: () => run(file.path, () => review().revert.file(current())) }
                    : undefined
                }
                blocks={() =>
                  review().revert.canBlocks(current())
                    ? changeBlocks(normalize(current()).fileDiff).map(
                        (block): QuietChangeBlock => ({
                          index: block.index,
                          label: blockLabel(block),
                          additions: block.additions,
                          deletions: block.deletions,
                        }),
                      )
                    : []
                }
                onRevertBlock={(index) => run(file.path, () => review().revert.block(current(), index))}
                body={() => (
                  <QuietDiffBody
                    review={review()}
                    diff={current()}
                    diffStyle={props.diffStyle}
                    expandUnchanged={props.expandMode === "expand"}
                    strings={{
                      binary: ctx.t("quiet.card.binary"),
                      loading: ctx.t("quiet.card.loading"),
                      failed: ctx.t("load.failed"),
                      retry: ctx.t("quiet.retry"),
                    }}
                  />
                )}
              />
            )}
          </Show>
        )
      }}
    />
  )
}

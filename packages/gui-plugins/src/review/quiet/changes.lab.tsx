import { createSignal, onMount, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"
import type { FileDiffInfo } from "@opencode/client/promise"
import { useFileComponent } from "@opencode/ui/context/file"
import { useTheme } from "@opencode/ui/theme/context"
import { normalize } from "@opencode/session-ui/session-diff"
import { editThenTestDocument } from "../../../../session-ui/src/lab/current-session-fixtures"
import { CurrentSessionProviders } from "../../../../session-ui/src/lab/current-session-lab"
import { Bare } from "../../../../app/src/quiet/fixture/frame"
import type { ChangeMode } from "../model"
import { QuietChangeCard } from "./card"
import { QuietChanges } from "./changes"
import { isLargeChange, quietChangeFiles, quietChangeTotals, quietScopes } from "./map"

// The Changes tab on the e2e's sample session (two files, the first with two changes far apart), with the real diff viewer in
// each card. The tab's own behavior (reading order, asking before a revert) runs; nothing is stored. `?globals=theme:dark|light`.

export default {
  title: "Quiet/Changes",
  id: "quiet-changes",
  parameters: { layout: "fullscreen" },
}

const lines = (count: number, edit: Record<number, string> = {}) =>
  Array.from({ length: count }, (_, index) => edit[index + 1] ?? `line ${index + 1} of the file`)

/** The patch of a file whose edits are far enough apart to be separate changes: one hunk with the context around each. */
function patch(file: string, before: string[], after: string[]) {
  const body = before.flatMap((line, index) => (line === after[index] ? [` ${line}`] : [`-${line}`, `+${after[index]}`]))

  return [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, `@@ -1,${before.length} +1,${after.length} @@`, ...body, ""].join("\n")
}

const diff = (file: string, before: string[], after: string[]): FileDiffInfo => {
  const text = patch(file, before, after)

  return {
    file,
    patch: text,
    status: "modified",
    additions: text.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).length,
    deletions: text.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---")).length,
  }
}

const diffs: FileDiffInfo[] = [
  diff("src/server.ts", lines(30), lines(30, { 3: "const port = 4096", 24: "const host = '127.0.0.1'" })),
  diff("README.md", lines(6), lines(6, { 2: "Molly runs agents in parallel." })),
  {
    file: "docs/agents.md",
    status: "added",
    additions: 3,
    deletions: 0,
    patch: "diff --git a/docs/agents.md b/docs/agents.md\nnew file mode 100644\n--- /dev/null\n+++ b/docs/agents.md\n@@ -0,0 +1,3 @@\n+# Agents\n+\n+Each agent has a role.\n",
  },
]

const files = quietChangeFiles(diffs)

const t = (key: string) => key.split(".").pop() ?? key

function Viewer(props: { diff: FileDiffInfo; layout: "unified" | "split"; unchanged: boolean }) {
  const file = useFileComponent()
  const view = () => normalize(props.diff)

  return <Dynamic component={file} mode="diff" fileDiff={view().fileDiff} diffStyle={props.layout} expandUnchanged={props.unchanged} hunkSeparators="line-info-basic" />
}

function ChangesLab(props: { layout: "unified" | "split"; ask?: boolean }) {
  const theme = useTheme()
  const [scope, setScope] = createSignal<ChangeMode>("session")
  const [layout, setLayout] = createSignal(props.layout)
  const [unchanged, setUnchanged] = createSignal(false)
  const [active, setActive] = createSignal<string>()

  // The question about a revert is a state of the card: open it as the reader would, once the card has drawn its head's actions.
  onMount(() => {
    if (!props.ask) return

    const open = () => {
      const button = document.querySelector<HTMLElement>('[data-path="src/server.ts"] [data-quiet="changesBlocks"]')
      const revert = document.querySelector<HTMLElement>('[data-path="src/server.ts"] [data-quiet="changesRevert"]')

      if (!button || !revert) return void requestAnimationFrame(open)

      button.click()
      revert.click()
    }

    requestAnimationFrame(open)
  })

  return (
    <Bare>
      <div class="q-root" data-th={theme.mode()}>
        <CurrentSessionProviders document={editThenTestDocument}>
          <QuietChanges
            label="Changes"
            title="Changes"
            state={{ type: "ready" }}
            files={files}
            active={active()}
            onSelect={setActive}
            totals={quietChangeTotals(files)}
            summary={`${files.length} files`}
            scopes={quietScopes(["session", "turn", "git"], t)}
            scope={scope()}
            onScope={setScope}
            scopeLabel="Show changes of"
            scopeHint={(mode) => mode}
            layout={layout()}
            onLayout={setLayout}
            layoutLabel="Diff layout"
            layoutNames={{ unified: "Unified", split: "Split" }}
            unchanged={{ on: unchanged(), label: "Show unchanged lines", onToggle: () => setUnchanged(!unchanged()) }}
            filesLabel="Changed files"
            loadingLabel="Loading changes"
            card={(file, scroller) => {
              const current = () => diffs.find((item) => item.file === file.path)!

              return (
                <QuietChangeCard
                  file={file}
                  scroller={scroller}
                  large={isLargeChange(file)}
                  strings={{
                    fold: "Hide diff",
                    unfold: "Show diff",
                    large: "Large diff",
                    loading: "Loading diff",
                    revertFile: "Revert file",
                    revertDo: "Revert",
                    revertCancel: "Cancel",
                    blocksSummary: (count) => `${count} changes`,
                    blocksLabel: `Changes in ${file.path}`,
                    blockRevert: "Revert change",
                    blockAsk: "Put these lines back?",
                  }}
                  revert={() => ({ ask: "Put this file back as it was before this session?", run: async () => {} })}
                  blocks={() =>
                    file.path === "src/server.ts"
                      ? [
                          { index: 0, label: "Line 3", additions: 1, deletions: 1 },
                          { index: 1, label: "Line 24", additions: 1, deletions: 1 },
                        ]
                      : []
                  }
                  onRevertBlock={async () => {}}
                  body={() => <Viewer diff={current()} layout={layout()} unchanged={unchanged()} />}
                />
              )
            }}
          />
        </CurrentSessionProviders>
      </div>
    </Bare>
  )
}

const render = (props: Parameters<typeof ChangesLab>[0]): JSX.Element => <ChangesLab {...props} />

/** The list of files at the left, the cards at the right, unified. */
export const Unified = { render: () => render({ layout: "unified" }) }

export const Split = { render: () => render({ layout: "split" }) }

/** The first file's changes listed and the question before putting the file back open. */
export const RevertAsk = { render: () => render({ layout: "unified", ask: true }) }

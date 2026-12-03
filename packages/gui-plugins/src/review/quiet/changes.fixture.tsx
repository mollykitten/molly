import { createSignal } from "solid-js"
import { render } from "solid-js/web"
import type { ChangeMode } from "../model"
import { QuietChangeCard } from "./card"
import { QuietChanges } from "./changes"
import styles from "./changes.css?inline"
import { isLargeChange, quietChangeFiles, quietChangeTotals, quietScopes } from "./map"

declare global {
  interface Window {
    /** What the fixture's view reported, in order: `scope:turn`, `select:a.ts`, `revert:a.ts`, `block:a.ts:1`. */
    __quiet: { events: string[]; bodies: Set<string> }
  }
}

// The shell's tokens the view reads, in the dark theme; the page's own styles do not carry them outside the app.
const TOKENS = `
.q-fixture {
  --panel-2: #1a1816; --card: #1b1916; --card-line: #2a2723; --soft: #201e1b; --seg: #1e1c19; --seg-on: #2b2824;
  --sel: #22201c; --line: #2e2a26; --line-3: #262320; --text: #eee9e2; --text-2: #ddd7cd; --muted: #a8a196;
  --ok: #9fe3c1; --del: #e8a598; --del-bg: rgba(232,165,152,.07); --link: #9fe3c1; --link-h: #cff3e0; --ph: #958e83;
}`

/**
 * The Changes tab with a stand-in diff in every card (a block of text), so the view's own behavior can be tested apart
 * from the diff viewer: lazy drawing, the sticky header, the list, the scope toggle and the revert questions. Mounted by
 * `packages/app/component-tests/quiet-changes.spec.ts`.
 */
export function mountChanges(input: { files: number; changesPerFile?: number }) {
  const host = document.createElement("div")
  host.dataset.testid = "changes-fixture"
  host.className = "q-fixture"
  host.style.cssText = "position: fixed; inset: 20px auto auto 20px; width: 920px; height: 560px; z-index: 1000; background: #1a1816"
  const style = document.createElement("style")
  style.textContent = `${TOKENS}\n${styles}`
  document.head.append(style)
  document.body.append(host)

  window.__quiet = { events: [], bodies: new Set() }
  const log = (event: string) => window.__quiet.events.push(event)

  const files = quietChangeFiles(
    Array.from({ length: input.files }, (_, index) => ({
      file: `src/file-${String(index + 1).padStart(2, "0")}.ts`,
      status: "modified" as const,
      additions: index === 0 ? 3000 : 4,
      deletions: 2,
    })),
  )

  const [scope, setScope] = createSignal<ChangeMode>("session")
  const [layout, setLayout] = createSignal<"unified" | "split">("unified")
  const [unchanged, setUnchanged] = createSignal(false)
  const [active, setActive] = createSignal<string>()
  const t = (key: string) => key

  return render(
    () => (
      <QuietChanges
        label="Changes"
        title="Changes"
        state={{ type: "ready" }}
        files={files}
        active={active()}
        onSelect={(path) => (setActive(path), log(`select:${path}`))}
        totals={quietChangeTotals(files)}
        summary={`${files.length} files`}
        scopes={quietScopes(["session", "turn", "git"], t)}
        scope={scope()}
        onScope={(next) => (setScope(next), log(`scope:${next}`))}
        scopeLabel="Show changes of"
        scopeHint={(mode) => mode}
        layout={layout()}
        onLayout={(next) => (setLayout(next), log(`layout:${next}`))}
        layoutLabel="Diff layout"
        layoutNames={{ unified: "Unified", split: "Split" }}
        unchanged={{ on: unchanged(), label: "Show unchanged lines", onToggle: () => setUnchanged(!unchanged()) }}
        filesLabel="Changed files"
        loadingLabel="Loading changes"
        card={(file, scroller) => (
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
            revert={() => ({ ask: `Put ${file.path} back?`, run: async () => void log(`revert:${file.path}`) })}
            blocks={() =>
              Array.from({ length: input.changesPerFile ?? 2 }, (_, index) => ({
                index,
                label: `Line ${index * 10 + 1}`,
                additions: 1,
                deletions: 1,
              }))
            }
            onRevertBlock={async (index) => void log(`block:${file.path}:${index}`)}
            body={() => {
              window.__quiet.bodies.add(file.path)

              return <div data-testid={`body-${file.path}`} style={{ height: "240px", padding: "12px", color: "#ddd" }}>{file.path} diff</div>
            }}
          />
        )}
      />
    ),
    host,
  )
}

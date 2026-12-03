import { createSignal, For, Show } from "solid-js"
import type { QuietRepo, QuietRepoControls, QuietReposModel } from "./model"

// Linked repos in the Quiet shell. No mockup has them: the row follows the Team and Changes rows of screen 07 (name and
// muted role on the left, a mono value on the right, a mono second line), and the header chip follows the muted status
// text of the top bar. See docs/molly/linked-repos.md.

// The warning triangle of the state family (UX map, "Needs attention, not blocking"), on the 24 grid like the others.
const Warning = (props: { size: number }) => (
  <svg aria-hidden="true" width={props.size} height={props.size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 4l9.5 16h-19z" />
    <path d="M12 10v4.5" />
    <path d="M12 17.4v.1" />
  </svg>
)

/** The buttons under a list of repos: "Link a repo", and the server's refusal when the last command failed. Nothing when neither applies. */
export function QuietRepoControlsView(props: { controls: QuietRepoControls }) {
  return (
    <Show when={props.controls.link || props.controls.error}>
      <div class="q-repo-controls" data-quiet="repos-controls">
        <Show when={props.controls.error}>
          <div class="q-repo-error" role="alert" data-quiet="repos-error">
            <Warning size={14} />
            <span>{props.controls.error}</span>
          </div>
        </Show>
        <Show when={props.controls.link}>
          {(link) => (
            <button type="button" class="q-repo-link" data-quiet="repos-link" disabled={props.controls.busy} onClick={() => link().onSelect()}>
              {link().label}
            </button>
          )}
        </Show>
      </div>
    </Show>
  )
}

/** One linked repo as a row: `client · role`, the branch on the right, the path under it. A repo that cannot be used says why. */
export function QuietRepoRow(props: { repo: QuietRepo; busy?: boolean }) {
  return (
    <div class="q-repo" data-state={props.repo.note ? "warning" : "ok"}>
      <div class="q-repo-line">
        <span class="q-ellipsis">
          {props.repo.name}
          <Show when={props.repo.role}>
            {" "}
            <span class="q-muted">· {props.repo.role}</span>
          </Show>
        </span>
        <span class="q-repo-side">
          <Show when={props.repo.branch}>
            <span class="q-mono q-muted q-repo-branch">{props.repo.branch}</span>
          </Show>
          <Show when={props.repo.unlink}>
            {(unlink) => (
              <button
                type="button"
                class="q-repo-unlink"
                data-quiet="repo-unlink"
                aria-label={unlink().description}
                disabled={props.busy}
                onClick={() => unlink().onSelect()}
              >
                {unlink().label}
              </button>
            )}
          </Show>
        </span>
      </div>
      <div class="q-repo-path q-mono q-ellipsis" title={props.repo.path}>
        {props.repo.path}
      </div>
      <Show when={props.repo.note}>
        <div class="q-repo-note">
          <Warning size={14} />
          {props.repo.note}
        </div>
      </Show>
    </div>
  )
}

/** "+2 repos" in the session header; a click opens the list, Escape or a click elsewhere closes it. */
export function QuietReposChip(props: { model: QuietReposModel }) {
  const [open, setOpen] = createSignal(false)

  return (
    <div
      class="q-repos"
      data-quiet="repos-chip"
      // Focus leaving the chip and its popover (a click elsewhere, Tab) or Escape closes it.
      onFocusOut={(event) => {
        const next = event.relatedTarget

        // Not a click elsewhere: the window lost focus to a system dialog, or a button was disabled under the focus.
        if (!document.hasFocus() || (event.target instanceof HTMLButtonElement && event.target.disabled)) return

        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false)
      }}
    >
      <button
        type="button"
        class="q-repos-chip"
        data-attention={props.model.attention ? "" : undefined}
        aria-haspopup="dialog"
        aria-expanded={open()}
        onClick={() => setOpen((value) => !value)}
      >
        <Show when={props.model.attention}>
          <Warning size={13} />
        </Show>
        {props.model.label}
      </button>
      <Show when={open()}>
        <div class="q-repos-pop" role="dialog" tabindex="-1" aria-label={props.model.title} data-quiet="repos-popover">
          <h2>{props.model.title}</h2>
          <For each={props.model.items}>{(repo) => <QuietRepoRow repo={repo} busy={props.model.busy} />}</For>
          <QuietRepoControlsView controls={props.model} />
          <p class="q-repos-hint">{props.model.hint}</p>
        </div>
      </Show>
    </div>
  )
}

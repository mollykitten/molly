import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js"
import { Portal } from "solid-js/web"
import type { QuietEnvironmentsModel, QuietLocationModel, QuietPlaceModel } from "./model"
import { BranchIcon } from "./icons"
import "./location.css"

const SEARCH_DELAY_MS = 150

/**
 * The project chip and the place chip of the start screen. The place chip says where the session runs, the project's own
 * folder, a new worktree or one that exists, and its popover chooses. Escape or focus leaving closes the popover.
 */
export function QuietLocation(props: { model: QuietLocationModel }) {
  return (
    <div class="q-loc" data-quiet="location">
      <button
        type="button"
        class="q-loc-chip"
        data-action="prompt-project"
        aria-haspopup="dialog"
        onClick={() => props.model.project.onSelect()}
      >
        <span class="q-ellipsis">{props.model.project.name}</span> <span class="q-loc-caret">▾</span>
      </button>
      <Show when={props.model.place}>{(place) => <QuietPlace place={place()} />}</Show>
    </div>
  )
}

function QuietPlace(props: { place: QuietPlaceModel }) {
  const [open, setOpen] = createSignal(false)
  const [picking, setPicking] = createSignal(false)
  const [rect, setRect] = createSignal<{ left: number; bottom: number }>({ left: 0, bottom: 0 })
  let root: HTMLDivElement | undefined
  let trigger: HTMLButtonElement | undefined
  let pop: HTMLDivElement | undefined

  // The composer card clips what overflows it, so the popover is mounted in the Quiet root and placed from the chip.
  const place = () => {
    const box = trigger?.getBoundingClientRect()

    if (box) setRect({ left: box.left, bottom: window.innerHeight - box.top + 8 })
  }

  const inside = (node: unknown) => node instanceof Node && (!!root?.contains(node) || !!pop?.contains(node))

  const close = (focus = true) => {
    if (!open()) return
    setOpen(false)
    setPicking(false)
    if (focus) props.place.onDone?.()
  }

  // A pointer press anywhere else closes it without moving focus: the press is going somewhere.
  createEffect(() => {
    if (!open()) return

    const away = (event: PointerEvent) => !inside(event.target) && close(false)

    place()
    document.addEventListener("pointerdown", away)
    window.addEventListener("resize", place)
    onCleanup(() => {
      document.removeEventListener("pointerdown", away)
      window.removeEventListener("resize", place)
    })
  })

  const keydown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open()) return
    // The start screen must not treat this Escape as its own.
    event.preventDefault()
    event.stopPropagation()
    if (picking()) return setPicking(false)
    close(false)
    trigger?.focus()
  }

  const focusout = (event: FocusEvent) => {
    const next = event.relatedTarget

    if (open() && next instanceof Node && !inside(next)) close(false)
  }

  return (
    <div class="q-loc-place" ref={root} onKeyDown={keydown} onFocusOut={focusout}>
      <button
        ref={trigger}
        type="button"
        class="q-loc-chip"
        data-action="prompt-worktree"
        data-mode={props.place.mode}
        aria-haspopup="dialog"
        aria-expanded={open()}
        aria-label={props.place.copy.trigger}
        onClick={() => {
          if (!open()) props.place.environments?.onOpen?.()
          open() ? close(false) : setOpen(true)
        }}
      >
        <BranchIcon size={13} />
        <span class="q-ellipsis">{props.place.label}</span>
        <Show when={props.place.branch}>
          <span class="q-mono q-muted q-ellipsis">{props.place.branch}</span>
        </Show>
        <span class="q-loc-caret">▾</span>
      </button>
      <Show when={open()}>
        <Portal mount={trigger?.closest<HTMLElement>(".q-root") ?? document.body}>
          <div
            ref={pop}
            class="q-loc-pop"
            role="dialog"
            tabindex="-1"
            aria-label={props.place.copy.title}
            data-quiet="place-popover"
            style={{ left: `${rect().left}px`, bottom: `${rect().bottom}px` }}
            onKeyDown={keydown}
            onFocusOut={focusout}
          >
            <Show when={props.place.environments}>
              {(environments) => <Environments place={props.place} environments={environments()} close={() => close()} />}
            </Show>
            <Show when={props.place.mode !== "environment" && props.place.runIn}>
            <h2>{props.place.copy.title}</h2>
            <div role="radiogroup" aria-label={props.place.copy.title} class="q-loc-options">
              <Option
                mode="folder"
                checked={props.place.mode === "folder"}
                label={props.place.copy.folder}
                hint={props.place.folderBranch}
                onSelect={() => {
                  props.place.onFolder()
                  close()
                }}
              />
              <Option
                mode="new"
                checked={props.place.mode === "new"}
                label={props.place.copy.fresh}
                onSelect={() => props.place.onNew()}
              />
              <Show when={props.place.mode === "new"}>
                <NewWorktree place={props.place} picking={picking()} setPicking={setPicking} onDone={() => close()} />
              </Show>
              <Option
                mode="existing"
                checked={props.place.mode === "existing"}
                label={props.place.copy.existing}
                disabled={props.place.existing.length === 0}
                onSelect={() => {
                  const first = props.place.existing.find((item) => item.selected) ?? props.place.existing[0]
                  if (first) props.place.onExisting(first.id)
                }}
              />
              <Show when={props.place.mode === "existing"}>
                <div class="q-loc-sub" role="group" aria-label={props.place.copy.existing}>
                  <For
                    each={props.place.existing}
                    fallback={<p class="q-loc-note">{props.place.copy.existingEmpty}</p>}
                  >
                    {(item) => (
                      <button
                        type="button"
                        class="q-loc-row"
                        role="radio"
                        aria-checked={item.selected}
                        data-quiet="existing-worktree"
                        onClick={() => {
                          props.place.onExisting(item.id)
                          close()
                        }}
                      >
                        <span class="q-ellipsis q-mono">{item.name}</span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>
            </Show>
          </div>
        </Portal>
      </Show>
    </div>
  )
}

/** The saved environments, what the chosen one brings, and what to do with the current setup. */
function Environments(props: { place: QuietPlaceModel; environments: QuietEnvironmentsModel; close: () => void }) {
  const [naming, setNaming] = createSignal(false)
  const [name, setName] = createSignal("")

  const save = () => {
    if (props.environments.save.busy || name().trim() === "") return
    props.environments.save.onSave(name())
  }

  return (
    <section class="q-loc-env" data-quiet="env-section">
      <h2>{props.environments.title}</h2>
      <div role="radiogroup" aria-label={props.environments.title} class="q-loc-options">
        <For each={props.environments.rows}>
          {(row) => (
            <button
              type="button"
              class="q-loc-option"
              role="radio"
              aria-checked={row.selected}
              data-quiet="env-row"
              data-env={row.id}
              onClick={() => {
                props.environments.onSelect(row.id)
                // Local goes on to its own choices below; a saved environment is the whole choice.
                if (row.id !== "local") props.close()
              }}
            >
              <span class="q-loc-dot" aria-hidden="true" />
              <span class="q-ellipsis">{row.name}</span>
              <span class="q-muted q-ellipsis q-loc-hint">{row.hint}</span>
            </button>
          )}
        </For>
      </div>
      <Show when={props.environments.summary}>
        <p class="q-loc-note q-mono" data-quiet="env-summary">
          {props.environments.summary}
        </p>
      </Show>
      <Show when={props.environments.worktree}>
        {(worktree) => (
          <div class="q-loc-note" data-quiet="env-worktree" data-skipped={worktree().skipped ? "" : undefined}>
            <span class="q-mono">{worktree().label}</span>{" "}
            <button type="button" class="q-loc-link" data-quiet="env-worktree-toggle" onClick={() => worktree().onToggle()}>
              {worktree().toggle}
            </button>
          </div>
        )}
      </Show>
      <Show when={props.environments.hasWorktree}>
        <div class="q-loc-sub">
          <BranchField place={props.place} onDone={props.close} />
        </div>
      </Show>
      <Show
        when={naming()}
        fallback={
          <div class="q-loc-links">
            <button
              type="button"
              class="q-loc-link"
              data-quiet="env-save"
              onClick={() => {
                setName(props.environments.save.suggested)
                setNaming(true)
              }}
            >
              {props.environments.save.label}
            </button>
            <button type="button" class="q-loc-link" data-quiet="env-manage" onClick={() => props.environments.manage.onSelect()}>
              {props.environments.manage.label}
            </button>
          </div>
        }
      >
        <div class="q-loc-sub" data-quiet="env-save-form">
          <label class="q-loc-field">
            <span>{props.environments.save.namePlaceholder}</span>
            <input
              data-quiet="env-name"
              type="text"
              spellcheck={false}
              autocomplete="off"
              value={name()}
              ref={(input) => queueMicrotask(() => input.select())}
              aria-invalid={props.environments.save.error ? "true" : undefined}
              onInput={(event) => setName(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  save()
                }
              }}
            />
          </label>
          <Show when={props.environments.save.error}>
            <p class="q-loc-problem" role="alert" data-quiet="env-save-error">
              {props.environments.save.error}
            </p>
          </Show>
          <div class="q-loc-links">
            <button type="button" class="q-loc-link" data-quiet="env-save-confirm" disabled={props.environments.save.busy || name().trim() === ""} onClick={save}>
              {props.environments.save.confirm}
            </button>
            <button type="button" class="q-loc-link" disabled={props.environments.save.busy} onClick={() => setNaming(false)}>
              {props.environments.save.cancel}
            </button>
          </div>
        </div>
      </Show>
    </section>
  )
}

/** The branch name typed for a worktree; empty means it comes from the task. */
function BranchField(props: { place: QuietPlaceModel; onDone: () => void }) {
  return (
    <>
      <label class="q-loc-field">
        <span>{props.place.copy.branchLabel}</span>
        <input
          class="q-mono"
          data-quiet="place-branch"
          type="text"
          spellcheck={false}
          autocomplete="off"
          autocapitalize="off"
          placeholder={props.place.copy.branchPlaceholder}
          value={props.place.newBranch}
          aria-invalid={props.place.copy.problem ? "true" : undefined}
          onInput={(event) => props.place.onNewBranch(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !props.place.copy.problem) {
              event.preventDefault()
              props.onDone()
            }
          }}
        />
      </label>
      <Show when={props.place.copy.problem}>
        <p class="q-loc-problem" role="alert">
          {props.place.copy.problem}
        </p>
      </Show>
    </>
  )
}

function Option(props: {
  mode: string
  checked: boolean
  label: string
  hint?: string
  disabled?: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      class="q-loc-option"
      role="radio"
      aria-checked={props.checked}
      disabled={props.disabled}
      data-quiet={`place-${props.mode}`}
      onClick={() => props.onSelect()}
    >
      <span class="q-loc-dot" aria-hidden="true" />
      <span class="q-ellipsis">{props.label}</span>
      <Show when={props.hint}>
        <span class="q-mono q-muted q-ellipsis q-loc-hint">{props.hint}</span>
      </Show>
    </button>
  )
}

function NewWorktree(props: {
  place: QuietPlaceModel
  picking: boolean
  setPicking: (value: boolean) => void
  onDone: () => void
}) {
  return (
    <div class="q-loc-sub" data-quiet="place-new-fields">
      <label class="q-loc-field">
        <span>{props.place.copy.branchLabel}</span>
        <input
          class="q-mono"
          data-quiet="place-branch"
          type="text"
          spellcheck={false}
          autocomplete="off"
          autocapitalize="off"
          placeholder={props.place.copy.branchPlaceholder}
          value={props.place.newBranch}
          aria-invalid={props.place.copy.problem ? "true" : undefined}
          onInput={(event) => props.place.onNewBranch(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !props.place.copy.problem) {
              event.preventDefault()
              props.onDone()
            }
          }}
        />
      </label>
      <Show when={props.place.copy.problem}>
        <p class="q-loc-problem" role="alert">
          {props.place.copy.problem}
        </p>
      </Show>
      <div class="q-loc-field">
        <span>{props.place.copy.baseLabel}</span>
        <button
          type="button"
          class="q-loc-base q-mono"
          data-quiet="place-base"
          aria-haspopup="listbox"
          aria-expanded={props.picking}
          onClick={() => props.setPicking(!props.picking)}
        >
          <span class="q-ellipsis">{props.place.base ?? props.place.copy.baseCurrent}</span>{" "}
          <span class="q-loc-caret">▾</span>
        </button>
      </div>
      <Show when={props.picking}>
        <BasePicker
          place={props.place}
          onPick={(branch) => {
            props.place.onBase(branch)
            props.setPicking(false)
          }}
        />
      </Show>
    </div>
  )
}

function BasePicker(props: { place: QuietPlaceModel; onPick: (branch: string | undefined) => void }) {
  const [search, setSearch] = createSignal("")
  const [state, setState] = createSignal<{ items: readonly string[]; loading: boolean }>({ items: [], loading: true })

  createEffect(
    on(search, (text) => {
      const controller = new AbortController()
      setState((current) => ({ ...current, loading: true }))

      const timer = setTimeout(
        () =>
          void props.place.branches(text.trim(), controller.signal).then(
            (items) => !controller.signal.aborted && setState({ items, loading: false }),
            () => !controller.signal.aborted && setState({ items: [], loading: false }),
          ),
        text ? SEARCH_DELAY_MS : 0,
      )

      onCleanup(() => {
        clearTimeout(timer)
        controller.abort()
      })
    }),
  )

  return (
    <div class="q-loc-list" data-quiet="place-base-list">
      <input
        class="q-loc-filter"
        type="text"
        spellcheck={false}
        autocomplete="off"
        placeholder={props.place.copy.baseSearch}
        aria-label={props.place.copy.baseSearch}
        ref={(input) => queueMicrotask(() => input.focus())}
        value={search()}
        onInput={(event) => setSearch(event.currentTarget.value)}
      />
      <div role="listbox" class="q-loc-items">
        <Show when={!search()}>
          <button
            type="button"
            role="option"
            class="q-loc-row"
            aria-selected={props.place.base === undefined}
            onClick={() => props.onPick(undefined)}
          >
            <span class="q-ellipsis">{props.place.copy.baseCurrent}</span>
          </button>
        </Show>
        <For each={state().items}>
          {(branch) => (
            <button
              type="button"
              role="option"
              class="q-loc-row"
              aria-selected={props.place.base === branch}
              onClick={() => props.onPick(branch)}
            >
              <span class="q-ellipsis q-mono">{branch}</span>
            </button>
          )}
        </For>
        <Show when={!state().loading && state().items.length === 0}>
          <p class="q-loc-note">{props.place.copy.baseEmpty}</p>
        </Show>
        <Show when={state().loading && state().items.length === 0}>
          <p class="q-loc-note">{props.place.copy.baseLoading}</p>
        </Show>
      </div>
    </div>
  )
}

import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import { ChipTrigger, ChoiceList, Field, Inline, LinkButton, OptionList, Popover, Stack, Text, TextField } from "@molly/quiet-kit"
import type { QuietEnvironmentsModel, QuietPlaceModel } from "./model"
import { RECENT_LIMIT, searchPlaces } from "./places"
import { BranchIcon } from "./icons"
import "./location.css"

const SEARCH_DELAY_MS = 150

/**
 * The one place chip of the start screen: where the session runs. Its popover chooses a recent folder or repository, any
 * folder, a worktree of the chosen repository, or a saved environment. Escape or focus leaving closes the popover.
 */
export function QuietLocation(props: { place: QuietPlaceModel }) {
  return (
    <Inline gap={2} class="q-loc" quiet="location">
      <QuietPlace place={props.place} />
    </Inline>
  )
}

function QuietPlace(props: { place: QuietPlaceModel }) {
  const [open, setOpen] = createSignal(false)
  const [picking, setPicking] = createSignal(false)

  const close = (focus = true) => {
    if (!open()) return
    setOpen(false)
    setPicking(false)

    if (focus) props.place.onDone?.()
  }

  const show = () => {
    props.place.environments?.onOpen?.()
    setOpen(true)
  }

  // The project search key opens the popover in place of the old project dialog. The ask stays pending until the popover
  // takes it, so one made before this mounts is not lost and a remount does not open it again.
  createEffect(
    on(
      () => props.place.openRequested ?? false,
      (asked) => {
        if (!asked) return
        props.place.onOpenRequest?.()
        show()
      },
    ),
  )

  const choose = (mode: "new" | "existing") => {
    if (mode === "new") props.place.onNew()
    else {
      const first = props.place.existing.find((item) => item.selected) ?? props.place.existing[0]

      if (first) props.place.onExisting(first.id)
    }
  }

  const worktreeMode = () => (props.place.mode === "new" || props.place.mode === "existing" ? props.place.mode : "")

  return (
    // The composer card clips what overflows it, so the popover hangs from the chip's box in the Quiet root.
    // A press elsewhere closes it without moving focus (the press is going somewhere); Escape closes the list of bases first.
    <Popover
      open={open()}
      onClose={() => close(false)}
      anchor="trigger"
      placement="top"
      align="start"
      surface="panel"
      width={380}
      role="dialog"
      label={props.place.copy.title}
      quiet="place-popover"
      closeOnBlur
      onEscape={() => {
        if (!picking()) return

        setPicking(false)

        return true
      }}
      trigger={
        <ChipTrigger
          label={props.place.label}
          tail={props.place.tail}
          icon={<BranchIcon size={13} />}
          popup="dialog"
          expanded={open()}
          aria-label={props.place.copy.trigger}
          data-action="prompt-worktree"
          data-mode={props.place.mode}
          onClick={() => (open() ? close(false) : show())}
        />
      }
    >
      <Stack gap={3}>
        <Folders place={props.place} close={() => close()} />
        {/* A chosen environment brings its own worktrees (one line below); a folder above leaves it for these choices. */}
        <Show when={props.place.runIn && props.place.mode !== "environment"}>
          <Stack gap={2} class="q-loc-section" quiet="place-worktree">
            <Text as="div" size="heading" role="heading" aria-level={3}>
              {props.place.copy.worktree}
            </Text>
            <ChoiceList
              label={props.place.copy.worktree}
              dense
              activation="click"
              value={worktreeMode()}
              onChange={choose}
              items={[
                {
                  value: "new",
                  title: props.place.copy.fresh,
                  quiet: "place-new",
                  children: () => <NewWorktree place={props.place} picking={picking()} setPicking={setPicking} onDone={() => close()} />,
                },
                {
                  value: "existing",
                  title: props.place.copy.existing,
                  disabled: props.place.existing.length === 0,
                  quiet: "place-existing",
                  children: () => <ExistingWorktrees place={props.place} onDone={() => close()} />,
                },
              ]}
            />
          </Stack>
        </Show>
        <Show when={props.place.environments}>
          {(environments) => <Environments place={props.place} environments={environments()} close={() => close()} />}
        </Show>
      </Stack>
    </Popover>
  )
}

/** The recent folders and repositories, searchable once there are more than fit, and the way to any other folder. */
function Folders(props: { place: QuietPlaceModel; close: () => void }) {
  const [search, setSearch] = createSignal("")

  const rows = () => searchPlaces(props.place.recent, search())

  return (
    <Stack gap={2} quiet="place-folders">
      <Text as="div" size="heading" role="heading" aria-level={2}>
        {props.place.copy.title}
      </Text>
      <Show when={props.place.recent.length > 0}>
        <OptionList
          quiet="place-recent-list"
          label={props.place.copy.recent}
          search={props.place.recent.length > RECENT_LIMIT ? { label: props.place.copy.search, value: search(), onInput: setSearch } : undefined}
          options={rows().map((row) => ({
            label: row.name,
            hint: row.hint,
            hintClip: row.clip,
            selected: row.selected,
            quiet: "place-recent",
            onSelect: () => {
              props.place.onRecent(row.id)
              props.close()
            },
          }))}
          note={rows().length === 0 ? props.place.copy.searchEmpty : undefined}
        />
      </Show>
      <Inline gap={3} wrap>
        <LinkButton
          tone="muted"
          quiet="place-browse"
          onClick={() => {
            props.close()
            props.place.onBrowse()
          }}
        >
          {props.place.copy.browse}
        </LinkButton>
      </Inline>
    </Stack>
  )
}

function ExistingWorktrees(props: { place: QuietPlaceModel; onDone: () => void }) {
  return (
    <Show
      when={props.place.existing.length > 0}
      fallback={
        <Text as="p" size="caption" tone="muted">
          {props.place.copy.existingEmpty}
        </Text>
      }
    >
      <ChoiceList
        label={props.place.copy.existing}
        dense
        activation="click"
        value={props.place.existing.find((item) => item.selected)?.id ?? ""}
        onChange={(id) => {
          props.place.onExisting(id)
          props.onDone()
        }}
        items={props.place.existing.map((item) => ({ value: item.id, title: item.name, quiet: "existing-worktree" }))}
      />
    </Show>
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
    <Stack gap={2} class="q-loc-section" quiet="env-section">
      <Text as="div" size="heading" role="heading" aria-level={3}>
        {props.environments.title}
      </Text>
      <Show when={props.environments.rows.length > 0}>
        <ChoiceList
          label={props.environments.title}
          dense
          activation="click"
          value={props.environments.rows.find((row) => row.selected)?.id ?? ""}
          onChange={(id) => {
            props.environments.onSelect(id)
            props.close()
          }}
          items={props.environments.rows.map((row) => ({
            value: row.id,
            title: row.name,
            hint: (
              <Text size="caption" tone="muted" clip class="q-loc-hint">
                {row.hint}
              </Text>
            ),
            quiet: "env-row",
            data: { env: row.id },
          }))}
        />
      </Show>
      <Show when={props.environments.summary}>
        <Text as="p" size="mono" tone="muted" class="q-loc-note" quiet="env-summary">
          {props.environments.summary}
        </Text>
      </Show>
      <Show when={props.environments.worktree}>
        {(worktree) => (
          <Inline gap={2} wrap class="q-loc-note" quiet="env-worktree" data-skipped={worktree().skipped ? "" : undefined}>
            <Text size="mono" tone="muted">
              {worktree().label}
            </Text>
            <LinkButton tone="muted" quiet="env-worktree-toggle" onClick={() => worktree().onToggle()}>
              {worktree().toggle}
            </LinkButton>
          </Inline>
        )}
      </Show>
      <Show when={props.environments.hasWorktree}>
        <Stack gap={2} class="q-loc-sub">
          <BranchRow place={props.place} onDone={props.close} />
        </Stack>
      </Show>
      <Show
        when={naming()}
        fallback={
          <Inline gap={3} wrap>
            <LinkButton
              tone="muted"
              quiet="env-save"
              onClick={() => {
                setName(props.environments.save.suggested)
                setNaming(true)
              }}
            >
              {props.environments.save.label}
            </LinkButton>
            <LinkButton tone="muted" quiet="env-manage" onClick={() => props.environments.manage.onSelect()}>
              {props.environments.manage.label}
            </LinkButton>
          </Inline>
        }
      >
        <Stack gap={2} class="q-loc-sub" quiet="env-save-form">
          <TextField
            labelled
            layout="row"
            width="fill"
            label={props.environments.save.namePlaceholder}
            quiet="env-name"
            value={name()}
            onInput={setName}
            error={props.environments.save.error}
            invalidTone="warn"
            autofocus
            autoselect
            onSubmit={save}
          />
          <Inline gap={3} wrap>
            <LinkButton tone="muted" quiet="env-save-confirm" disabled={props.environments.save.busy || name().trim() === ""} onClick={save}>
              {props.environments.save.confirm}
            </LinkButton>
            <LinkButton tone="muted" disabled={props.environments.save.busy} onClick={() => setNaming(false)}>
              {props.environments.save.cancel}
            </LinkButton>
          </Inline>
        </Stack>
      </Show>
    </Stack>
  )
}

/** The branch name typed for a worktree; empty means it comes from the task. A name that git refuses is told, not blocked. */
function BranchRow(props: { place: QuietPlaceModel; onDone: () => void }) {
  return (
    <TextField
      labelled
      layout="row"
      width="fill"
      mono
      label={props.place.copy.branchLabel}
      quiet="place-branch"
      autocapitalize="off"
      placeholder={props.place.copy.branchPlaceholder}
      value={props.place.newBranch}
      error={props.place.copy.problem}
      invalidTone="warn"
      onInput={(value) => props.place.onNewBranch(value)}
      onSubmit={() => !props.place.copy.problem && props.onDone()}
    />
  )
}

function NewWorktree(props: {
  place: QuietPlaceModel
  picking: boolean
  setPicking: (value: boolean) => void
  onDone: () => void
}) {
  return (
    <Stack gap={2} quiet="place-new-fields">
      <BranchRow place={props.place} onDone={props.onDone} />
      <Field layout="row" label={props.place.copy.baseLabel}>
        <ChipTrigger
          fill
          mono
          label={props.place.base ?? props.place.copy.baseCurrent}
          popup="listbox"
          expanded={props.picking}
          quiet="place-base"
          onClick={() => props.setPicking(!props.picking)}
        />
      </Field>
      <Show when={props.picking}>
        <BasePicker
          place={props.place}
          onPick={(branch) => {
            props.place.onBase(branch)
            props.setPicking(false)
          }}
        />
      </Show>
    </Stack>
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

  const options = () => [
    ...(search() ? [] : [{ label: props.place.copy.baseCurrent, selected: props.place.base === undefined, onSelect: () => props.onPick(undefined) }]),
    ...state().items.map((branch) => ({ label: branch, mono: true, selected: props.place.base === branch, onSelect: () => props.onPick(branch) })),
  ]

  return (
    <OptionList
      quiet="place-base-list"
      label={props.place.copy.baseLabel}
      search={{ label: props.place.copy.baseSearch, value: search(), onInput: setSearch }}
      options={options()}
      note={!state().loading && state().items.length === 0 ? props.place.copy.baseEmpty : state().loading && state().items.length === 0 ? props.place.copy.baseLoading : undefined}
    />
  )
}

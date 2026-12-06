import { createSignal, For, Index, Match, onMount, Show, Switch as SwitchBlock } from "solid-js"
import { MollyEnvironments } from "@opencode/schema/molly-environments"
import { useLanguage } from "@/runtime/i18n/language"
import { WarningIcon } from "../shell/icons"
import { Dropdown, ErrorLine, Mono, Notice, Row, SectionHead, Switch } from "../settings/parts"
import { ModelPicker } from "../settings/models"
import { failureMessage, type Environment, type EnvironmentInput, type ImportResult, type List, type Presets, type Settings } from "./client"
import {
  blankForm,
  checkForm,
  duplicateOf,
  environmentRows,
  formFromEnvironment,
  formFromLocal,
  importOutcome,
  importable,
  initialSelection,
  inputFromForm,
  presetSummary,
  rowSummary,
  selectedKeys,
  settingsFromForm,
  toggled,
  withModel,
  type EditorForm,
  type FolderForm,
  type ModelChoice,
  type Problem,
  type SummaryLabels,
} from "./view"
import "../settings/settings.css"
import "./environments.css"

/** Which of the page's three views is open. The editor starts from a form; the Lab opens one directly. */
export type Mode = { type: "list" } | { type: "edit"; form: EditorForm } | { type: "import" }

/** What the page asks of the server (`data.ts`) or of a memory (the Lab). Each one resolves when the write is done and the list shown is new. */
export type EnvironmentsActions = {
  save: (input: EnvironmentInput) => Promise<void>
  setLocal: (settings: Settings) => Promise<void>
  remove: (id: string) => Promise<void>
  presets: () => Promise<Presets>
  importKeys: (keys: readonly string[]) => Promise<ImportResult>
  /** The folder the system dialog returns; nothing when it is cancelled. */
  pickFolder: () => Promise<string | undefined>
}

export type EnvironmentsProps = {
  list: List
  models: readonly ModelChoice[]
  /** The system's folder dialog exists (the desktop app); without it a path is typed. */
  canPick: boolean
  initial?: Mode
  actions: EnvironmentsActions
}

export const noEnvironmentsActions: EnvironmentsActions = {
  save: async () => {},
  setLocal: async () => {},
  remove: async () => {},
  presets: async () => ({ presets: [], skipped: [] }),
  importKeys: async () => ({ imported: [], skipped: [] }),
  pickFolder: async () => undefined,
}

type Translate = ReturnType<typeof useLanguage>["t"]

const summaryLabels = (t: Translate): SummaryLabels => ({
  projectFolder: t("quiet.environments.summary.projectFolder"),
  folders: (count) => t(count === 1 ? "quiet.environments.summary.folder" : "quiet.environments.summary.folders", { count }),
  worktree: t("quiet.environments.summary.worktree"),
  direct: t("quiet.environments.summary.direct"),
})

const problemText = (problem: Problem, t: Translate) =>
  problem.kind === "branch"
    ? t(`quiet.environments.problem.branch.${problem.reason}`, { branch: problem.branch })
    : t(`quiet.environments.problem.${problem.kind}`)

/** The folder's last part, for a button's name. */
const base = (path: string) => path.split("/").filter(Boolean).at(-1) ?? path

/**
 * Settings, Environments: the presets a session starts from. The list with its actions, the editor and the Claude Desktop
 * import are three views of one page (no dialog); it renders into the settings screen's `main`, like Models.
 */
export function QuietEnvironments(props: EnvironmentsProps) {
  const t = useLanguage().t

  const [mode, setMode] = createSignal<Mode>(props.initial ?? { type: "list" })
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [confirm, setConfirm] = createSignal<string>()

  // One write at a time; the buttons are disabled while it runs. A failure goes to the caller.
  const guard = async <T,>(run: () => Promise<T>): Promise<T> => {
    setBusy(true)

    try {
      return await run()
    } finally {
      setBusy(false)
    }
  }

  // A write started from the list reports its failure under the list.
  const attempt = async (run: () => Promise<void>) => {
    setError(undefined)

    try {
      await guard(run)
    } catch (failure) {
      setError(t("quiet.environments.error.change", { reason: failureMessage(failure) }))
    }
  }

  const locked = () => props.list.error !== undefined

  const environment = (id: string): Environment | undefined => props.list.environments.find((item) => item.id === id)

  const back = () => {
    setError(undefined)
    setConfirm(undefined)
    setMode({ type: "list" })
  }

  const edit = (id: string) => {
    const found = environment(id)

    if (id === MollyEnvironments.LOCAL_ID) setMode({ type: "edit", form: formFromLocal(props.list.local) })
    else if (found) setMode({ type: "edit", form: formFromEnvironment(found) })
  }

  const rows = () => environmentRows(props.list)

  const editing = () => {
    const current = mode()

    return current.type === "edit" ? current.form : undefined
  }

  return (
    <SwitchBlock>
      <Match when={mode().type === "list"}>
        <div class="qs-page" data-page="environments" data-view="list">
          <div class="qs-bench-head">
            <div class="qs-intro" data-quiet="intro">
              <h1>{t("quiet.environments.title")}</h1>
              <div>{t("quiet.environments.description")}</div>
            </div>
            <div class="qs-bench-buttons" data-quiet="headerButtons">
              <button
                type="button"
                data-kind="primary"
                data-quiet="newEnvironment"
                disabled={busy() || locked()}
                onClick={() => setMode({ type: "edit", form: blankForm() })}
              >
                {t("quiet.environments.new")}
              </button>
              <button type="button" data-quiet="importFromClaude" disabled={busy() || locked()} onClick={() => setMode({ type: "import" })}>
                {t("quiet.environments.import")}
              </button>
            </div>
          </div>

          <Show when={props.list.error}>
            {(reason) => (
              <div class="qe-damaged" data-quiet="damaged">
                <Notice tone="warn" icon={<WarningIcon size={14} />}>
                  {t("quiet.environments.damaged")}
                </Notice>
                <Mono small tone="muted">
                  {reason()}
                </Mono>
              </div>
            )}
          </Show>

          <section class="qs-section" data-quiet="environmentsSection">
            <ul class="qe-list" data-quiet="environmentsList" aria-label={t("quiet.environments.list")}>
              <For each={rows()}>
                {(row) => (
                  <li class="qe-item" data-quiet="environmentRow" data-environment={row.id}>
                    <div class="qe-item-main">
                      <div class="qe-item-text">
                        <span class="qe-name">
                          {row.name}
                          <Show when={row.builtin}>
                            <span class="qe-badge" data-quiet="builtinBadge">
                              {t("quiet.environments.builtin")}
                            </span>
                          </Show>
                        </span>
                        <Mono small tone="muted">
                          {rowSummary(row, summaryLabels(t))}
                        </Mono>
                      </div>
                      <div class="qs-links qe-actions">
                        <button
                          type="button"
                          class="qs-link qe-link"
                          data-action="edit"
                          aria-label={t("quiet.environments.edit.label", { name: row.name })}
                          disabled={busy() || locked()}
                          onClick={() => edit(row.id)}
                        >
                          {t("quiet.environments.edit")}
                        </button>
                        <Show when={!row.builtin}>
                          <button
                            type="button"
                            class="qs-link qe-link"
                            data-action="duplicate"
                            aria-label={t("quiet.environments.duplicate.label", { name: row.name })}
                            disabled={busy() || locked()}
                            onClick={() => {
                              const source = environment(row.id)

                              if (source) void attempt(() => props.actions.save(duplicateOf(source, props.list)))
                            }}
                          >
                            {t("quiet.environments.duplicate")}
                          </button>
                          <button
                            type="button"
                            class="qs-link qe-link"
                            data-action="delete"
                            aria-label={t("quiet.environments.delete.label", { name: row.name })}
                            disabled={busy() || locked()}
                            onClick={() => setConfirm(row.id)}
                          >
                            {t("quiet.environments.delete")}
                          </button>
                        </Show>
                      </div>
                    </div>
                    <Show when={confirm() === row.id}>
                      <div class="qs-confirm" role="alertdialog" aria-label={t("quiet.environments.delete.ask", { name: row.name })} data-quiet="deleteConfirm">
                        <Notice tone="warn" icon={<WarningIcon size={14} />}>
                          {t("quiet.environments.delete.ask", { name: row.name })}
                        </Notice>
                        <div>
                          <button
                            type="button"
                            data-danger=""
                            data-action="confirm-delete"
                            disabled={busy()}
                            onClick={() => {
                              setConfirm(undefined)
                              void attempt(() => props.actions.remove(row.id))
                            }}
                          >
                            {t("quiet.environments.delete")}
                          </button>
                          <button type="button" data-action="cancel-delete" onClick={() => setConfirm(undefined)}>
                            {t("quiet.environments.cancel")}
                          </button>
                        </div>
                      </div>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
            <Show when={props.list.environments.length === 0 && !locked()}>
              <div class="qs-empty" data-quiet="empty">
                {t("quiet.environments.empty")}
              </div>
            </Show>
            <ErrorLine message={error()} />
          </section>

          <section class="qs-section" data-quiet="prefixSection">
            <Row
              title={t("quiet.environments.prefix.title")}
              hint={t("quiet.environments.prefix.hint", { pattern: MollyEnvironments.environmentBranch(props.list.branchPrefix, "<task>") })}
            >
              <Mono small tone="strong">
                {props.list.branchPrefix || "—"}
              </Mono>
            </Row>
          </section>
        </div>
      </Match>

      <Match when={editing()}>
        {(form) => (
          <Editor
            initial={form()}
            models={props.models}
            canPick={props.canPick}
            busy={busy()}
            pickFolder={props.actions.pickFolder}
            onBack={back}
            onSave={(next) =>
              guard(() => (next.local ? props.actions.setLocal(settingsFromForm(next)) : props.actions.save(inputFromForm(next)))).then(back)
            }
          />
        )}
      </Match>

      <Match when={mode().type === "import"}>
        <ImportPanel actions={props.actions} onBack={back} />
      </Match>
    </SwitchBlock>
  )
}

/** A view that is not the list takes the keyboard when it opens, so Escape goes back to the list instead of leaving Settings. */
export function takeFocus(back: () => void) {
  return {
    ref: (element: HTMLElement) => queueMicrotask(() => element.focus({ preventScroll: true })),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return

      event.preventDefault()
      back()
    },
  }
}

function BackButton(props: { onClick: () => void }) {
  const t = useLanguage().t

  return (
    <button type="button" class="qs-link qe-link qe-back" data-quiet="back" onClick={props.onClick}>
      ‹ {t("quiet.environments.back")}
    </button>
  )
}

/** A folder: its path (and the system's dialog to change it), or an input for the path where there is no dialog. */
function FolderField(props: {
  path: string
  canPick: boolean
  disabled?: boolean
  label: string
  quiet: string
  onPick: () => void
  onType: (path: string) => void
}) {
  const t = useLanguage().t

  return (
    <Show
      when={props.canPick}
      fallback={
        <input
          class="qs-input qe-path"
          type="text"
          data-quiet={props.quiet}
          aria-label={props.label}
          placeholder="/Users/me/dev/project"
          value={props.path}
          disabled={props.disabled}
          onInput={(event) => props.onType(event.currentTarget.value)}
        />
      }
    >
      <div class="qe-pick">
        <Show when={props.path} fallback={<span class="qs-muted">{t("quiet.environments.folder.none")}</span>}>
          <Mono small tone="strong">
            {props.path}
          </Mono>
        </Show>
        <button type="button" class="qe-btn" data-quiet={props.quiet} aria-label={props.label} disabled={props.disabled} onClick={props.onPick}>
          {props.path ? t("quiet.environments.folder.change") : t("quiet.environments.folder.choose")}
        </button>
      </div>
    </Show>
  )
}

function BranchInput(props: { value: string; label: string; quiet: string; disabled?: boolean; onInput: (value: string) => void }) {
  const t = useLanguage().t

  return (
    <input
      class="qs-input"
      type="text"
      spellcheck={false}
      autocapitalize="off"
      data-quiet={props.quiet}
      aria-label={props.label}
      placeholder={t("quiet.environments.branch.placeholder")}
      value={props.value}
      disabled={props.disabled}
      onInput={(event) => props.onInput(event.currentTarget.value)}
    />
  )
}

function Editor(props: {
  initial: EditorForm
  models: readonly ModelChoice[]
  canPick: boolean
  busy: boolean
  pickFolder: () => Promise<string | undefined>
  onBack: () => void
  onSave: (form: EditorForm) => Promise<void>
}) {
  const t = useLanguage().t

  const [form, setForm] = createSignal(props.initial)
  const [message, setMessage] = createSignal<string>()

  const local = () => form().local

  const update = (next: EditorForm) => {
    setForm(next)
    setMessage(undefined)
  }

  const patchMain = (patch: Partial<FolderForm>) => update({ ...form(), main: { ...form().main, ...patch } })

  const patchExtra = (index: number, patch: Partial<FolderForm>) =>
    update({ ...form(), extra: form().extra.map((item, at) => (at === index ? { ...item, ...patch } : item)) })

  const pickMain = async () => {
    const path = await props.pickFolder()

    if (path) patchMain({ path })
  }

  const pickExtra = async (index: number) => {
    const path = await props.pickFolder()

    if (path) patchExtra(index, { path })
  }

  const addFolder = async () => {
    const path = props.canPick ? await props.pickFolder() : ""

    if (path === undefined) return

    update({ ...form(), extra: [...form().extra, { path, worktree: false, branch: "" }] })
  }

  const variants = () => props.models.find((item) => item.value === form().model)?.variants ?? []
  const efforts = () => [...new Set(["", ...variants(), ...(form().variant ? [form().variant!] : [])])]

  const submit = async () => {
    const problem = checkForm(form())

    if (problem) return setMessage(problemText(problem, t))

    try {
      await props.onSave(form())
    } catch (failure) {
      // The server's own reason, as it wrote it.
      setMessage(failureMessage(failure))
    }
  }

  const focus = takeFocus(props.onBack)

  const title = () => (local() ? t("quiet.environments.editor.local") : form().id ? t("quiet.environments.editor.edit") : t("quiet.environments.editor.new"))

  return (
    <div class="qs-page" data-page="environments" data-view="editor" data-quiet="editor" tabindex="-1" ref={focus.ref} onKeyDown={focus.onKeyDown}>
      <div class="qs-intro" data-quiet="intro">
        <BackButton onClick={props.onBack} />
        <h1>{title()}</h1>
        <Show when={local()}>
          <div>{t("quiet.environments.editor.localHint")}</div>
        </Show>
      </div>

      <section class="qs-section" data-quiet="fieldsSection">
        <Show when={!local()}>
          <Row title={t("quiet.environments.name.title")} hint={t("quiet.environments.name.hint")}>
            <input
              class="qs-input"
              type="text"
              data-quiet="nameInput"
              aria-label={t("quiet.environments.name.title")}
              placeholder={t("quiet.environments.name.placeholder")}
              value={form().name}
              disabled={props.busy}
              onInput={(event) => update({ ...form(), name: event.currentTarget.value })}
            />
          </Row>
          <Row title={t("quiet.environments.folder.title")} hint={t("quiet.environments.folder.hint")}>
            <FolderField
              path={form().main.path}
              canPick={props.canPick}
              disabled={props.busy}
              label={props.canPick ? t("quiet.environments.folder.pick") : t("quiet.environments.folder.path")}
              quiet="mainFolder"
              onPick={() => void pickMain()}
              onType={(path) => patchMain({ path })}
            />
          </Row>
        </Show>
        <Row title={t("quiet.environments.worktree.title")} hint={t("quiet.environments.worktree.hint")}>
          <Switch
            label={t("quiet.environments.worktree.label", { folder: local() ? t("quiet.environments.summary.projectFolder") : base(form().main.path) })}
            checked={form().main.worktree}
            disabled={props.busy}
            onChange={(worktree) => patchMain({ worktree })}
            quiet="mainWorktree"
          />
        </Row>
        <Show when={form().main.worktree}>
          <Row title={t("quiet.environments.branch.title")} hint={t("quiet.environments.branch.hint")}>
            <BranchInput
              value={form().main.branch}
              label={t("quiet.environments.branch.label", { folder: local() ? t("quiet.environments.summary.projectFolder") : base(form().main.path) })}
              quiet="mainBranch"
              disabled={props.busy}
              onInput={(branch) => patchMain({ branch })}
            />
          </Row>
        </Show>
      </section>

      <Show when={!local()}>
        <section class="qs-section" data-quiet="extraSection">
          <SectionHead title={t("quiet.environments.extra.title")} hint={t("quiet.environments.extra.hint")} />
          <Index each={form().extra}>
            {(item, index) => (
              <div class="qe-folder" data-quiet="extraFolder" data-index={index}>
                <div class="qe-folder-head">
                  <FolderField
                    path={item().path}
                    canPick={props.canPick}
                    disabled={props.busy}
                    label={props.canPick ? t("quiet.environments.folder.pick") : t("quiet.environments.folder.path")}
                    quiet="extraPath"
                    onPick={() => void pickExtra(index)}
                    onType={(path) => patchExtra(index, { path })}
                  />
                  <button
                    type="button"
                    class="qs-link qe-link"
                    data-quiet="removeFolder"
                    aria-label={t("quiet.environments.extra.remove.label", { folder: item().path || String(index + 1) })}
                    disabled={props.busy}
                    onClick={() => update({ ...form(), extra: form().extra.filter((_, at) => at !== index) })}
                  >
                    {t("quiet.environments.extra.remove")}
                  </button>
                </div>
                <Row title={t("quiet.environments.worktree.title")} hint={t("quiet.environments.worktree.hint")}>
                  <Switch
                    label={t("quiet.environments.worktree.label", { folder: base(item().path) || String(index + 1) })}
                    checked={item().worktree}
                    disabled={props.busy}
                    onChange={(worktree) => patchExtra(index, { worktree })}
                    quiet="extraWorktree"
                  />
                </Row>
                <Show when={item().worktree}>
                  <Row title={t("quiet.environments.branch.title")} hint={t("quiet.environments.branch.hint")}>
                    <BranchInput
                      value={item().branch}
                      label={t("quiet.environments.branch.label", { folder: base(item().path) || String(index + 1) })}
                      quiet="extraBranch"
                      disabled={props.busy}
                      onInput={(branch) => patchExtra(index, { branch })}
                    />
                  </Row>
                </Show>
              </div>
            )}
          </Index>
          <Show when={form().extra.length === 0}>
            <div class="qs-empty" data-quiet="extraEmpty">
              {t("quiet.environments.extra.none")}
            </div>
          </Show>
          <div>
            <button type="button" class="qe-btn" data-quiet="addFolder" disabled={props.busy} onClick={() => void addFolder()}>
              {t("quiet.environments.extra.add")}
            </button>
          </div>
        </section>
      </Show>

      <section class="qs-section" data-quiet="modelSection">
        <Row title={t("quiet.environments.model.title")} hint={t("quiet.environments.model.hint")}>
          <ModelPicker
            label={t("quiet.environments.model.title")}
            button={form().model ?? t("quiet.environments.model.default")}
            mono={form().model !== null}
            value={form().model}
            options={props.models}
            clear={t("quiet.environments.model.clear")}
            disabled={props.busy}
            onChange={(model) => update(withModel(form(), model, props.models))}
            quiet="modelPicker"
          />
        </Row>
        <Row title={t("quiet.environments.effort.title")} hint={t("quiet.environments.effort.hint")}>
          <Show
            when={form().model && efforts().length > 1}
            fallback={<span class="qs-muted" data-quiet="effortNone">{t("quiet.environments.effort.none")}</span>}
          >
            <span data-quiet="effortPicker">
              <Dropdown
                label={t("quiet.environments.effort.title")}
                items={efforts().map((value) => ({ value, label: value || t("quiet.environments.effort.default") }))}
                value={form().variant ?? ""}
                onChange={(variant) => update({ ...form(), variant: variant || null })}
              />
            </span>
          </Show>
        </Row>
      </section>

      <Show when={message()}>
        {(text) => (
          <div class="qe-message" data-quiet="editorError" role="alert">
            {text()}
          </div>
        )}
      </Show>

      <div class="qs-bench-buttons" data-quiet="editorButtons">
        <button type="button" data-kind="primary" data-quiet="save" disabled={props.busy} onClick={() => void submit()}>
          {t("quiet.environments.save")}
        </button>
        <button type="button" data-quiet="cancel" disabled={props.busy} onClick={props.onBack}>
          {t("quiet.environments.cancel")}
        </button>
      </div>
    </div>
  )
}

type Phase =
  | { type: "loading" }
  | { type: "failed"; reason: string }
  | { type: "ready"; presets: Presets }
  | { type: "done"; imported: number; skipped: { name: string; reason: string }[] }

/** The presets of Claude Desktop with a tick each. The files are read when this opens, not before. */
function ImportPanel(props: { actions: EnvironmentsActions; onBack: () => void }) {
  const t = useLanguage().t

  const [phase, setPhase] = createSignal<Phase>({ type: "loading" })
  const [selection, setSelection] = createSignal<ReadonlySet<string>>(new Set())
  const [working, setWorking] = createSignal(false)

  onMount(async () => {
    try {
      const found = await props.actions.presets()

      setSelection(initialSelection(found.presets))
      setPhase({ type: "ready", presets: found })
    } catch (failure) {
      setPhase({ type: "failed", reason: failureMessage(failure) })
    }
  })

  const ready = () => {
    const current = phase()

    return current.type === "ready" ? current.presets : undefined
  }

  const failed = () => {
    const current = phase()

    return current.type === "failed" ? current.reason : undefined
  }

  const done = () => {
    const current = phase()

    return current.type === "done" ? current : undefined
  }

  const keys = () => selectedKeys(ready()?.presets ?? [], selection())

  const run = async () => {
    setWorking(true)

    try {
      const result = importOutcome(await props.actions.importKeys(keys()))

      setPhase({ type: "done", ...result })
    } catch (failure) {
      setPhase({ type: "failed", reason: failureMessage(failure) })
    } finally {
      setWorking(false)
    }
  }

  const focus = takeFocus(props.onBack)

  return (
    <div class="qs-page" data-page="environments" data-view="import" data-quiet="importPanel" tabindex="-1" ref={focus.ref} onKeyDown={focus.onKeyDown}>
      <div class="qs-intro" data-quiet="intro">
        <BackButton onClick={props.onBack} />
        <h1>{t("quiet.environments.import.title")}</h1>
        <div>{t("quiet.environments.import.hint")}</div>
        <div data-quiet="importWritable">{t("quiet.environments.import.writable")}</div>
      </div>

      <SwitchBlock>
        <Match when={phase().type === "loading"}>
          <div class="qs-empty" role="status">
            {t("quiet.environments.import.loading")}
          </div>
        </Match>

        <Match when={failed()}>
          {(reason) => (
            <div class="qe-message" data-quiet="importError" role="alert">
              {t("quiet.environments.import.failed", { reason: reason() })}
            </div>
          )}
        </Match>

        <Match when={ready()}>
          {(found) => (
            <section class="qs-section" data-quiet="presetsSection">
              <Show when={found().presets.length === 0}>
                <div class="qs-empty" data-quiet="presetsEmpty">
                  {t("quiet.environments.import.none")}
                </div>
              </Show>
              <ul class="qe-list" data-quiet="presetsList">
                <For each={found().presets}>
                  {(preset) => (
                    <li class="qe-item" data-quiet="presetRow" data-key={preset.key} data-disabled={importable(preset) ? undefined : ""}>
                      <label class="qe-check">
                        <input
                          type="checkbox"
                          data-quiet="presetCheckbox"
                          aria-label={t("quiet.environments.import.pick", { name: preset.name })}
                          checked={selection().has(preset.key)}
                          disabled={!importable(preset) || working()}
                          onChange={() => setSelection(toggled(selection(), preset))}
                        />
                        <span class="qe-item-text">
                          <span class="qe-name">{preset.name}</span>
                          <Mono small tone="muted">
                            {presetSummary(preset, summaryLabels(t))}
                          </Mono>
                          <Show when={preset.account}>
                            {(account) => (
                              <Mono small tone="muted">
                                {t("quiet.environments.import.account", { account: account() })}
                              </Mono>
                            )}
                          </Show>
                          <span class="qe-folders" data-quiet="presetFolders">
                            <span class="qs-muted">{t("quiet.environments.import.folders")}</span>
                            <For each={[preset.cwd, ...preset.additionalFolders]}>
                              {(folder) => (
                                <Mono small tone="muted">
                                  {folder}
                                </Mono>
                              )}
                            </For>
                          </span>
                          <Show when={preset.problem}>
                            {(problem) => (
                              <span class="qs-warn" data-quiet="presetProblem">
                                {problem()}
                              </span>
                            )}
                          </Show>
                          <Show when={preset.note}>
                            {(note) => (
                              <Mono small tone="muted">
                                <span data-quiet="presetNote">{note()}</span>
                              </Mono>
                            )}
                          </Show>
                        </span>
                      </label>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={found().skipped.length > 0}>
                <div class="qe-skipped" data-quiet="presetsSkipped">
                  <span class="qe-skipped-title">{t("quiet.environments.import.skipped", { count: found().skipped.length })}</span>
                  <For each={found().skipped}>
                    {(item) => (
                      <span class="qs-muted">
                        {item.name}: {item.reason}
                      </span>
                    )}
                  </For>
                </div>
              </Show>
              <div class="qs-bench-buttons" data-quiet="importButtons">
                <button
                  type="button"
                  data-kind="primary"
                  data-quiet="importGo"
                  disabled={working() || keys().length === 0}
                  onClick={() => void run()}
                >
                  {t("quiet.environments.import.go", { count: keys().length })}
                </button>
                <button type="button" data-quiet="cancel" disabled={working()} onClick={props.onBack}>
                  {t("quiet.environments.cancel")}
                </button>
              </div>
            </section>
          )}
        </Match>

        <Match when={done()}>
          {(result) => (
            <section class="qs-section" data-quiet="importResult">
              <div class="qe-result" role="status">
                {t("quiet.environments.import.done", { count: result().imported })}
              </div>
              <Show when={result().skipped.length > 0}>
                <div class="qe-skipped" data-quiet="importNotImported">
                  <span class="qe-skipped-title">{t("quiet.environments.import.notImported", { count: result().skipped.length })}</span>
                  <For each={result().skipped}>
                    {(item) => (
                      <span class="qs-muted">
                        {item.name}: {item.reason}
                      </span>
                    )}
                  </For>
                </div>
              </Show>
              <div class="qs-bench-buttons">
                <button type="button" data-kind="primary" data-quiet="importDone" onClick={props.onBack}>
                  {t("quiet.environments.import.close")}
                </button>
              </div>
            </section>
          )}
        </Match>
      </SwitchBlock>
    </div>
  )
}

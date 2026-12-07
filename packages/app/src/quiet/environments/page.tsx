import { createSignal, For, Index, Match, onMount, Show, Switch as SwitchBlock } from "solid-js"
import { MollyEnvironments } from "@opencode/schema/molly-environments"
import { useLanguage } from "@/runtime/i18n/language"
import { WarningIcon } from "@molly/quiet-kit/icons"
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Inline,
  LinkButton,
  List,
  ListItem,
  Mono,
  Notice,
  Row,
  RowGroup,
  Section,
  Select,
  SettingsPage,
  Stack,
  Text,
  TextField,
  Toggle,
} from "@molly/quiet-kit"
import { ModelPicker } from "../settings/models"
import { environmentRepos } from "../location/places"
import { failureMessage, type Environment, type EnvironmentInput, type ImportResult, type List as EnvironmentList, type Presets, type Settings } from "./client"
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
  list: EnvironmentList
  models: readonly ModelChoice[]
  /** The system's folder dialog exists (the desktop app); without it a path is typed. */
  canPick: boolean
  initial?: Mode
  actions: EnvironmentsActions
  /** The name of the repository (the known project) a folder is in; absent where the server's projects are not at hand. */
  repo?: (path: string) => string | undefined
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

  // Which repository a saved environment works in, and the others its extra folders are in.
  const repoLine = (id: string) => {
    const found = environment(id)

    if (!found || !props.repo) return undefined
    const repos = environmentRepos(found.target, props.repo)

    return [
      t("quiet.environments.repo", { repo: repos.main }),
      ...(repos.extras.length > 0 ? [t("quiet.environments.repo.extra", { repos: repos.extras.join(", ") })] : []),
    ].join(" · ")
  }

  const editing = () => {
    const current = mode()

    return current.type === "edit" ? current.form : undefined
  }

  return (
    <SwitchBlock>
      <Match when={mode().type === "list"}>
        <SettingsPage
          page="environments"
          data-view="list"
          title={t("quiet.environments.title")}
          description={t("quiet.environments.description")}
          actions={
            <>
              <Button
                variant="primary"
                quiet="newEnvironment"
                disabled={busy() || locked()}
                onClick={() => setMode({ type: "edit", form: blankForm() })}
              >
                {t("quiet.environments.new")}
              </Button>
              <Button quiet="importFromClaude" disabled={busy() || locked()} onClick={() => setMode({ type: "import" })}>
                {t("quiet.environments.import")}
              </Button>
            </>
          }
        >
          <Show when={props.list.error}>
            {(reason) => (
              <Stack gap={1} quiet="damaged">
                <Notice tone="warning" icon={<WarningIcon size={14} />}>
                  {t("quiet.environments.damaged")}
                </Notice>
                <Mono tone="muted" class="qe-wrap">
                  {reason()}
                </Mono>
              </Stack>
            )}
          </Show>

          <Section quiet="environmentsSection">
            <List divided quiet="environmentsList" label={t("quiet.environments.list")}>
              <For each={rows()}>
                {(row) => (
                  <ListItem
                    quiet="environmentRow"
                    data-environment={row.id}
                    title={row.name}
                    meta={
                      <Show when={row.builtin}>
                        <Badge quiet="builtinBadge">{t("quiet.environments.builtin")}</Badge>
                      </Show>
                    }
                    description={
                      <Stack gap={1}>
                        <Mono tone="muted" class="qe-wrap">
                          {rowSummary(row, summaryLabels(t))}
                        </Mono>
                        <Show when={repoLine(row.id)}>
                          {(line) => (
                            <Text size="caption" tone="muted" quiet="environmentRepo">
                              {line()}
                            </Text>
                          )}
                        </Show>
                      </Stack>
                    }
                    actions={
                      <Inline gap={2}>
                        <Button
                          variant="ghost"
                          data-action="edit"
                          aria-label={t("quiet.environments.edit.label", { name: row.name })}
                          disabled={busy() || locked()}
                          onClick={() => edit(row.id)}
                        >
                          {t("quiet.environments.edit")}
                        </Button>
                        <Show when={!row.builtin}>
                          <Button
                            variant="ghost"
                            data-action="duplicate"
                            aria-label={t("quiet.environments.duplicate.label", { name: row.name })}
                            disabled={busy() || locked()}
                            onClick={() => {
                              const source = environment(row.id)

                              if (source) void attempt(() => props.actions.save(duplicateOf(source, props.list)))
                            }}
                          >
                            {t("quiet.environments.duplicate")}
                          </Button>
                          <Button
                            variant="ghost"
                            data-action="delete"
                            aria-label={t("quiet.environments.delete.label", { name: row.name })}
                            disabled={busy() || locked()}
                            onClick={() => setConfirm(row.id)}
                          >
                            {t("quiet.environments.delete")}
                          </Button>
                        </Show>
                      </Inline>
                    }
                  >
                    <Show when={confirm() === row.id}>
                      <Stack gap={2} quiet="deleteConfirm" role="alertdialog" aria-label={t("quiet.environments.delete.ask", { name: row.name })}>
                        <Notice tone="warning" icon={<WarningIcon size={14} />}>
                          {t("quiet.environments.delete.ask", { name: row.name })}
                        </Notice>
                        <Inline gap={2}>
                          <Button
                            variant="danger"
                            data-action="confirm-delete"
                            disabled={busy()}
                            onClick={() => {
                              setConfirm(undefined)
                              void attempt(() => props.actions.remove(row.id))
                            }}
                          >
                            {t("quiet.environments.delete")}
                          </Button>
                          <Button data-action="cancel-delete" onClick={() => setConfirm(undefined)}>
                            {t("quiet.environments.cancel")}
                          </Button>
                        </Inline>
                      </Stack>
                    </Show>
                  </ListItem>
                )}
              </For>
            </List>
            <Show when={props.list.environments.length === 0 && !locked()}>
              <EmptyState quiet="empty">{t("quiet.environments.empty")}</EmptyState>
            </Show>
            <Show when={error()}>{(message) => <Notice tone="danger">{message()}</Notice>}</Show>
          </Section>

          <Section quiet="prefixSection">
            <Row
              title={t("quiet.environments.prefix.title")}
              description={t("quiet.environments.prefix.hint", { pattern: MollyEnvironments.environmentBranch(props.list.branchPrefix, "<task>") })}
            >
              <Mono tone="strong">{props.list.branchPrefix || "—"}</Mono>
            </Row>
          </Section>
        </SettingsPage>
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
    <LinkButton quiet="back" onClick={props.onClick}>
      ‹ {t("quiet.environments.back")}
    </LinkButton>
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
        <TextField
          quiet={props.quiet}
          label={props.label}
          mono
          width="lg"
          placeholder="/Users/me/dev/project"
          value={props.path}
          disabled={props.disabled}
          onInput={props.onType}
        />
      }
    >
      <Inline gap={2} wrap>
        <Show when={props.path} fallback={<Text size="small" tone="muted">{t("quiet.environments.folder.none")}</Text>}>
          <Mono tone="strong" class="qe-wrap">
            {props.path}
          </Mono>
        </Show>
        <Button quiet={props.quiet} aria-label={props.label} disabled={props.disabled} onClick={props.onPick}>
          {props.path ? t("quiet.environments.folder.change") : t("quiet.environments.folder.choose")}
        </Button>
      </Inline>
    </Show>
  )
}

function BranchInput(props: { value: string; label: string; quiet: string; disabled?: boolean; onInput: (value: string) => void }) {
  const t = useLanguage().t

  return (
    <TextField
      quiet={props.quiet}
      label={props.label}
      width="md"
      autocapitalize="off"
      placeholder={t("quiet.environments.branch.placeholder")}
      value={props.value}
      disabled={props.disabled}
      onInput={props.onInput}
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
    <SettingsPage
      page="environments"
      data-view="editor"
      quiet="editor"
      tabindex="-1"
      ref={focus.ref}
      onKeyDown={focus.onKeyDown}
      title={title()}
      description={local() ? t("quiet.environments.editor.localHint") : undefined}
      actions={<BackButton onClick={props.onBack} />}
    >
      <Section quiet="fieldsSection">
        <Show when={!local()}>
          <Row title={t("quiet.environments.name.title")} description={t("quiet.environments.name.hint")}>
            <TextField
              quiet="nameInput"
              label={t("quiet.environments.name.title")}
              placeholder={t("quiet.environments.name.placeholder")}
              value={form().name}
              disabled={props.busy}
              onInput={(name) => update({ ...form(), name })}
            />
          </Row>
          <Row title={t("quiet.environments.folder.title")} description={t("quiet.environments.folder.hint")}>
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
        <Row title={t("quiet.environments.worktree.title")} description={t("quiet.environments.worktree.hint")}>
          <Toggle
            label={t("quiet.environments.worktree.label", { folder: local() ? t("quiet.environments.summary.projectFolder") : base(form().main.path) })}
            checked={form().main.worktree}
            disabled={props.busy}
            onChange={(worktree) => patchMain({ worktree })}
            quiet="mainWorktree"
          />
        </Row>
        <Show when={form().main.worktree}>
          <Row title={t("quiet.environments.branch.title")} description={t("quiet.environments.branch.hint")}>
            <BranchInput
              value={form().main.branch}
              label={t("quiet.environments.branch.label", { folder: local() ? t("quiet.environments.summary.projectFolder") : base(form().main.path) })}
              quiet="mainBranch"
              disabled={props.busy}
              onInput={(branch) => patchMain({ branch })}
            />
          </Row>
        </Show>
      </Section>

      <Show when={!local()}>
        <Section quiet="extraSection" title={t("quiet.environments.extra.title")} description={t("quiet.environments.extra.hint")}>
          <Index each={form().extra}>
            {(item, index) => (
              <Stack quiet="extraFolder" data-index={index}>
                <Card>
                  <Inline gap={3} wrap justify="between">
                    <FolderField
                      path={item().path}
                      canPick={props.canPick}
                      disabled={props.busy}
                      label={props.canPick ? t("quiet.environments.folder.pick") : t("quiet.environments.folder.path")}
                      quiet="extraPath"
                      onPick={() => void pickExtra(index)}
                      onType={(path) => patchExtra(index, { path })}
                    />
                    <Button
                      variant="ghost"
                      quiet="removeFolder"
                      aria-label={t("quiet.environments.extra.remove.label", { folder: item().path || String(index + 1) })}
                      disabled={props.busy}
                      onClick={() => update({ ...form(), extra: form().extra.filter((_, at) => at !== index) })}
                    >
                      {t("quiet.environments.extra.remove")}
                    </Button>
                  </Inline>
                  <RowGroup divided>
                    <Row title={t("quiet.environments.worktree.title")} description={t("quiet.environments.worktree.hint")}>
                      <Toggle
                        label={t("quiet.environments.worktree.label", { folder: base(item().path) || String(index + 1) })}
                        checked={item().worktree}
                        disabled={props.busy}
                        onChange={(worktree) => patchExtra(index, { worktree })}
                        quiet="extraWorktree"
                      />
                    </Row>
                    <Show when={item().worktree}>
                      <Row title={t("quiet.environments.branch.title")} description={t("quiet.environments.branch.hint")}>
                        <BranchInput
                          value={item().branch}
                          label={t("quiet.environments.branch.label", { folder: base(item().path) || String(index + 1) })}
                          quiet="extraBranch"
                          disabled={props.busy}
                          onInput={(branch) => patchExtra(index, { branch })}
                        />
                      </Row>
                    </Show>
                  </RowGroup>
                </Card>
              </Stack>
            )}
          </Index>
          <Show when={form().extra.length === 0}>
            <EmptyState quiet="extraEmpty">{t("quiet.environments.extra.none")}</EmptyState>
          </Show>
          <Inline>
            <Button quiet="addFolder" disabled={props.busy} onClick={() => void addFolder()}>
              {t("quiet.environments.extra.add")}
            </Button>
          </Inline>
        </Section>
      </Show>

      <Section quiet="modelSection">
        <Row title={t("quiet.environments.model.title")} description={t("quiet.environments.model.hint")}>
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
        <Row title={t("quiet.environments.effort.title")} description={t("quiet.environments.effort.hint")}>
          <Show
            when={form().model && efforts().length > 1}
            fallback={
              <Text size="small" tone="muted" quiet="effortNone">
                {t("quiet.environments.effort.none")}
              </Text>
            }
          >
            <span data-quiet="effortPicker">
              <Select
                label={t("quiet.environments.effort.title")}
                items={efforts().map((value) => ({ value, label: value || t("quiet.environments.effort.default") }))}
                value={form().variant ?? ""}
                onChange={(variant) => update({ ...form(), variant: variant || null })}
              />
            </span>
          </Show>
        </Row>
      </Section>

      <Show when={message()}>{(text) => <Notice tone="danger" quiet="editorError">{text()}</Notice>}</Show>

      <Inline gap={2} quiet="editorButtons">
        <Button variant="primary" quiet="save" disabled={props.busy} onClick={() => void submit()}>
          {t("quiet.environments.save")}
        </Button>
        <Button quiet="cancel" disabled={props.busy} onClick={props.onBack}>
          {t("quiet.environments.cancel")}
        </Button>
      </Inline>
    </SettingsPage>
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
    <SettingsPage
      page="environments"
      data-view="import"
      quiet="importPanel"
      tabindex="-1"
      ref={focus.ref}
      onKeyDown={focus.onKeyDown}
      title={t("quiet.environments.import.title")}
      description={
        <Stack gap={1}>
          <span>{t("quiet.environments.import.hint")}</span>
          <span data-quiet="importWritable">{t("quiet.environments.import.writable")}</span>
        </Stack>
      }
      actions={<BackButton onClick={props.onBack} />}
    >
      <SwitchBlock>
        <Match when={phase().type === "loading"}>
          <EmptyState tone="loading">{t("quiet.environments.import.loading")}</EmptyState>
        </Match>

        <Match when={failed()}>
          {(reason) => (
            <Notice tone="danger" quiet="importError">
              {t("quiet.environments.import.failed", { reason: reason() })}
            </Notice>
          )}
        </Match>

        <Match when={ready()}>
          {(found) => (
            <Section gap={3} quiet="presetsSection">
              <Show when={found().presets.length === 0}>
                <EmptyState quiet="presetsEmpty">{t("quiet.environments.import.none")}</EmptyState>
              </Show>
              <List divided quiet="presetsList">
                <For each={found().presets}>
                  {(preset) => (
                    <ListItem
                      quiet="presetRow"
                      data-key={preset.key}
                      title={
                        <Checkbox
                          quiet="presetCheckbox"
                          label={preset.name}
                          checked={selection().has(preset.key)}
                          disabled={!importable(preset) || working()}
                          onChange={() => setSelection(toggled(selection(), preset))}
                        />
                      }
                    >
                      <Stack gap={1} class="qe-detail">
                        <Mono tone="muted" class="qe-wrap">
                          {presetSummary(preset, summaryLabels(t))}
                        </Mono>
                        <Show when={preset.account}>
                          {(account) => (
                            <Mono tone="muted" class="qe-wrap">
                              {t("quiet.environments.import.account", { account: account() })}
                            </Mono>
                          )}
                        </Show>
                        <Stack gap={1} quiet="presetFolders">
                          <Text size="small" tone="muted">
                            {t("quiet.environments.import.folders")}
                          </Text>
                          <For each={[preset.cwd, ...preset.additionalFolders]}>
                            {(folder) => (
                              <Mono tone="muted" class="qe-wrap">
                                {folder}
                              </Mono>
                            )}
                          </For>
                        </Stack>
                        <Show when={preset.problem}>
                          {(problem) => (
                            <Text size="small" tone="warn" quiet="presetProblem">
                              {problem()}
                            </Text>
                          )}
                        </Show>
                        <Show when={preset.note}>
                          {(note) => (
                            <Mono tone="muted" class="qe-wrap" quiet="presetNote">
                              {note()}
                            </Mono>
                          )}
                        </Show>
                      </Stack>
                    </ListItem>
                  )}
                </For>
              </List>
              <Show when={found().skipped.length > 0}>
                <Stack gap={1} quiet="presetsSkipped">
                  <Text size="small">{t("quiet.environments.import.skipped", { count: found().skipped.length })}</Text>
                  <For each={found().skipped}>
                    {(item) => (
                      <Text size="small" tone="muted">
                        {item.name}: {item.reason}
                      </Text>
                    )}
                  </For>
                </Stack>
              </Show>
              <Inline gap={2} quiet="importButtons">
                <Button variant="primary" quiet="importGo" disabled={working() || keys().length === 0} onClick={() => void run()}>
                  {t("quiet.environments.import.go", { count: keys().length })}
                </Button>
                <Button quiet="cancel" disabled={working()} onClick={props.onBack}>
                  {t("quiet.environments.cancel")}
                </Button>
              </Inline>
            </Section>
          )}
        </Match>

        <Match when={done()}>
          {(result) => (
            <Section gap={3} quiet="importResult">
              <Text tone="strong" role="status">
                {t("quiet.environments.import.done", { count: result().imported })}
              </Text>
              <Show when={result().skipped.length > 0}>
                <Stack gap={1} quiet="importNotImported">
                  <Text size="small">{t("quiet.environments.import.notImported", { count: result().skipped.length })}</Text>
                  <For each={result().skipped}>
                    {(item) => (
                      <Text size="small" tone="muted">
                        {item.name}: {item.reason}
                      </Text>
                    )}
                  </For>
                </Stack>
              </Show>
              <Inline gap={2}>
                <Button variant="primary" quiet="importDone" onClick={props.onBack}>
                  {t("quiet.environments.import.close")}
                </Button>
              </Inline>
            </Section>
          )}
        </Match>
      </SwitchBlock>
    </SettingsPage>
  )
}

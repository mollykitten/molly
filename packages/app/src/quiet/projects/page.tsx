import { createEffect, createSignal, For, Index, Match, on, Show, Switch as SwitchBlock } from "solid-js"
import { MollyProjects } from "@opencode/schema/molly-projects"
import { useLanguage } from "@/runtime/i18n/language"
import { WarningIcon } from "@molly/quiet-kit/icons"
import {
  Badge,
  Button,
  Card,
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
  Segmented,
  Select,
  SettingsPage,
  Stack,
  Text,
  TextField,
  Toggle,
} from "@molly/quiet-kit"
import { ModelPicker } from "../settings/models"
import type { StartFrom } from "../location/last-place"
import { failureMessage, type List as ProjectsList, type ProjectSettings } from "./client"
import {
  checkForm,
  formFromRow,
  projectRows,
  renamed,
  rowName,
  rowSummary,
  settingsFromForm,
  withModel,
  type EditorForm,
  type FolderForm,
  type KnownProject,
  type ModelChoice,
  type Problem,
  type SummaryLabels,
} from "./view"
import "./projects.css"

/** Which of the page's two views is open. The editor starts from a form; the Lab opens one directly. */
export type Mode = { type: "list" } | { type: "edit"; form: EditorForm }

/** What the page asks of the server (`data.ts`) or of a memory (the Lab). Each one resolves when the write is done and the list shown is new. */
export type ProjectsActions = {
  save: (projectID: string, settings: ProjectSettings) => Promise<void>
  reset: (projectID: string) => Promise<void>
  /** The project's own name (the sidebar shows it). */
  rename: (projectID: string, name: string) => Promise<void>
  /** The folder the system dialog returns; nothing when it is cancelled. */
  pickFolder: () => Promise<string | undefined>
  /** Opens the Claude import on its presets. */
  importPresets: () => void
}

export type ProjectsProps = {
  list: ProjectsList
  /** The projects the server knows, with settings or without. */
  known: readonly KnownProject[]
  models: readonly ModelChoice[]
  /** The system's folder dialog exists (the desktop app); without it a path is typed. */
  canPick: boolean
  initial?: Mode
  /** A project whose editor opens, at once or when it is asked for later ("Project settings…" in the place popover or the sidebar). */
  open?: string
  /** The editor of `open` has opened: the ask is taken. */
  onOpened?: () => void
  /** Where a new session starts; absent without the desktop app, which alone knows the Default Project. */
  start?: { value: StartFrom; onChange: (value: StartFrom) => void }
  actions: ProjectsActions
}

export const noProjectsActions: ProjectsActions = {
  save: async () => {},
  reset: async () => {},
  rename: async () => {},
  pickFolder: async () => undefined,
  importPresets: () => {},
}

type Language = ReturnType<typeof useLanguage>

type Translate = Language["t"]

export const summaryLabels = (language: Pick<Language, "t" | "plural">): SummaryLabels => ({
  folders: (count) => language.plural("quiet.projects.summary.folders", count),
  worktree: language.t("quiet.projects.summary.worktree"),
  direct: language.t("quiet.projects.summary.direct"),
})

const problemText = (problem: Problem, t: Translate) =>
  problem.kind === "branch"
    ? t(`quiet.projects.problem.branch.${problem.reason}`, { branch: problem.branch })
    : t(`quiet.projects.problem.${problem.kind}`)

/** The folder's last part, for a control's name. */
const base = (path: string) => path.split("/").filter(Boolean).at(-1) ?? path

/**
 * Settings, Projects: what a session started in each project gets besides its main folder. The list and the editor are two
 * views of one page (no dialog); it renders into the settings screen's `main`, like Models.
 */
export function QuietProjects(props: ProjectsProps) {
  const language = useLanguage()
  const t = language.t

  const rows = () => projectRows(props.list, props.known)

  const [mode, setMode] = createSignal<Mode>(props.initial ?? { type: "list" })
  const [busy, setBusy] = createSignal(false)

  // One write at a time; the buttons are disabled while it runs. A failure goes to the caller.
  const guard = async <T,>(run: () => Promise<T>): Promise<T> => {
    setBusy(true)

    try {
      return await run()
    } finally {
      setBusy(false)
    }
  }

  const locked = () => props.list.error !== undefined

  const back = () => void setMode({ type: "list" })

  const edit = (projectID: string) => {
    const row = rows().find((item) => item.projectID === projectID)

    if (row) setMode({ type: "edit", form: formFromRow(row, props.list.defaults) })
  }

  // A project asked for opens its editor, on the page's first view or later (the sidebar's menu while Settings is open).
  createEffect(
    on(
      () => props.open,
      (projectID) => {
        if (!projectID) return
        edit(projectID)
        props.onOpened?.()
      },
    ),
  )

  const editing = () => {
    const current = mode()

    return current.type === "edit" ? current.form : undefined
  }

  return (
    <SwitchBlock>
      <Match when={mode().type === "list"}>
        <SettingsPage
          page="projects"
          data-view="list"
          title={t("quiet.projects.title")}
          description={t("quiet.projects.description")}
          actions={
            <Button quiet="importFromClaude" disabled={busy() || locked()} onClick={props.actions.importPresets}>
              {t("quiet.projects.import")}
            </Button>
          }
        >
          <Show when={props.list.error}>
            {(reason) => (
              <Stack gap={1} quiet="damaged">
                <Notice tone="warning" icon={<WarningIcon size={14} />}>
                  {t("quiet.projects.damaged")}
                </Notice>
                <Mono tone="muted" class="qp-wrap">
                  {reason()}
                </Mono>
              </Stack>
            )}
          </Show>

          <Show when={props.start}>
            {(start) => (
              <Section quiet="startSection">
                <Row title={t("quiet.projects.start.title")} description={t("quiet.projects.start.hint")}>
                  <Segmented
                    label={t("quiet.projects.start.title")}
                    items={[
                      { value: "last" as const, label: t("quiet.projects.start.last") },
                      { value: "default" as const, label: t("quiet.projects.start.default") },
                    ]}
                    value={start().value}
                    onChange={start().onChange}
                  />
                </Row>
              </Section>
            )}
          </Show>

          <Section quiet="projectsSection">
            <List divided quiet="projectsList" label={t("quiet.projects.list")}>
              <For each={rows()}>
                {(row) => (
                  <ListItem
                    quiet="projectRow"
                    data-project={row.projectID}
                    title={rowName(row)}
                    meta={
                      <Show when={row.settings}>
                        <Badge quiet="settingsBadge">{t("quiet.projects.custom")}</Badge>
                      </Show>
                    }
                    description={
                      <Mono tone="muted" class="qp-wrap">
                        {rowSummary(row, props.list.defaults, summaryLabels(language))}
                      </Mono>
                    }
                    actions={
                      <Button
                        variant="ghost"
                        data-action="edit"
                        aria-label={t("quiet.projects.edit.label", { name: rowName(row) })}
                        disabled={busy() || locked()}
                        onClick={() => edit(row.projectID)}
                      >
                        {t("quiet.projects.edit")}
                      </Button>
                    }
                  />
                )}
              </For>
            </List>
            <Show when={rows().length === 0 && !locked()}>
              <EmptyState quiet="empty">{t("quiet.projects.empty")}</EmptyState>
            </Show>
          </Section>

          <Section quiet="prefixSection">
            <Row
              title={t("quiet.projects.prefix.title")}
              description={t("quiet.projects.prefix.hint", { pattern: MollyProjects.prefixedBranch(props.list.branchPrefix, "<task>") })}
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
            onReset={() => guard(() => props.actions.reset(form().projectID)).then(back)}
            onSave={(next) =>
              guard(async () => {
                const name = renamed(next)

                if (name) await props.actions.rename(next.projectID, name)
                await props.actions.save(next.projectID, settingsFromForm(next))
              }).then(back)
            }
          />
        )}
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
        <Show when={props.path} fallback={<Text size="small" tone="muted">{t("quiet.projects.folder.none")}</Text>}>
          <Mono tone="strong" class="qp-wrap">
            {props.path}
          </Mono>
        </Show>
        <Button quiet={props.quiet} aria-label={props.label} disabled={props.disabled} onClick={props.onPick}>
          {props.path ? t("quiet.projects.folder.change") : t("quiet.projects.folder.choose")}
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
      placeholder={t("quiet.projects.branch.placeholder")}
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
  onReset: () => Promise<void>
  onSave: (form: EditorForm) => Promise<void>
}) {
  const t = useLanguage().t

  const [form, setForm] = createSignal(props.initial)
  const [message, setMessage] = createSignal<string>()

  const update = (next: EditorForm) => {
    setForm(next)
    setMessage(undefined)
  }

  const patchMain = (patch: Partial<EditorForm["main"]>) => update({ ...form(), main: { ...form().main, ...patch } })

  const patchExtra = (index: number, patch: Partial<FolderForm>) =>
    update({ ...form(), extra: form().extra.map((item, at) => (at === index ? { ...item, ...patch } : item)) })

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

  // The server's own reason, as it wrote it.
  const report = (failure: Parameters<typeof failureMessage>[0]) => setMessage(failureMessage(failure))

  const submit = async () => {
    const problem = checkForm(form())

    if (problem) return setMessage(problemText(problem, t))

    await props.onSave(form()).catch(report)
  }

  const focus = takeFocus(props.onBack)
  const mainName = () => base(form().directory)

  return (
    <SettingsPage
      page="projects"
      data-view="editor"
      quiet="editor"
      tabindex="-1"
      ref={focus.ref}
      onKeyDown={focus.onKeyDown}
      title={t("quiet.projects.editor.title", { name: form().initialName || mainName() })}
      description={form().saved ? undefined : t("quiet.projects.editor.defaults")}
      actions={
        <LinkButton quiet="back" onClick={props.onBack}>
          ‹ {t("quiet.projects.back")}
        </LinkButton>
      }
    >
      <Section quiet="fieldsSection">
        <Row title={t("quiet.projects.name.title")} description={t("quiet.projects.name.hint")}>
          <TextField
            quiet="nameInput"
            label={t("quiet.projects.name.title")}
            placeholder={mainName()}
            value={form().name}
            disabled={props.busy}
            onInput={(name) => update({ ...form(), name })}
          />
        </Row>
        <Row title={t("quiet.projects.folder.title")} description={t("quiet.projects.folder.hint")}>
          <Mono tone="strong" class="qp-wrap" quiet="mainFolder">
            {form().directory}
          </Mono>
        </Row>
        <Row title={t("quiet.projects.worktree.title")} description={t("quiet.projects.worktree.hint")}>
          <Toggle
            label={t("quiet.projects.worktree.label", { folder: mainName() })}
            checked={form().main.worktree}
            disabled={props.busy}
            onChange={(worktree) => patchMain({ worktree })}
            quiet="mainWorktree"
          />
        </Row>
        <Show when={form().main.worktree}>
          <Row title={t("quiet.projects.branch.title")} description={t("quiet.projects.branch.hint")}>
            <BranchInput
              value={form().main.branch}
              label={t("quiet.projects.branch.label", { folder: mainName() })}
              quiet="mainBranch"
              disabled={props.busy}
              onInput={(branch) => patchMain({ branch })}
            />
          </Row>
        </Show>
      </Section>

      <Section quiet="extraSection" title={t("quiet.projects.extra.title")} description={t("quiet.projects.extra.hint")}>
        <Index each={form().extra}>
          {(item, index) => (
            <Stack quiet="extraFolder" data-index={index}>
              <Card>
                <Inline gap={3} wrap justify="between">
                  <FolderField
                    path={item().path}
                    canPick={props.canPick}
                    disabled={props.busy}
                    label={props.canPick ? t("quiet.projects.folder.pick") : t("quiet.projects.folder.path")}
                    quiet="extraPath"
                    onPick={() => void pickExtra(index)}
                    onType={(path) => patchExtra(index, { path })}
                  />
                  <Button
                    variant="ghost"
                    quiet="removeFolder"
                    aria-label={t("quiet.projects.extra.remove.label", { folder: item().path || String(index + 1) })}
                    disabled={props.busy}
                    onClick={() => update({ ...form(), extra: form().extra.filter((_, at) => at !== index) })}
                  >
                    {t("quiet.projects.extra.remove")}
                  </Button>
                </Inline>
                <RowGroup divided>
                  <Row title={t("quiet.projects.worktree.title")} description={t("quiet.projects.worktree.hint")}>
                    <Toggle
                      label={t("quiet.projects.worktree.label", { folder: base(item().path) || String(index + 1) })}
                      checked={item().worktree}
                      disabled={props.busy}
                      onChange={(worktree) => patchExtra(index, { worktree })}
                      quiet="extraWorktree"
                    />
                  </Row>
                  <Show when={item().worktree}>
                    <Row title={t("quiet.projects.branch.title")} description={t("quiet.projects.branch.hint")}>
                      <BranchInput
                        value={item().branch}
                        label={t("quiet.projects.branch.label", { folder: base(item().path) || String(index + 1) })}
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
          <EmptyState quiet="extraEmpty">{t("quiet.projects.extra.none")}</EmptyState>
        </Show>
        <Inline>
          <Button quiet="addFolder" disabled={props.busy} onClick={() => void addFolder()}>
            {t("quiet.projects.extra.add")}
          </Button>
        </Inline>
      </Section>

      <Section quiet="modelSection">
        <Row title={t("quiet.projects.model.title")} description={t("quiet.projects.model.hint")}>
          <ModelPicker
            label={t("quiet.projects.model.title")}
            button={form().model ?? t("quiet.projects.model.default")}
            mono={form().model !== null}
            value={form().model}
            options={props.models}
            clear={t("quiet.projects.model.clear")}
            disabled={props.busy}
            onChange={(model) => update(withModel(form(), model, props.models))}
            quiet="modelPicker"
          />
        </Row>
        <Row title={t("quiet.projects.effort.title")} description={t("quiet.projects.effort.hint")}>
          <Show
            when={form().model && efforts().length > 1}
            fallback={
              <Text size="small" tone="muted" quiet="effortNone">
                {t("quiet.projects.effort.none")}
              </Text>
            }
          >
            <span data-quiet="effortPicker">
              <Select
                label={t("quiet.projects.effort.title")}
                items={efforts().map((value) => ({ value, label: value || t("quiet.projects.effort.default") }))}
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
          {t("quiet.projects.save")}
        </Button>
        <Button quiet="cancel" disabled={props.busy} onClick={props.onBack}>
          {t("quiet.projects.cancel")}
        </Button>
        <Show when={form().saved}>
          <Button variant="ghost" quiet="reset" disabled={props.busy} onClick={() => void props.onReset().catch(report)}>
            {t("quiet.projects.reset")}
          </Button>
        </Show>
      </Inline>
    </SettingsPage>
  )
}
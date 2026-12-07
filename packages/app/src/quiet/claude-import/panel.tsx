import { createEffect, createSignal, createUniqueId, For, Index, Match, on, onMount, Show, Switch as SwitchBlock } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Inline,
  LinkButton,
  List,
  ListItem,
  Mono,
  Notice,
  Section,
  Segmented,
  SettingsPage,
  Stack,
  Tabs,
  Text,
} from "@molly/quiet-kit"
import { takeFocus } from "../environments/page"
import { importable, presetSummary, selectedKeys, type SummaryLabels } from "../environments/view"
import type { Preset } from "../environments/client"
import type { Action, Item, Kind, Report } from "./client"
import type { ClaudeImportActions } from "./controller"
import { errorOf, failureOf, isBusy, isLoading, scanOf, selectionOf, type Phase } from "./machine"
import type { PresetsPhase } from "./presets"
import { formatDay, formatSize, isLong } from "./format"
import { ALL_TABS, canReplace, conflictKey, count, countIn, isNew, itemsOf, needsDecision, tickable, undecided, type Tab } from "./view"
import "../environments/environments.css"
import "./claude-import.css"

export type ClaudeImportProps = {
  phase: Phase
  presets: PresetsPhase
  actions: ClaudeImportActions
  /** Back, Done and Escape. Without it the screen has nowhere to go (a Lab state). */
  onClose?: () => void
  /** Inside the first-run setup: no title, no way back of its own, and the keyboard is left where it is. */
  embedded?: boolean
  /** The tab to open on; the Lab opens one directly. */
  initialTab?: Tab
}

type Translate = ReturnType<typeof useLanguage>["t"]

const summaryLabels = (t: Translate): SummaryLabels => ({
  projectFolder: t("quiet.environments.summary.projectFolder"),
  folders: (count) =>
    t(count === 1 ? "quiet.environments.summary.folder" : "quiet.environments.summary.folders", { count }),
  worktree: t("quiet.environments.summary.worktree"),
  direct: t("quiet.environments.summary.direct"),
})

const isKind = (tab: Tab): tab is Kind => tab !== "presets"

/**
 * Settings, Import from Claude Code: the user's CLAUDE.md, agents, skills and MCP servers, listed with what each one would
 * do, and copied once the user has ticked them. It takes the place of the page it was opened from; nothing is read before
 * it is on screen, and nothing is ticked until the user does it. Claude's secrets are never on this screen, only their names.
 */
export function QuietClaudeImport(props: ClaudeImportProps) {
  const t = useLanguage().t

  const [tab, setTab] = createSignal<Tab>(props.initialTab ?? "instructions")

  // The files are read when the screen is on it, not before.
  onMount(() => props.actions.open())

  // And Claude Desktop's presets only when their tab is.
  createEffect(on(tab, (current) => current === "presets" && props.actions.presets.load()))

  const close = () => props.onClose?.()
  const focus = takeFocus(close)

  const scan = () => scanOf(props.phase)
  const selection = () => selectionOf(props.phase)
  const report = () => (props.phase.type === "report" ? props.phase.report : undefined)

  const kindTab = () => {
    const current = tab()

    return isKind(current) ? current : undefined
  }

  const found = (value: Tab) => (isKind(value) ? itemsOf(scan(), value).length : undefined)

  // The count at the end of a tab: what is there, and once something is ticked, how much of it.
  const tabs = () =>
    ALL_TABS.map((value) => {
      const total = found(value)
      const ticked = isKind(value) ? countIn(selection(), itemsOf(scan(), value)) : 0

      return { value, label: t(`quiet.claudeImport.tab.${value}`), count: total === undefined ? undefined : ticked > 0 ? `${ticked}/${total}` : total }
    })

  // The page's own head carries the intro; inside the setup there is no head, so it is the first thing in the column.
  const lead = () => (
    <Stack gap={1}>
      <Text as="div" tone="muted">
        {t("quiet.claudeImport.hint")}
      </Text>
      <Text as="div" tone="muted" quiet="importNotCarried">
        {t("quiet.claudeImport.notCarried")}
      </Text>
    </Stack>
  )

  return (
    <SettingsPage
      page="claude-import"
      quiet="claudeImport"
      embedded={props.embedded}
      aria-busy={isBusy(props.phase)}
      tabindex={props.embedded ? undefined : -1}
      ref={props.embedded ? undefined : focus.ref}
      onKeyDown={props.embedded ? undefined : focus.onKeyDown}
      title={props.embedded ? undefined : t("quiet.claudeImport.title")}
      description={props.embedded ? undefined : lead()}
      actions={
        props.embedded ? undefined : (
          <LinkButton quiet="back" onClick={close}>
            ‹ {t("quiet.claudeImport.back")}
          </LinkButton>
        )
      }
    >
      <Show when={props.embedded}>{lead()}</Show>

      <SwitchBlock>
        <Match when={report()}>
          {(done) => <ReportView report={done()} actions={props.actions} onClose={close} />}
        </Match>

        <Match when={failureOf(props.phase)}>
          {(reason) => (
            <Notice
              tone="danger"
              quiet="importError"
              actions={<LinkButton onClick={props.actions.rescan}>{t("quiet.claudeImport.retry")}</LinkButton>}
            >
              {t("quiet.claudeImport.failed", { reason: reason() })}
            </Notice>
          )}
        </Match>

        <Match when={isLoading(props.phase)}>
          <EmptyState tone="loading" quiet="importLoading">
            {t("quiet.claudeImport.loading")}
          </EmptyState>
        </Match>

        <Match when={true}>
          <Stack gap={2}>
            <Tabs label={t("quiet.claudeImport.tabs")} items={tabs()} value={tab()} onChange={setTab} />

            <Stack gap={3} role="tabpanel" aria-label={t(`quiet.claudeImport.tab.${tab()}`)}>
              <Show
                when={kindTab()}
                fallback={<PresetsView phase={props.presets} actions={props.actions} onClose={close} />}
              >
                {(kind) => <KindView kind={kind()} phase={props.phase} actions={props.actions} />}
              </Show>
            </Stack>
          </Stack>
        </Match>
      </SwitchBlock>
    </SettingsPage>
  )
}

// --- one source ---------------------------------------------------------------------------------------------------

function KindView(props: { kind: Kind; phase: Phase; actions: ClaudeImportActions }) {
  const t = useLanguage().t

  const scan = () => scanOf(props.phase)
  const selection = () => selectionOf(props.phase)
  const items = () => itemsOf(scan(), props.kind)
  const busy = () => isBusy(props.phase)
  const total = () => count(selection())
  const here = () => countIn(selection(), items())

  const groups = () => undecided(items()).filter((group) => group.items.length > 1)
  const newOnes = () => items().filter(isNew)
  const newTicked = () => newOnes().length > 0 && newOnes().every((item) => item.key in selection().picked)

  const allTicked = () => {
    const list = items().filter(tickable)

    return list.length > 0 && list.every((item) => item.key in selection().picked)
  }

  return (
    <>
      <Show
        when={items().length > 0}
        fallback={<EmptyState quiet="importEmpty">{t(`quiet.claudeImport.empty.${props.kind}`)}</EmptyState>}
      >
        <Show when={groups().length > 0}>
          <Stack gap={2} quiet="importGroups">
            <For each={groups()}>
              {(group) => (
                <Inline gap={3} wrap justify="between" quiet="importGroup" data-conflict={group.conflict}>
                  <Text size="small" tone="muted">
                    {t(`quiet.claudeImport.state.${group.conflict}`)}: {t("quiet.claudeImport.group.count", { count: group.items.length })}
                  </Text>
                  <Inline gap={2} wrap>
                    <Show when={group.items.every(canReplace)}>
                      <Button size="sm" disabled={busy()} quiet="importGroupReplace" onClick={() => props.actions.setGroup(group.items, "replace")}>
                        {t("quiet.claudeImport.group.replace")}
                      </Button>
                    </Show>
                    <Button size="sm" disabled={busy()} quiet="importGroupKeep" onClick={() => props.actions.setGroup(group.items, "keep-both")}>
                      {t("quiet.claudeImport.group.keepBoth")}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy()} quiet="importGroupSkip" onClick={() => props.actions.setGroup(group.items, "skip")}>
                      {t("quiet.claudeImport.group.skip")}
                    </Button>
                  </Inline>
                </Inline>
              )}
            </For>
          </Stack>
        </Show>
        <List divided quiet="importList" label={t(`quiet.claudeImport.tab.${props.kind}`)}>
          <For each={items()}>
            {(item) => (
              <ItemRow
                item={item}
                picked={selection().picked[item.key]}
                busy={busy()}
                onToggle={() => props.actions.toggle(item)}
                onAction={(action) => props.actions.setAction(item, action)}
              />
            )}
          </For>
        </List>
      </Show>

      <Show when={(scan()?.problems.length ?? 0) > 0}>
        <Stack gap={1} quiet="importProblems">
          <For each={scan()!.problems}>
            {(problem) => (
              <Text size="small" tone="muted">
                {t("quiet.claudeImport.problem", { source: problem.source, message: problem.message })}
              </Text>
            )}
          </For>
        </Stack>
      </Show>

      <Show when={errorOf(props.phase)}>
        {(reason) => (
          <Notice
            tone="danger"
            quiet="importFailure"
            actions={<LinkButton onClick={props.actions.dismissError}>{t("quiet.claudeImport.dismiss")}</LinkButton>}
          >
            {t("quiet.claudeImport.error", { reason: reason() })}
          </Notice>
        )}
      </Show>

      <Inline gap={2} wrap class="qci-footer" quiet="importFooter">
        <Button variant="primary" quiet="importGo" disabled={busy() || total() === 0} onClick={props.actions.apply}>
          {props.phase.type === "applying"
            ? t("quiet.claudeImport.importing")
            : t("quiet.claudeImport.go", { count: total() })}
        </Button>
        <Button
          quiet="importAll"
          disabled={busy() || items().filter(tickable).length === 0}
          onClick={() => props.actions.toggleAll(items())}
        >
          {allTicked() ? t("quiet.claudeImport.clear") : t("quiet.claudeImport.selectAll")}
        </Button>
        <Show when={groups().length > 0 || newOnes().length < items().filter(tickable).length}>
          <Button quiet="importNew" disabled={busy() || newOnes().length === 0} onClick={() => props.actions.toggleNew(items())}>
            {newTicked() ? t("quiet.claudeImport.clearNew") : t("quiet.claudeImport.selectNew")}
          </Button>
        </Show>
        <Show when={total() > here()}>
          <Text size="small" tone="muted" quiet="importElsewhere">
            {t("quiet.claudeImport.elsewhere", { count: total() - here() })}
          </Text>
        </Show>
        <LinkButton class="qci-rescan" quiet="importRescan" disabled={busy()} onClick={props.actions.rescan}>
          {props.phase.type === "scanning" ? t("quiet.claudeImport.scanning") : t("quiet.claudeImport.rescan")}
        </LinkButton>
      </Inline>
    </>
  )
}

const TONE = {
  new: "ok",
  same: undefined,
  changed: "warn",
  exists: "warn",
  builtin: "warn",
  blocked: "danger",
} as const

function ItemRow(props: {
  item: Item
  picked: Action | undefined
  busy: boolean
  onToggle: () => void
  onAction: (action: Action) => void
}) {
  const language = useLanguage()
  const t = language.t
  const [open, setOpen] = createSignal(false)
  const previewId = createUniqueId()

  const state = () => conflictKey(props.item) ?? "new"

  const stateText = () =>
    state() === "changed" && props.item.importedAt !== undefined
      ? t("quiet.claudeImport.state.changed", { date: formatDay(props.item.importedAt) })
      : t(`quiet.claudeImport.state.${state() === "changed" ? "changedPlain" : state()}`)

  const ticked = () => props.picked !== undefined
  const decide = () => ticked() && needsDecision(props.item)

  return (
    <ListItem
      quiet="importRow"
      data-key={props.item.key}
      data-state={state()}
      data-ticked={ticked() ? "" : undefined}
      title={
        <Checkbox
          quiet="importCheckbox"
          label={props.item.name}
          checked={ticked()}
          disabled={!tickable(props.item) || props.busy}
          onChange={() => props.onToggle()}
        />
      }
      meta={
        <Badge tone={TONE[state()]} quiet="importState">
          {stateText()}
        </Badge>
      }
    >
      <Stack gap={2} class="qe-detail">
        <Inline gap={2} wrap align="baseline">
          <Mono tone="muted" class="qe-wrap">
            {props.item.source}
          </Mono>
          <Show when={props.item.size > 0}>
            <Text size="small" tone="muted">
              {formatSize(props.item.size)}
            </Text>
          </Show>
          <Show when={props.item.files !== undefined && props.item.files > 0}>
            <Text size="small" tone="muted">
              {language.plural("quiet.claudeImport.files", props.item.files ?? 0)}
            </Text>
          </Show>
          <Show when={props.item.digest}>
            {(digest) => (
              <Text size="small" tone="muted" quiet="importDigest">
                {t("quiet.claudeImport.digest")} <Mono>{digest()}</Mono>
              </Text>
            )}
          </Show>
        </Inline>

        <Show when={props.item.blocked}>
          {(reason) => (
            <Text size="small" tone="warn" quiet="importBlocked">
              {reason()}
            </Text>
          )}
        </Show>

        <Show when={props.item.preview}>
          <Stack gap={1} class="qci-preview-wrap">
            <pre class="qci-preview" id={previewId} data-quiet="importPreview" data-open={open() ? "" : undefined}>
              {props.item.preview}
            </pre>
            <Show when={isLong(props.item.preview)}>
              <LinkButton aria-expanded={open()} aria-controls={previewId} onClick={() => setOpen(!open())}>
                {open() ? t("quiet.claudeImport.preview.less") : t("quiet.claudeImport.preview.more")}
              </LinkButton>
            </Show>
          </Stack>
        </Show>

        <Show when={props.item.model}>
          {(model) => (
            <Inline gap={2} wrap align="baseline" quiet="importModel">
              <Text size="small" tone="muted">
                {t("quiet.claudeImport.model")}
              </Text>
              <Mono>{model().claude}</Mono>
              <Show
                when={model().mapped}
                fallback={
                  <Text size="small" tone="muted">
                    {t("quiet.claudeImport.model.empty")}
                  </Text>
                }
              >
                {(mapped) => (
                  <>
                    <Text size="small" tone="muted">
                      {t("quiet.claudeImport.model.becomes")}
                    </Text>
                    <Mono>{mapped()}</Mono>
                  </>
                )}
              </Show>
              <Show when={model().note}>
                <Text size="small" tone="muted" class="qci-note">
                  {model().note}
                </Text>
              </Show>
            </Inline>
          )}
        </Show>

        <Show when={props.item.secrets.length > 0}>
          <Inline gap={2} wrap align="baseline" quiet="importSecrets">
            <Text size="small" tone="muted">
              {language.plural("quiet.claudeImport.secrets", props.item.secrets.length)}
            </Text>
            <Mono>{props.item.secrets.join(", ")}</Mono>
          </Inline>
        </Show>

        <Show when={props.item.project}>
          {(project) => (
            <Inline gap={2} wrap align="baseline" quiet="importProject">
              <Text size="small" tone="muted">
                {t("quiet.claudeImport.project")}
              </Text>
              <Mono class="qe-wrap">{project().directory}</Mono>
              <Show when={!project().exists}>
                <Text size="small" tone="warn">
                  {t("quiet.claudeImport.project.missing")}
                </Text>
              </Show>
              <Text size="small" tone="muted" class="qci-note">
                {t("quiet.claudeImport.project.approval")}
              </Text>
            </Inline>
          )}
        </Show>

        <Show when={props.item.notes.length > 0}>
          <Stack gap={1} role="list" quiet="importNotes">
            <For each={props.item.notes}>
              {(note) => (
                <Text as="div" role="listitem" size="small" tone="muted">
                  {note}
                </Text>
              )}
            </For>
          </Stack>
        </Show>

        <Show when={decide()}>
          <Inline gap={3} wrap quiet="importDecision">
            <Segmented
              size="sm"
              label={t("quiet.claudeImport.decision.label", { name: props.item.name })}
              items={[
                ...(canReplace(props.item) ? [{ value: "replace" as const, label: t("quiet.claudeImport.decision.replace") }] : []),
                { value: "keep-both" as const, label: t("quiet.claudeImport.decision.keepBoth") },
              ]}
              value={props.picked === "replace" ? "replace" : "keep-both"}
              disabled={props.busy}
              onChange={props.onAction}
              quiet="importAction"
            />
            <Text size="small" tone="muted">
              {props.item.conflict === "changed"
                ? t("quiet.claudeImport.decision.hintChanged")
                : canReplace(props.item)
                  ? t("quiet.claudeImport.decision.hint")
                  : t("quiet.claudeImport.decision.hintBuiltin", { name: props.item.name })}
            </Text>
          </Inline>
        </Show>
      </Stack>
    </ListItem>
  )
}

// --- what came over -----------------------------------------------------------------------------------------------

function ReportView(props: { report: Report; actions: ClaudeImportActions; onClose: () => void }) {
  const t = useLanguage().t

  return (
    <Section gap={3} class="qci-report" quiet="importResult">
      <Text tone="strong" role="status" quiet="importDoneLine">
        {props.report.imported.length === 0
          ? t("quiet.claudeImport.report.none")
          : t("quiet.claudeImport.report.done", { count: props.report.imported.length })}
      </Text>

      <Show when={props.report.imported.length > 0}>
        <List divided quiet="importDoneList">
          <For each={props.report.imported}>
            {(done) => (
              <ListItem
                quiet="importDoneRow"
                data-key={done.key}
                title={done.name}
                meta={
                  <Text size="small" tone="muted">
                    {t(`quiet.claudeImport.kind.${done.kind}`)}
                  </Text>
                }
                description={
                  <Mono tone="muted" class="qe-wrap">
                    {done.into}
                  </Mono>
                }
              >
                <Show when={done.held}>
                  {(held) => (
                    <Stack gap={1} quiet="importHeld" data-reason={held()}>
                      <Text size="small" tone="warn">
                        {t("quiet.claudeImport.report.held")}
                      </Text>
                      <Text size="small" tone="muted">
                        {t(`quiet.extensions.integrity.reason.${held()}`)}
                      </Text>
                    </Stack>
                  )}
                </Show>
                <Index each={done.notes}>
                  {(note) => (
                    <Text size="small" tone="muted">
                      {note()}
                    </Text>
                  )}
                </Index>
              </ListItem>
            )}
          </For>
        </List>
      </Show>

      <Show when={props.report.skipped.length > 0}>
        <Stack gap={1} quiet="importNotImported">
          <Text size="small">{t("quiet.claudeImport.report.skipped", { count: props.report.skipped.length })}</Text>
          <For each={props.report.skipped}>
            {(left) => (
              <Text size="small" tone="muted">
                {left.name}: {left.reason}
              </Text>
            )}
          </For>
        </Stack>
      </Show>

      <Inline gap={2}>
        <Button variant="primary" quiet="importDone" onClick={props.onClose}>
          {t("quiet.claudeImport.report.close")}
        </Button>
        <Button quiet="importMore" onClick={props.actions.more}>
          {t("quiet.claudeImport.report.more")}
        </Button>
      </Inline>
    </Section>
  )
}

// --- Claude Desktop's presets -------------------------------------------------------------------------------------

function PresetsView(props: { phase: PresetsPhase; actions: ClaudeImportActions; onClose: () => void }) {
  const t = useLanguage().t

  const ready = () => {
    const phase = props.phase

    return phase.type === "ready" || phase.type === "importing" ? phase : undefined
  }

  const keys = () => {
    const phase = ready()

    return phase ? selectedKeys(phase.presets.presets, phase.selection) : []
  }

  const done = () => (props.phase.type === "done" ? props.phase : undefined)

  return (
    <SwitchBlock>
      <Match when={props.phase.type === "idle" || props.phase.type === "loading"}>
        <EmptyState tone="loading" quiet="presetsLoading">
          {t("quiet.environments.import.loading")}
        </EmptyState>
      </Match>

      <Match when={props.phase.type === "failed" ? props.phase.reason : undefined}>
        {(reason) => (
          <Notice
            tone="danger"
            quiet="presetsError"
            actions={<LinkButton onClick={props.actions.presets.again}>{t("quiet.claudeImport.retry")}</LinkButton>}
          >
            {t("quiet.environments.import.failed", { reason: reason() })}
          </Notice>
        )}
      </Match>

      <Match when={ready()}>
        {(phase) => (
          <>
            <Stack gap={1} quiet="presetsLead">
              <Text as="div" size="small" tone="muted">
                {t("quiet.environments.import.hint")}
              </Text>
              <Text as="div" size="small" tone="muted">
                {t("quiet.environments.import.writable")}
              </Text>
            </Stack>

            <Show when={phase().presets.presets.length === 0}>
              <EmptyState quiet="presetsEmpty">{t("quiet.environments.import.none")}</EmptyState>
            </Show>

            <List divided quiet="presetsList">
              <For each={phase().presets.presets}>
                {(preset) => (
                  <PresetRow
                    preset={preset}
                    ticked={phase().selection.has(preset.key)}
                    busy={phase().type === "importing"}
                    onToggle={() => props.actions.presets.toggle(preset)}
                  />
                )}
              </For>
            </List>

            <Show when={phase().presets.skipped.length > 0}>
              <Stack gap={1} quiet="presetsSkipped">
                <Text size="small">{t("quiet.environments.import.skipped", { count: phase().presets.skipped.length })}</Text>
                <For each={phase().presets.skipped}>
                  {(item) => (
                    <Text size="small" tone="muted">
                      {item.name}: {item.reason}
                    </Text>
                  )}
                </For>
              </Stack>
            </Show>

            <Show when={props.phase.type === "ready" ? props.phase.error : undefined}>
              {(reason) => (
                <Notice tone="danger" quiet="presetsFailure">
                  {t("quiet.claudeImport.error", { reason: reason() })}
                </Notice>
              )}
            </Show>

            <Inline gap={2} wrap class="qci-footer" quiet="presetsFooter">
              <Button
                variant="primary"
                quiet="presetsGo"
                disabled={phase().type === "importing" || keys().length === 0}
                onClick={props.actions.presets.import}
              >
                {phase().type === "importing"
                  ? t("quiet.claudeImport.importing")
                  : t("quiet.environments.import.go", { count: keys().length })}
              </Button>
            </Inline>
          </>
        )}
      </Match>

      <Match when={done()}>
        {(result) => (
          <Section gap={3} class="qci-report" quiet="presetsResult">
            <Text tone="strong" role="status">
              {t("quiet.environments.import.done", { count: result().imported })}
            </Text>
            <Show when={result().skipped.length > 0}>
              <Stack gap={1} quiet="presetsNotImported">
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
              <Button variant="primary" quiet="presetsDone" onClick={props.onClose}>
                {t("quiet.claudeImport.report.close")}
              </Button>
              <Button quiet="presetsMore" onClick={props.actions.presets.again}>
                {t("quiet.claudeImport.report.more")}
              </Button>
            </Inline>
          </Section>
        )}
      </Match>
    </SwitchBlock>
  )
}

function PresetRow(props: { preset: Preset; ticked: boolean; busy: boolean; onToggle: () => void }) {
  const t = useLanguage().t

  return (
    <ListItem
      quiet="presetRow"
      data-key={props.preset.key}
      title={
        <Checkbox
          quiet="presetCheckbox"
          label={props.preset.name}
          checked={props.ticked}
          disabled={!importable(props.preset) || props.busy}
          onChange={() => props.onToggle()}
        />
      }
    >
      <Stack gap={1} class="qe-detail">
        <Mono tone="muted" class="qe-wrap">
          {presetSummary(props.preset, summaryLabels(t))}
        </Mono>
        <Show when={props.preset.account}>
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
          <For each={[props.preset.cwd, ...props.preset.additionalFolders]}>
            {(folder) => (
              <Mono tone="muted" class="qe-wrap">
                {folder}
              </Mono>
            )}
          </For>
        </Stack>
        <Show when={props.preset.problem}>
          {(problem) => (
            <Text size="small" tone="warn" quiet="presetProblem">
              {problem()}
            </Text>
          )}
        </Show>
        <Show when={props.preset.note}>
          {(note) => (
            <Mono tone="muted" class="qe-wrap" quiet="presetNote">
              {note()}
            </Mono>
          )}
        </Show>
      </Stack>
    </ListItem>
  )
}

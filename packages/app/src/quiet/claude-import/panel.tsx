import {
  createEffect,
  createSignal,
  createUniqueId,
  For,
  Index,
  Match,
  on,
  onMount,
  Show,
  Switch as SwitchBlock,
} from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { Mono, Segment } from "../settings/parts"
import { takeFocus } from "../environments/page"
import { importable, presetSummary, selectedKeys, type SummaryLabels } from "../environments/view"
import type { Preset } from "../environments/client"
import type { Action, Item, Kind, Report } from "./client"
import type { ClaudeImportActions } from "./controller"
import { errorOf, failureOf, isBusy, isLoading, scanOf, selectionOf, type Phase } from "./machine"
import type { PresetsPhase } from "./presets"
import { formatDay, formatSize, isLong } from "./format"
import { isTabKey, tabAfter } from "./tabs"
import { ALL_TABS, canReplace, conflictKey, count, countIn, itemsOf, needsDecision, tickable, type Tab } from "./view"
import "../settings/settings.css"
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
  const ids = createUniqueId()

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

  const tabId = (value: Tab) => `${ids}-tab-${value}`
  const panelId = `${ids}-panel`

  const select = (value: Tab) => setTab(value)

  // Left and Right (and Home and End) move between the tabs, as a tab list does; the tab that is open is the one Tab reaches.
  const onTabsKey = (event: KeyboardEvent) => {
    if (!isTabKey(event.key)) return

    event.preventDefault()

    const next = tabAfter(tab(), event.key)

    select(next)
    queueMicrotask(() => document.getElementById(tabId(next))?.focus())
  }

  const kindTab = () => {
    const current = tab()

    return isKind(current) ? current : undefined
  }

  const found = (value: Tab) => (isKind(value) ? itemsOf(scan(), value).length : undefined)

  return (
    <div
      class="qs-page qci"
      data-page="claude-import"
      data-quiet="claudeImport"
      data-embedded={props.embedded ? "" : undefined}
      aria-busy={isBusy(props.phase)}
      tabindex={props.embedded ? undefined : -1}
      ref={props.embedded ? undefined : focus.ref}
      onKeyDown={props.embedded ? undefined : focus.onKeyDown}
    >
      <div class="qs-intro" data-quiet="intro">
        <Show when={!props.embedded}>
          <button type="button" class="qs-link qe-link qe-back" data-quiet="back" onClick={close}>
            ‹ {t("quiet.claudeImport.back")}
          </button>
          <h1>{t("quiet.claudeImport.title")}</h1>
        </Show>
        <div>{t("quiet.claudeImport.hint")}</div>
        <div class="qs-muted" data-quiet="importNotCarried">
          {t("quiet.claudeImport.notCarried")}
        </div>
      </div>

      <SwitchBlock>
        <Match when={report()}>
          {(done) => <ReportView report={done()} actions={props.actions} onClose={close} />}
        </Match>

        <Match when={failureOf(props.phase)}>
          {(reason) => (
            <div class="qci-status" data-quiet="importError" role="alert">
              {t("quiet.claudeImport.failed", { reason: reason() })}{" "}
              <button type="button" class="qs-link qe-link" onClick={props.actions.rescan}>
                {t("quiet.claudeImport.retry")}
              </button>
            </div>
          )}
        </Match>

        <Match when={isLoading(props.phase)}>
          <div class="qs-empty" data-quiet="importLoading" role="status">
            {t("quiet.claudeImport.loading")}
          </div>
        </Match>

        <Match when={true}>
          <div class="qci-body">
            <div class="qci-tabs" role="tablist" aria-label={t("quiet.claudeImport.tabs")} onKeyDown={onTabsKey}>
              <For each={ALL_TABS}>
                {(value) => {
                  const ticked = () => (isKind(value) ? countIn(selection(), itemsOf(scan(), value)) : 0)

                  return (
                    <button
                      type="button"
                      role="tab"
                      id={tabId(value)}
                      data-tab={value}
                      aria-selected={tab() === value}
                      aria-controls={panelId}
                      tabindex={tab() === value ? 0 : -1}
                      onClick={() => select(value)}
                    >
                      {t(`quiet.claudeImport.tab.${value}`)}
                      <Show when={found(value) !== undefined}>
                        <span class="qci-count" data-ticked={ticked() > 0 ? "" : undefined}>
                          {ticked() > 0 ? `${ticked()}/${found(value)}` : found(value)}
                        </span>
                      </Show>
                    </button>
                  )
                }}
              </For>
            </div>

            <div class="qci-panel" role="tabpanel" id={panelId} aria-labelledby={tabId(tab())}>
              <Show
                when={kindTab()}
                fallback={<PresetsView phase={props.presets} actions={props.actions} onClose={close} />}
              >
                {(kind) => <KindView kind={kind()} phase={props.phase} actions={props.actions} />}
              </Show>
            </div>
          </div>
        </Match>
      </SwitchBlock>
    </div>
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

  const allTicked = () => {
    const list = items().filter(tickable)

    return list.length > 0 && list.every((item) => item.key in selection().picked)
  }

  return (
    <>
      <Show
        when={items().length > 0}
        fallback={
          <div class="qs-empty" data-quiet="importEmpty">
            {t(`quiet.claudeImport.empty.${props.kind}`)}
          </div>
        }
      >
        <ul
          class="qe-list qci-list"
          data-quiet="importList"
          data-kind={props.kind}
          aria-label={t(`quiet.claudeImport.tab.${props.kind}`)}
        >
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
        </ul>
      </Show>

      <Show when={(scan()?.problems.length ?? 0) > 0}>
        <div class="qci-problems" data-quiet="importProblems">
          <For each={scan()!.problems}>
            {(problem) => (
              <span class="qs-muted">
                {t("quiet.claudeImport.problem", { source: problem.source, message: problem.message })}
              </span>
            )}
          </For>
        </div>
      </Show>

      <Show when={errorOf(props.phase)}>
        {(reason) => (
          <div class="qci-status" data-quiet="importFailure" role="alert">
            {t("quiet.claudeImport.error", { reason: reason() })}{" "}
            <button type="button" class="qs-link qe-link" onClick={props.actions.dismissError}>
              {t("quiet.claudeImport.dismiss")}
            </button>
          </div>
        )}
      </Show>

      <div class="qci-footer qs-bench-buttons" data-quiet="importFooter">
        <button
          type="button"
          data-kind="primary"
          data-quiet="importGo"
          disabled={busy() || total() === 0}
          onClick={props.actions.apply}
        >
          {props.phase.type === "applying"
            ? t("quiet.claudeImport.importing")
            : t("quiet.claudeImport.go", { count: total() })}
        </button>
        <button
          type="button"
          data-quiet="importAll"
          disabled={busy() || items().filter(tickable).length === 0}
          onClick={() => props.actions.toggleAll(items())}
        >
          {allTicked() ? t("quiet.claudeImport.clear") : t("quiet.claudeImport.selectAll")}
        </button>
        <Show when={total() > here()}>
          <span class="qci-elsewhere qs-muted" data-quiet="importElsewhere">
            {t("quiet.claudeImport.elsewhere", { count: total() - here() })}
          </span>
        </Show>
        <button
          type="button"
          class="qs-link qe-link qci-rescan"
          data-quiet="importRescan"
          disabled={busy()}
          onClick={props.actions.rescan}
        >
          {props.phase.type === "scanning" ? t("quiet.claudeImport.scanning") : t("quiet.claudeImport.rescan")}
        </button>
      </div>
    </>
  )
}

const TONE = {
  new: "ok",
  same: "muted",
  changed: "warn",
  exists: "warn",
  builtin: "warn",
  blocked: "del",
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
    <li
      class="qe-item qci-item"
      data-quiet="importRow"
      data-key={props.item.key}
      data-state={state()}
      data-ticked={ticked() ? "" : undefined}
      data-disabled={tickable(props.item) ? undefined : ""}
    >
      <div class="qci-head">
        <label class="qe-check qci-check">
          <input
            type="checkbox"
            data-quiet="importCheckbox"
            aria-label={t("quiet.claudeImport.pick", { name: props.item.name })}
            checked={ticked()}
            disabled={!tickable(props.item) || props.busy}
            onChange={props.onToggle}
          />
          <span class="qe-name">{props.item.name}</span>
        </label>
        <span class="qe-badge qci-badge" data-quiet="importState" data-tone={TONE[state()]}>
          {stateText()}
        </span>
      </div>

      <div class="qci-detail">
        <div class="qci-meta">
          <Mono small tone="muted">
            {props.item.source}
          </Mono>
          <Show when={props.item.size > 0}>
            <span class="qs-muted">{formatSize(props.item.size)}</span>
          </Show>
          <Show when={props.item.files !== undefined && props.item.files > 0}>
            <span class="qs-muted">
              {language.plural("quiet.claudeImport.files", props.item.files ?? 0)}
            </span>
          </Show>
        </div>

        <Show when={props.item.blocked}>
          {(reason) => (
            <span class="qs-warn" data-quiet="importBlocked">
              {reason()}
            </span>
          )}
        </Show>

        <Show when={props.item.preview}>
          <div class="qci-preview-wrap">
            <pre class="qci-preview" id={previewId} data-quiet="importPreview" data-open={open() ? "" : undefined}>
              {props.item.preview}
            </pre>
            <Show when={isLong(props.item.preview)}>
              <button
                type="button"
                class="qs-link qe-link qci-more"
                aria-expanded={open()}
                aria-controls={previewId}
                onClick={() => setOpen(!open())}
              >
                {open() ? t("quiet.claudeImport.preview.less") : t("quiet.claudeImport.preview.more")}
              </button>
            </Show>
          </div>
        </Show>

        <Show when={props.item.model}>
          {(model) => (
            <div class="qci-line" data-quiet="importModel">
              <span class="qs-muted">{t("quiet.claudeImport.model")}</span>
              <Mono small>{model().claude}</Mono>
              <Show
                when={model().mapped}
                fallback={<span class="qs-muted">{t("quiet.claudeImport.model.empty")}</span>}
              >
                {(mapped) => (
                  <>
                    <span class="qs-muted">{t("quiet.claudeImport.model.becomes")}</span>
                    <Mono small>{mapped()}</Mono>
                  </>
                )}
              </Show>
              <Show when={model().note}>
                <span class="qs-muted qci-note">{model().note}</span>
              </Show>
            </div>
          )}
        </Show>

        <Show when={props.item.secrets.length > 0}>
          <div class="qci-line" data-quiet="importSecrets">
            <span class="qs-muted">
              {language.plural("quiet.claudeImport.secrets", props.item.secrets.length)}
            </span>
            <Mono small>{props.item.secrets.join(", ")}</Mono>
          </div>
        </Show>

        <Show when={props.item.project}>
          {(project) => (
            <div class="qci-line qci-project" data-quiet="importProject">
              <span class="qs-muted">{t("quiet.claudeImport.project")}</span>
              <Mono small>{project().directory}</Mono>
              <Show when={!project().exists}>
                <span class="qs-warn">{t("quiet.claudeImport.project.missing")}</span>
              </Show>
              <span class="qs-muted qci-note">{t("quiet.claudeImport.project.approval")}</span>
            </div>
          )}
        </Show>

        <Show when={props.item.notes.length > 0}>
          <ul class="qci-notes" data-quiet="importNotes">
            <For each={props.item.notes}>{(note) => <li class="qs-muted">{note}</li>}</For>
          </ul>
        </Show>

        <Show when={decide()}>
          <div class="qci-decision" data-quiet="importDecision">
            <Segment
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
            <span class="qs-muted">
              {props.item.conflict === "changed"
                ? t("quiet.claudeImport.decision.hintChanged")
                : canReplace(props.item)
                  ? t("quiet.claudeImport.decision.hint")
                  : t("quiet.claudeImport.decision.hintBuiltin", { name: props.item.name })}
            </span>
          </div>
        </Show>
      </div>
    </li>
  )
}

// --- what came over -----------------------------------------------------------------------------------------------

function ReportView(props: { report: Report; actions: ClaudeImportActions; onClose: () => void }) {
  const t = useLanguage().t

  return (
    <section class="qs-section qci-report" data-quiet="importResult">
      <div class="qe-result" role="status" data-quiet="importDoneLine">
        {props.report.imported.length === 0
          ? t("quiet.claudeImport.report.none")
          : t("quiet.claudeImport.report.done", { count: props.report.imported.length })}
      </div>

      <Show when={props.report.imported.length > 0}>
        <ul class="qe-list" data-quiet="importDoneList">
          <For each={props.report.imported}>
            {(done) => (
              <li class="qe-item qci-done" data-quiet="importDoneRow" data-key={done.key}>
                <span class="qe-name">
                  {done.name}
                  <span class="qs-muted qci-kind">{t(`quiet.claudeImport.kind.${done.kind}`)}</span>
                </span>
                <Mono small tone="muted">
                  {done.into}
                </Mono>
                <Index each={done.notes}>{(note) => <span class="qs-muted">{note()}</span>}</Index>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <Show when={props.report.skipped.length > 0}>
        <div class="qe-skipped" data-quiet="importNotImported">
          <span class="qe-skipped-title">
            {t("quiet.claudeImport.report.skipped", { count: props.report.skipped.length })}
          </span>
          <For each={props.report.skipped}>
            {(left) => (
              <span class="qs-muted">
                {left.name}: {left.reason}
              </span>
            )}
          </For>
        </div>
      </Show>

      <div class="qs-bench-buttons qci-footer">
        <button type="button" data-kind="primary" data-quiet="importDone" onClick={props.onClose}>
          {t("quiet.claudeImport.report.close")}
        </button>
        <button type="button" data-quiet="importMore" onClick={props.actions.more}>
          {t("quiet.claudeImport.report.more")}
        </button>
      </div>
    </section>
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
        <div class="qs-empty" role="status" data-quiet="presetsLoading">
          {t("quiet.environments.import.loading")}
        </div>
      </Match>

      <Match when={props.phase.type === "failed" ? props.phase.reason : undefined}>
        {(reason) => (
          <div class="qci-status" data-quiet="presetsError" role="alert">
            {t("quiet.environments.import.failed", { reason: reason() })}{" "}
            <button type="button" class="qs-link qe-link" onClick={props.actions.presets.again}>
              {t("quiet.claudeImport.retry")}
            </button>
          </div>
        )}
      </Match>

      <Match when={ready()}>
        {(phase) => (
          <>
            <div class="qci-lead" data-quiet="presetsLead">
              <span>{t("quiet.environments.import.hint")}</span>
              <span>{t("quiet.environments.import.writable")}</span>
            </div>

            <Show when={phase().presets.presets.length === 0}>
              <div class="qs-empty" data-quiet="presetsEmpty">
                {t("quiet.environments.import.none")}
              </div>
            </Show>

            <ul class="qe-list" data-quiet="presetsList">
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
            </ul>

            <Show when={phase().presets.skipped.length > 0}>
              <div class="qe-skipped" data-quiet="presetsSkipped">
                <span class="qe-skipped-title">
                  {t("quiet.environments.import.skipped", { count: phase().presets.skipped.length })}
                </span>
                <For each={phase().presets.skipped}>
                  {(item) => (
                    <span class="qs-muted">
                      {item.name}: {item.reason}
                    </span>
                  )}
                </For>
              </div>
            </Show>

            <Show when={props.phase.type === "ready" ? props.phase.error : undefined}>
              {(reason) => (
                <div class="qci-status" data-quiet="presetsFailure" role="alert">
                  {t("quiet.claudeImport.error", { reason: reason() })}
                </div>
              )}
            </Show>

            <div class="qci-footer qs-bench-buttons" data-quiet="presetsFooter">
              <button
                type="button"
                data-kind="primary"
                data-quiet="presetsGo"
                disabled={phase().type === "importing" || keys().length === 0}
                onClick={props.actions.presets.import}
              >
                {phase().type === "importing"
                  ? t("quiet.claudeImport.importing")
                  : t("quiet.environments.import.go", { count: keys().length })}
              </button>
            </div>
          </>
        )}
      </Match>

      <Match when={done()}>
        {(result) => (
          <section class="qs-section qci-report" data-quiet="presetsResult">
            <div class="qe-result" role="status">
              {t("quiet.environments.import.done", { count: result().imported })}
            </div>
            <Show when={result().skipped.length > 0}>
              <div class="qe-skipped" data-quiet="presetsNotImported">
                <span class="qe-skipped-title">
                  {t("quiet.environments.import.notImported", { count: result().skipped.length })}
                </span>
                <For each={result().skipped}>
                  {(item) => (
                    <span class="qs-muted">
                      {item.name}: {item.reason}
                    </span>
                  )}
                </For>
              </div>
            </Show>
            <div class="qs-bench-buttons qci-footer">
              <button type="button" data-kind="primary" data-quiet="presetsDone" onClick={props.onClose}>
                {t("quiet.claudeImport.report.close")}
              </button>
              <button type="button" data-quiet="presetsMore" onClick={props.actions.presets.again}>
                {t("quiet.claudeImport.report.more")}
              </button>
            </div>
          </section>
        )}
      </Match>
    </SwitchBlock>
  )
}

function PresetRow(props: { preset: Preset; ticked: boolean; busy: boolean; onToggle: () => void }) {
  const t = useLanguage().t

  return (
    <li
      class="qe-item"
      data-quiet="presetRow"
      data-key={props.preset.key}
      data-disabled={importable(props.preset) ? undefined : ""}
    >
      <label class="qe-check">
        <input
          type="checkbox"
          data-quiet="presetCheckbox"
          aria-label={t("quiet.environments.import.pick", { name: props.preset.name })}
          checked={props.ticked}
          disabled={!importable(props.preset) || props.busy}
          onChange={props.onToggle}
        />
        <span class="qe-item-text">
          <span class="qe-name">{props.preset.name}</span>
          <Mono small tone="muted">
            {presetSummary(props.preset, summaryLabels(t))}
          </Mono>
          <Show when={props.preset.account}>
            {(account) => (
              <Mono small tone="muted">
                {t("quiet.environments.import.account", { account: account() })}
              </Mono>
            )}
          </Show>
          <span class="qe-folders" data-quiet="presetFolders">
            <span class="qs-muted">{t("quiet.environments.import.folders")}</span>
            <For each={[props.preset.cwd, ...props.preset.additionalFolders]}>
              {(folder) => (
                <Mono small tone="muted">
                  {folder}
                </Mono>
              )}
            </For>
          </span>
          <Show when={props.preset.problem}>
            {(problem) => (
              <span class="qs-warn" data-quiet="presetProblem">
                {problem()}
              </span>
            )}
          </Show>
          <Show when={props.preset.note}>
            {(note) => (
              <Mono small tone="muted">
                <span data-quiet="presetNote">{note()}</span>
              </Mono>
            )}
          </Show>
        </span>
      </label>
    </li>
  )
}

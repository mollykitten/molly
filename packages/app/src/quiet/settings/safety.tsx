import { createSignal, For, Match, Show, Switch as SwitchBlock } from "solid-js"
import type { MollySettings } from "@opencode/schema/molly-settings"
import { useLanguage } from "@/runtime/i18n/language"
import { PERMISSION_LABEL_KEYS, PERMISSION_MODES } from "@/composer/permission-mode"
import { CircleCheckIcon, CircleCrossIcon, CircleDotIcon, ShieldIcon, WarningIcon } from "../shell/icons"
import type { DecisionRow, SafetyProps } from "./model"
import { ErrorLine, LinkButton, Mono, Notice, Row, SectionHead, Segment, Switch, Th } from "./parts"
import "./settings.css"

const SANDBOX_MODES = ["off", "ask", "on"] as const

const CHECKS_MODES = ["executors", "always", "off"] as const

const FILTERS = ["all", "asked", "denied", "escapes"] as const

/** The first `shown` entries joined, and how many more there are. */
function summary(items: readonly string[], shown: number) {
  return { text: items.slice(0, shown).join(", "), more: Math.max(0, items.length - shown) }
}

/**
 * Settings, Safety (screen 16): the sandbox, the rules and the decision log, the checks and the verify profile. It
 * renders into the settings screen's `main`, which stacks its direct children.
 */
export function QuietSafety(props: SafetyProps) {
  const language = useLanguage()
  const t = language.t

  const sandbox = () => props.safety.sandbox
  const judge = () => props.safety.judge
  const verify = () => props.safety.verify

  const modeItems = () => PERMISSION_MODES.map((value) => ({ value, label: t(PERMISSION_LABEL_KEYS[value]) }))

  const writable = () => {
    const parts = summary(sandbox().writable, 4)

    return parts.more > 0
      ? t("quiet.safety.writable.hintMore", { folders: parts.text, count: parts.more })
      : t("quiet.safety.writable.hint", { folders: parts.text })
  }

  const neverReadable = () => {
    const parts = summary(sandbox().neverReadable, 6)

    return parts.more > 0
      ? t("quiet.safety.never.hintMore", { paths: parts.text, count: parts.more })
      : t("quiet.safety.never.hint", { paths: parts.text })
  }

  // Bypass permissions as the default reaches every session that has no mode of its own (the CLI, old sessions, automations),
  // so choosing it asks first; the other modes are one click.
  const [confirmBypass, setConfirmBypass] = createSignal(false)

  const hosts = () =>
    sandbox().prodHosts.length > 0
      ? t("quiet.safety.hosts.hint", { hosts: sandbox().prodHosts.join(", ") })
      : t("quiet.safety.hosts.none")

  const reviewers = () =>
    judge().models.length > 0
      ? t("quiet.safety.reviewers.hint", { models: judge().models.join(t("quiet.safety.reviewers.then")) })
      : t("quiet.safety.reviewers.none")

  return (
    <div class="qs-page" data-page="safety">
      <div class="qs-intro" data-quiet="intro">
        <h1>{t("quiet.safety.title")}</h1>
        <div>{t("quiet.safety.description")}</div>
      </div>

      <section class="qs-section" data-quiet="sandboxSection">
        <SectionHead title={t("quiet.safety.sandbox.title")} hint={t("quiet.safety.sandbox.description")} />
        <div class="qs-row" data-mode="" data-quiet="modeRow">
          <div class="qs-row-text" data-wide="">
            <span class="qs-row-title">{t("quiet.safety.defaultMode.title")}</span>
            <span class="qs-row-hint">{t("quiet.safety.defaultMode.hint")}</span>
          </div>
          <Segment
            label={t("quiet.safety.defaultMode.label")}
            items={modeItems()}
            value={sandbox().defaultMode}
            disabled={props.busy}
            onChange={(mode) => {
              if (mode === "bypass" && sandbox().defaultMode !== "bypass") return setConfirmBypass(true)

              setConfirmBypass(false)
              props.actions.setDefaultMode(mode)
            }}
            quiet="modeSegment"
          />
        </div>
        <Show when={confirmBypass()}>
          <div class="qs-confirm" role="alertdialog" aria-label={t("quiet.safety.defaultMode.bypassAsk")} data-quiet="bypassConfirm">
            <Notice tone="warn" icon={<WarningIcon size={14} />}>
              {t("quiet.safety.defaultMode.bypassAsk")}
            </Notice>
            <div>
              <button
                type="button"
                data-danger=""
                onClick={() => {
                  setConfirmBypass(false)
                  props.actions.setDefaultMode("bypass")
                }}
              >
                {t("quiet.safety.defaultMode.bypassConfirm")}
              </button>
              <button type="button" onClick={() => setConfirmBypass(false)}>
                {t("quiet.safety.class.cancel")}
              </button>
            </div>
          </div>
        </Show>
        <Row title={t("quiet.safety.network.title")} hint={t("quiet.safety.network.hint")}>
          <Switch
            label={t("quiet.safety.network.title")}
            checked={sandbox().network}
            disabled={props.busy}
            onChange={(on) => props.actions.setNetwork(on)}
            quiet="networkSwitch"
          />
        </Row>
        <Row title={t("quiet.safety.keychain.title")} hint={t("quiet.safety.keychain.hint")}>
          <Switch
            label={t("quiet.safety.keychain.label")}
            checked={sandbox().keychain}
            disabled={props.busy}
            onChange={(on) => props.actions.setKeychain(on)}
          />
        </Row>
        <Row title={t("quiet.safety.writable.title")} hint={writable()}>
          <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("sandbox")}>{t("quiet.safety.edit")}</LinkButton>
        </Row>
        <Row title={t("quiet.safety.never.title")} hint={neverReadable()}>
          <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("sandbox")}>{t("quiet.safety.edit")}</LinkButton>
        </Row>
        <Show when={!sandbox().supported}>
          <Notice tone="warn" icon={<WarningIcon size={14} />} quiet="sandboxNotice">
            {t("quiet.safety.unsupported")}
          </Notice>
        </Show>
        <div class="qs-table-wrap" data-pad="">
          <table class="qs-table qs-tn" data-quiet="agentTable" data-min="420">
            <thead>
              <tr>
                <Th>{t("quiet.safety.agents.agent")}</Th>
                <Th>{t("quiet.safety.agents.mode")}</Th>
                <Th>{t("quiet.safety.agents.network")}</Th>
              </tr>
            </thead>
            <tbody>
              <For each={sandbox().classes}>
                {(item) => (
                  <tr>
                    <td>
                      <Mono tone="strong">{item.agents.length === 1 ? item.agents[0] : t(`quiet.safety.class.${item.class}`)}</Mono>
                    </td>
                    <td>
                      <ClassMode
                        label={t(`quiet.safety.class.${item.class}`)}
                        value={item.mode}
                        disabled={props.busy}
                        onChange={(mode) => props.actions.setClass(item.class, mode)}
                      />
                    </td>
                    <td>{item.network ? t("quiet.safety.on") : t("quiet.safety.off")}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
        <ErrorLine message={props.error} />
      </section>

      <section class="qs-section" data-quiet="rulesSection">
        <SectionHead title={t("quiet.safety.rules.title")} hint={t("quiet.safety.rules.description")} />
        <Row title={t("quiet.safety.hosts.title")} hint={hosts()}>
          <span class="qs-links">
            <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("sandbox")}>{t("quiet.safety.edit")}</LinkButton>
          </span>
        </Row>
        <Row title={t("quiet.safety.gray.title")} hint={t("quiet.safety.gray.hint")}>
          <Switch
            label={t("quiet.safety.gray.label")}
            checked={sandbox().grayCases}
            disabled={props.busy}
            onChange={(on) => props.actions.setGrayCases(on)}
          />
        </Row>
        <div class="qs-log-head" data-quiet="decisionsHead">
          <h2>{t("quiet.safety.decisions.title")}</h2>
          <div class="qs-filters">
            <For each={FILTERS}>
              {(filter) => (
                <a
                  href="#"
                  aria-current={props.filter === filter ? "true" : undefined}
                  onClick={(event) => {
                    event.preventDefault()
                    props.actions.setFilter(filter)
                  }}
                >
                  {t(`quiet.safety.filter.${filter}`)}
                </a>
              )}
            </For>
          </div>
        </div>
        <div class="qs-table-wrap">
          <table class="qs-table" data-quiet="decisionsTable" data-min="760">
            <thead>
              <tr>
                <Th>{t("quiet.safety.decisions.time")}</Th>
                <Th>{t("quiet.safety.decisions.verdict")}</Th>
                <Th>{t("quiet.safety.decisions.rule")}</Th>
                <Th>{t("quiet.safety.decisions.command")}</Th>
                <Th>{t("quiet.safety.decisions.agent")}</Th>
              </tr>
            </thead>
            <tbody>
              <For each={props.decisions}>{(row) => <DecisionLine row={row} />}</For>
            </tbody>
          </table>
          <Show when={props.decisions.length === 0}>
            <div class="qs-empty">{t("quiet.safety.decisions.empty")}</div>
          </Show>
        </div>
        <div class="qs-foot" data-quiet="decisionsFooter">
          <span>{t("quiet.safety.decisions.kept", { file: props.safety.decisionsFile })}</span>
          <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("decisions")}>{t("quiet.safety.decisions.open")}</LinkButton>
        </div>
      </section>

      <section class="qs-section" data-quiet="checksSection">
        <SectionHead title={t("quiet.safety.checks.title")} hint={t("quiet.safety.checks.description")} />
        <div class="qs-row" data-mode="">
          <div class="qs-row-text" data-wide="">
            <span class="qs-row-title">{t("quiet.safety.checks.who.title")}</span>
            <span class="qs-row-hint">{t("quiet.safety.checks.who.hint")}</span>
          </div>
          <Segment
            label={t("quiet.safety.checks.label")}
            items={CHECKS_MODES.map((value) => ({ value, label: t(`quiet.safety.checks.${value}`) }))}
            value={judge().userMode}
            disabled={props.busy}
            onChange={(mode) => props.actions.setChecks(mode)}
            quiet="checksSegment"
          />
        </div>
        <Show when={judge().overriddenByProject}>
          <Notice icon={<ShieldIcon size={14} />}>
            {t("quiet.safety.checks.project", { mode: t(`quiet.safety.checks.${judge().mode}`) })}
          </Notice>
        </Show>
        <Row title={t("quiet.safety.reviewers.title")} hint={reviewers()}>
          <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("judge")}>{t("quiet.safety.edit")}</LinkButton>
        </Row>
        <Row title={t("quiet.safety.rounds.title")} hint={t("quiet.safety.rounds.hint")}>
          <span class="qs-stepper">
            <button
              type="button"
              aria-label={t("quiet.safety.rounds.fewer")}
              disabled={props.busy || judge().maxRounds <= 1}
              onClick={() => props.actions.setRounds(judge().maxRounds - 1)}
            >
              −
            </button>
            <span class="qs-tn">{judge().maxRounds}</span>
            <button
              type="button"
              aria-label={t("quiet.safety.rounds.more")}
              disabled={props.busy || judge().maxRounds >= 10}
              onClick={() => props.actions.setRounds(judge().maxRounds + 1)}
            >
              +
            </button>
          </span>
        </Row>
        <div class="qs-log-head" data-quiet="verifyHead">
          <div class="qs-verify-title">
            <h2>{t("quiet.safety.verify.title")}</h2>
            <Mono small tone="muted">
              .molly/verify.json
            </Mono>
          </div>
          <ProjectPicker projects={props.projects} value={props.project} onChange={(key) => props.actions.setProject(key)} />
        </div>
        <SwitchBlock>
          <Match when={verify().state === "missing" || verify().state === "invalid"}>
            <div class="qs-empty" data-quiet="verifyTable">
              {verify().state === "missing"
                ? t("quiet.safety.verify.missing")
                : t("quiet.safety.verify.invalid", { problem: verify().problem ?? "" })}
            </div>
          </Match>
          <Match when={true}>
            <div class="qs-table-wrap">
              <table class="qs-table qs-tn" data-quiet="verifyTable" data-min="640">
                <thead>
                  <tr>
                    <Th>{t("quiet.safety.verify.name")}</Th>
                    <Th>{t("quiet.safety.verify.command")}</Th>
                    <Th>{t("quiet.safety.verify.needed")}</Th>
                    <Th end>{t("quiet.safety.verify.limit")}</Th>
                    <Th>{t("quiet.safety.verify.last")}</Th>
                  </tr>
                </thead>
                <tbody>
                  <For each={verify().commands}>
                    {(command) => (
                      <tr>
                        <td>
                          <Mono tone="strong">{command.name}</Mono>
                        </td>
                        <td>
                          <Mono tone="soft">{command.command}</Mono>
                        </td>
                        <td data-muted="">
                          {command.required ? t("quiet.safety.verify.required") : t("quiet.safety.verify.optional")}
                        </td>
                        <td data-muted="" data-end="">
                          {command.timeoutSec} s
                        </td>
                        <td>
                          <Show when={command.lastRun} fallback={<span class="qs-muted">{t("quiet.safety.verify.never")}</span>}>
                            {(last) => (
                              <span class="qs-verdict" data-tone={last().status === "passed" ? "ok" : "del"}>
                                {last().status === "passed" ? <CircleCheckIcon size={13} /> : <CircleCrossIcon size={13} />}
                                {last().detail}
                              </span>
                            )}
                          </Show>
                        </td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </Match>
        </SwitchBlock>
        <Show when={verify().state === "unapproved" || verify().state === "changed"}>
          <div class="qs-trust" role="group" aria-label={t("quiet.safety.trust.label")}>
            <div>
              <span class="qs-row-title">
                {verify().state === "changed" ? t("quiet.safety.trust.changed") : t("quiet.safety.trust.unapproved")}
              </span>
              <span class="qs-row-hint">{t("quiet.safety.trust.hint")}</span>
            </div>
            <button type="button" disabled={props.busy || !verify().hash} onClick={() => verify().hash && props.actions.trust(verify().hash!)}>
              {t("quiet.safety.trust.action")}
            </button>
          </div>
        </Show>
        <div class="qs-actions" data-quiet="verifyActions">
          <button type="button" data-kind="outline" disabled title={t("quiet.safety.verify.soon")}>
            {t("quiet.safety.verify.add")}
          </button>
          <button type="button" data-kind="quiet" disabled title={t("quiet.safety.verify.soon")}>
            {t("quiet.safety.verify.propose")}
          </button>
          <span>{t("quiet.safety.verify.proposeHint")}</span>
        </div>
        <Notice icon={<ShieldIcon size={14} />} quiet="verifyNote">
          {t("quiet.safety.verify.changeNote")}
        </Notice>
      </section>
    </div>
  )
}

/** A class's mode in the agent table: text that opens the three choices; turning the sandbox off asks first. */
function ClassMode(props: {
  label: string
  value: MollySettings.SandboxMode
  disabled?: boolean
  onChange: (mode: MollySettings.SandboxMode) => void
}) {
  const t = useLanguage().t
  const [open, setOpen] = createSignal(false)
  const [confirm, setConfirm] = createSignal(false)

  const close = () => {
    setOpen(false)
    setConfirm(false)
  }

  return (
    <Show
      when={open()}
      fallback={
        <button
          type="button"
          class="qs-cell-button"
          disabled={props.disabled}
          aria-haspopup="true"
          aria-label={t("quiet.safety.class.change", { name: props.label })}
          onClick={() => setOpen(true)}
        >
          {t(`quiet.safety.mode.${props.value}`)}
        </button>
      }
    >
      <span class="qs-cell-edit" onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), close())}>
        <Show
          when={!confirm()}
          fallback={
            <>
              <span class="qs-warn">{t("quiet.safety.class.offAsk", { name: props.label })}</span>
              <button
                type="button"
                data-danger=""
                onClick={() => {
                  close()
                  props.onChange("off")
                }}
              >
                {t("quiet.safety.class.offConfirm")}
              </button>
              <button type="button" onClick={close}>
                {t("quiet.safety.class.cancel")}
              </button>
            </>
          }
        >
          <For each={SANDBOX_MODES}>
            {(mode) => (
              <button
                type="button"
                aria-pressed={props.value === mode}
                onClick={() => {
                  if (mode === "off" && props.value !== "off") return setConfirm(true)

                  close()

                  if (mode !== props.value) props.onChange(mode)
                }}
              >
                {t(`quiet.safety.mode.${mode}`)}
              </button>
            )}
          </For>
          <button type="button" onClick={close}>
            {t("quiet.safety.class.cancel")}
          </button>
        </Show>
      </span>
    </Show>
  )
}

function ProjectPicker(props: {
  projects: readonly { key: string; name: string }[]
  value: string
  onChange: (key: string) => void
}) {
  const t = useLanguage().t
  const [open, setOpen] = createSignal(false)
  const current = () => props.projects.find((item) => item.key === props.value)?.name ?? props.value

  return (
    <div class="qs-picker">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open()}
        aria-label={t("quiet.safety.verify.project")}
        disabled={props.projects.length < 2}
        onClick={() => setOpen(!open())}
      >
        {current()} ▾
      </button>
      <Show when={open()}>
        <ul role="listbox" aria-label={t("quiet.safety.verify.project")} onKeyDown={(event) => event.key === "Escape" && setOpen(false)}>
          <For each={props.projects}>
            {(item) => (
              <li
                role="option"
                tabindex="0"
                aria-selected={item.key === props.value}
                onClick={() => {
                  setOpen(false)
                  props.onChange(item.key)
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return
                  event.preventDefault()
                  setOpen(false)
                  props.onChange(item.key)
                }}
              >
                {item.name}
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}

function DecisionLine(props: { row: DecisionRow }) {
  const t = useLanguage().t
  const row = () => props.row

  return (
    <tr>
      <td>
        <Mono small tone="muted">
          <span class="qs-tn">{row().time}</span>
        </Mono>
      </td>
      <td>
        <span class="qs-verdict" data-tone={tone(row().verdict)}>
          <SwitchBlock>
            <Match when={row().verdict === "asked"}>
              <CircleDotIcon size={13} />
            </Match>
            <Match when={row().verdict === "denied" || row().verdict === "escape-refused"}>
              <CircleCrossIcon size={13} />
            </Match>
            <Match when={true}>
              <CircleCheckIcon size={13} />
            </Match>
          </SwitchBlock>
          {t(`quiet.safety.verdict.${row().verdict}`)}
        </span>
      </td>
      <td>
        <Mono small tone="muted">
          {row().rule}
        </Mono>
      </td>
      <td>
        <span class="qs-clip">
          <Mono tone="soft">{row().command}</Mono>
        </span>
      </td>
      <td data-muted="">{row().agent}</td>
    </tr>
  )
}

const tone = (verdict: MollySettings.DecisionVerdict) =>
  verdict === "asked" ? "accent" : verdict === "denied" || verdict === "escape-refused" ? "del" : "ok"

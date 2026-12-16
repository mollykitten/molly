import { createSignal, For, Match, Show, Switch as SwitchBlock, type JSX } from "solid-js"
import type { MollySettings } from "@opencode/schema/molly-settings"
import { useLanguage } from "@/runtime/i18n/language"
import { PERMISSION_LABEL_KEYS, PERMISSION_MODES } from "@/composer/permission-mode"
import { CircleCheckIcon, CircleCrossIcon, CircleDotIcon, ShieldIcon, WarningIcon } from "@molly/quiet-kit/icons"
import {
  Button,
  Card,
  Chip,
  EmptyState,
  Footnote,
  Inline,
  LinkButton,
  Mono,
  Notice,
  Row,
  Section,
  Segmented,
  SettingsPage,
  Select,
  Table,
  Td,
  Text,
  Th,
  Toggle,
} from "@molly/quiet-kit"
import type { DecisionRow, SafetyProps } from "./model"
import "./safety.css"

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
    <SettingsPage page="safety" title={t("quiet.safety.title")} description={t("quiet.safety.description")}>
      <Section quiet="sandboxSection" gap={3} title={t("quiet.safety.sandbox.title")} description={t(sandbox().supported ? "quiet.safety.sandbox.description" : "quiet.safety.sandbox.description.unsupported")}>
        <Row quiet="modeRow" title={t("quiet.safety.defaultMode.title")} description={t("quiet.safety.defaultMode.hint")}>
          <Segmented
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
        </Row>
        <Show when={confirmBypass()}>
          <Card tone="warn" role="alertdialog" aria-label={t("quiet.safety.defaultMode.bypassAsk")} quiet="bypassConfirm">
            <Notice
              tone="warning"
              icon={<WarningIcon size={14} />}
              actions={
                <>
                  <Button
                    variant="danger"
                    onClick={() => {
                      setConfirmBypass(false)
                      props.actions.setDefaultMode("bypass")
                    }}
                  >
                    {t("quiet.safety.defaultMode.bypassConfirm")}
                  </Button>
                  <Button onClick={() => setConfirmBypass(false)}>{t("quiet.safety.class.cancel")}</Button>
                </>
              }
            >
              {t("quiet.safety.defaultMode.bypassAsk")}
            </Notice>
          </Card>
        </Show>
        <Row title={t("quiet.safety.network.title")} description={t("quiet.safety.network.hint")}>
          <Toggle
            label={t("quiet.safety.network.title")}
            checked={sandbox().network}
            disabled={props.busy}
            onChange={(on) => props.actions.setNetwork(on)}
            quiet="networkSwitch"
          />
        </Row>
        <Row title={t("quiet.safety.keychain.title")} description={t("quiet.safety.keychain.hint")}>
          <Toggle
            label={t("quiet.safety.keychain.label")}
            checked={sandbox().keychain}
            disabled={props.busy}
            onChange={(on) => props.actions.setKeychain(on)}
          />
        </Row>
        <Row title={t("quiet.safety.writable.title")} description={writable()}>
          <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("sandbox")}>
            {t("quiet.safety.edit")}
          </LinkButton>
        </Row>
        <Row title={t("quiet.safety.never.title")} description={neverReadable()}>
          <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("sandbox")}>
            {t("quiet.safety.edit")}
          </LinkButton>
        </Row>
        <Show when={!sandbox().supported}>
          <Notice tone="warning" icon={<WarningIcon size={14} />} quiet="sandboxNotice">
            {t("quiet.safety.unsupported")}
          </Notice>
        </Show>
        <Table fill roomy quiet="agentTable">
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
                  <Td>
                    <Mono tone="strong">{item.agents.length === 1 ? item.agents[0] : t(`quiet.safety.class.${item.class}`)}</Mono>
                  </Td>
                  <Td flush>
                    <ClassMode
                      label={t(`quiet.safety.class.${item.class}`)}
                      value={item.mode}
                      disabled={props.busy}
                      onChange={(mode) => props.actions.setClass(item.class, mode)}
                    />
                  </Td>
                  <Td>{item.network ? t("quiet.safety.on") : t("quiet.safety.off")}</Td>
                </tr>
              )}
            </For>
          </tbody>
        </Table>
        <ErrorLine message={props.error} />
      </Section>

      <Show when={props.learning}>
        {(learning) => (
          <Section quiet="learningSection" gap={3} title={t("quiet.safety.learning.title")} description={t("quiet.safety.learning.description")}>
            <Row title={t("quiet.safety.learning.apply.title")} description={t("quiet.safety.learning.apply.hint")}>
              <Toggle
                label={t("quiet.safety.learning.apply.title")}
                checked={learning().apply === "auto"}
                onChange={(on) => learning().onApply(on ? "auto" : "ask")}
              />
            </Row>
            <ErrorLine message={learning().error} />
          </Section>
        )}
      </Show>

      <Section quiet="rulesSection" gap={3} title={t("quiet.safety.rules.title")} description={t("quiet.safety.rules.description")}>
        <Row title={t("quiet.safety.hosts.title")} description={hosts()}>
          <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("sandbox")}>
            {t("quiet.safety.edit")}
          </LinkButton>
        </Row>
        <Row title={t("quiet.safety.gray.title")} description={t("quiet.safety.gray.hint")}>
          <Toggle
            label={t("quiet.safety.gray.label")}
            checked={sandbox().grayCases}
            disabled={props.busy}
            onChange={(on) => props.actions.setGrayCases(on)}
          />
        </Row>
        {/* The decision log's heading: a section of its own with only a head, so the filters sit beside the title. */}
        <Section
          quiet="decisionsHead"
          title={t("quiet.safety.decisions.title")}
          aside={
            <Inline gap={3} wrap quiet="decisionsFilters">
              <For each={FILTERS}>
                {(filter) => (
                  <Chip pressed={props.filter === filter} onChange={() => props.actions.setFilter(filter)}>
                    {t(`quiet.safety.filter.${filter}`)}
                  </Chip>
                )}
              </For>
            </Inline>
          }
        />
        <Table quiet="decisionsTable">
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
        </Table>
        <Show when={props.decisions.length === 0}>
          <EmptyState>{t("quiet.safety.decisions.empty")}</EmptyState>
        </Show>
        <Footnote quiet="decisionsFooter">
          <Inline gap={2} wrap justify="between">
            <span>{t("quiet.safety.decisions.kept", { file: props.safety.decisionsFile })}</span>
            <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("decisions")}>
              {t("quiet.safety.decisions.open")}
            </LinkButton>
          </Inline>
        </Footnote>
      </Section>

      <Section quiet="checksSection" gap={3} title={t("quiet.safety.checks.title")} description={t("quiet.safety.checks.description")}>
        <Row title={t("quiet.safety.checks.who.title")} description={t("quiet.safety.checks.who.hint")}>
          <Segmented
            label={t("quiet.safety.checks.label")}
            items={CHECKS_MODES.map((value) => ({ value, label: t(`quiet.safety.checks.${value}`) }))}
            value={judge().userMode}
            disabled={props.busy}
            onChange={(mode) => props.actions.setChecks(mode)}
            quiet="checksSegment"
          />
        </Row>
        <Show when={judge().overriddenByProject}>
          <Notice icon={<ShieldIcon size={14} />}>
            {t("quiet.safety.checks.project", { mode: t(`quiet.safety.checks.${judge().mode}`) })}
          </Notice>
        </Show>
        <Row title={t("quiet.safety.reviewers.title")} description={reviewers()}>
          <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("judge")}>
            {t("quiet.safety.edit")}
          </LinkButton>
        </Row>
        <Row title={t("quiet.safety.rounds.title")} description={t("quiet.safety.rounds.hint")}>
          <Inline gap={2}>
            <Button
              size="sm"
              aria-label={t("quiet.safety.rounds.fewer")}
              disabled={props.busy || judge().maxRounds <= 1}
              onClick={() => props.actions.setRounds(judge().maxRounds - 1)}
            >
              −
            </Button>
            <Mono tone="strong">{judge().maxRounds}</Mono>
            <Button
              size="sm"
              aria-label={t("quiet.safety.rounds.more")}
              disabled={props.busy || judge().maxRounds >= 10}
              onClick={() => props.actions.setRounds(judge().maxRounds + 1)}
            >
              +
            </Button>
          </Inline>
        </Row>
        {/* The verify profile's heading, as the decision log's: only a head, with the project picker beside the title. */}
        <Section
          quiet="verifyHead"
          title={t("quiet.safety.verify.title")}
          description={<Mono tone="muted">.molly/verify.json</Mono>}
          aside={
            <Select
              label={t("quiet.safety.verify.project")}
              items={props.projects.map((item) => ({ value: item.key, label: item.name }))}
              value={props.project}
              disabled={props.projects.length < 2}
              onChange={(key) => props.actions.setProject(key)}
            />
          }
        />
        <SwitchBlock>
          <Match when={verify().state === "missing" || verify().state === "invalid"}>
            <EmptyState quiet="verifyTable">
              {verify().state === "missing"
                ? t("quiet.safety.verify.missing")
                : t("quiet.safety.verify.invalid", { problem: verify().problem ?? "" })}
            </EmptyState>
          </Match>
          <Match when={true}>
            <Table quiet="verifyTable">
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
                      <Td>
                        <Mono tone="strong">{command.name}</Mono>
                      </Td>
                      <Td>
                        <Mono>{command.command}</Mono>
                      </Td>
                      <Td tone="muted">{command.required ? t("quiet.safety.verify.required") : t("quiet.safety.verify.optional")}</Td>
                      <Td tone="muted" end>
                        {command.timeoutSec} s
                      </Td>
                      <Show
                        when={command.lastRun}
                        fallback={
                          <Td tone="muted">{t("quiet.safety.verify.never")}</Td>
                        }
                      >
                        {(last) => (
                          <VerdictCell
                            tone={last().status === "passed" ? "ok" : "danger"}
                            icon={last().status === "passed" ? <CircleCheckIcon size={13} /> : <CircleCrossIcon size={13} />}
                          >
                            {last().detail}
                          </VerdictCell>
                        )}
                      </Show>
                    </tr>
                  )}
                </For>
              </tbody>
            </Table>
          </Match>
        </SwitchBlock>
        <Show when={verify().state === "unapproved" || verify().state === "changed"}>
          <Row
            quiet="trustRow"
            role="group"
            aria-label={t("quiet.safety.trust.label")}
            title={verify().state === "changed" ? t("quiet.safety.trust.changed") : t("quiet.safety.trust.unapproved")}
            description={t("quiet.safety.trust.hint")}
          >
            <Button disabled={props.busy || !verify().hash} onClick={() => verify().hash && props.actions.trust(verify().hash!)}>
              {t("quiet.safety.trust.action")}
            </Button>
          </Row>
        </Show>
        <Inline gap={4} wrap quiet="verifyActions">
          <Inline gap={2}>
            <Button size="lg" disabled title={t("quiet.safety.verify.soon")}>
              {t("quiet.safety.verify.add")}
            </Button>
            <Button size="lg" variant="ghost" disabled title={t("quiet.safety.verify.soon")}>
              {t("quiet.safety.verify.propose")}
            </Button>
          </Inline>
          <Text size="small" tone="muted">
            {t("quiet.safety.verify.proposeHint")}
          </Text>
        </Inline>
        <Notice icon={<ShieldIcon size={14} />} quiet="verifyNote">
          {t("quiet.safety.verify.changeNote")}
        </Notice>
      </Section>
    </SettingsPage>
  )
}

/** The error of the last change, in the danger tone and announced. */
function ErrorLine(props: { message: string | undefined }) {
  return (
    <Show when={props.message}>
      {(message) => <Notice tone="danger">{message()}</Notice>}
    </Show>
  )
}

/** A cell that says how something went: an icon and a word in the tone of the verdict. */
function VerdictCell(props: { tone?: "ok" | "danger" | "strong"; icon: JSX.Element; children: JSX.Element }) {
  return (
    <Td tone={props.tone}>
      <Inline gap={1}>
        {props.icon}
        {props.children}
      </Inline>
    </Td>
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
        <Button
          size="sm"
          variant="ghost"
          disabled={props.disabled}
          aria-haspopup="true"
          aria-label={t("quiet.safety.class.change", { name: props.label })}
          onClick={() => setOpen(true)}
        >
          {t(`quiet.safety.mode.${props.value}`)}
        </Button>
      }
    >
      <Inline gap={1} quiet="classEdit" onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), close())}>
        <Show
          when={!confirm()}
          fallback={
            <>
              <Text size="small" tone="warn">
                {t("quiet.safety.class.offAsk", { name: props.label })}
              </Text>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  close()
                  props.onChange("off")
                }}
              >
                {t("quiet.safety.class.offConfirm")}
              </Button>
              <Button size="sm" variant="ghost" onClick={close}>
                {t("quiet.safety.class.cancel")}
              </Button>
            </>
          }
        >
          <For each={SANDBOX_MODES}>
            {(mode) => (
              <Button
                size="sm"
                variant={props.value === mode ? "secondary" : "ghost"}
                aria-pressed={props.value === mode}
                onClick={() => {
                  if (mode === "off" && props.value !== "off") return setConfirm(true)

                  close()

                  if (mode !== props.value) props.onChange(mode)
                }}
              >
                {t(`quiet.safety.mode.${mode}`)}
              </Button>
            )}
          </For>
          <Button size="sm" variant="ghost" onClick={close}>
            {t("quiet.safety.class.cancel")}
          </Button>
        </Show>
      </Inline>
    </Show>
  )
}

function DecisionLine(props: { row: DecisionRow }) {
  const t = useLanguage().t
  const row = () => props.row

  return (
    <tr>
      <Td>
        <Mono tone="muted">{row().time}</Mono>
      </Td>
      <VerdictCell tone={tone(row().verdict)} icon={icon(row().verdict)}>
        {t(`quiet.safety.verdict.${row().verdict}`)}
      </VerdictCell>
      <Td>
        <Mono tone="muted">{row().rule}</Mono>
      </Td>
      <Td>
        <Mono clip quiet="decisionCommand">
          {row().command}
        </Mono>
      </Td>
      <Td tone="muted">{row().agent}</Td>
    </tr>
  )
}

const icon = (verdict: MollySettings.DecisionVerdict) =>
  verdict === "asked" ? (
    <CircleDotIcon size={13} />
  ) : verdict === "denied" || verdict === "escape-refused" ? (
    <CircleCrossIcon size={13} />
  ) : (
    <CircleCheckIcon size={13} />
  )

// "asked" had the accent tone; the kit's table cell has none, so it reads in the strong text color (its icon tells it apart).
const tone = (verdict: MollySettings.DecisionVerdict) =>
  verdict === "asked" ? "strong" : verdict === "denied" || verdict === "escape-refused" ? "danger" : "ok"

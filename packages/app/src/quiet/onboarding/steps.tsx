import { createMemo, createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { writeClipboard } from "../notice/clipboard"
import { Button, Card, ChoiceList, EmptyState, Inline, List, ListItem, Mascot, Mono, Notice, PageTitle, SecretField, Section, Segmented, SettingsPage, Stack, Text } from "@molly/quiet-kit"
import { MODES, type Mode, type Step, type Theme } from "./machine"
import { CLAUDE_LOGIN_COMMAND, chooseMode, openRouterReady, type ClaudeStatus, type ModeChoice, type OpenRouterStatus } from "./view"
import "./onboarding.css"

// The bodies of the six steps. Each is a view of what it is given: the host hands over the server's data, the Lab hands over
// samples, and nothing here reads or writes anything of its own except the clipboard (the Copy button). Each step is the
// kit's page column (`SettingsPage embedded`) with its sections, so the rhythm is the one of Settings.

/** The step's name, with focus on it when it appears: a screen reader says where the person is, the keyboard starts there. */
function StepTitle(props: { step: Step; hint?: string }) {
  const t = useLanguage().t

  return (
    <header class="qob-title">
      <PageTitle
        tabindex="-1"
        quiet="onboardingTitle"
        display={props.step === "welcome"}
        ref={(element: HTMLElement) => queueMicrotask(() => element.focus({ preventScroll: true }))}
      >
        {t(`quiet.onboarding.step.${props.step}`)}
      </PageTitle>
      <Show when={props.hint}>{(hint) => <Text as="p" tone="muted" class="qob-lede">{hint()}</Text>}</Show>
    </header>
  )
}

export function WelcomeStep() {
  const t = useLanguage().t

  return (
    <SettingsPage embedded class="qob-step" data-step="welcome">
      <Mascot />
      <StepTitle step="welcome" />
      <Mono as="div" tone="muted">
        {t("quiet.onboarding.welcome.by")}
      </Mono>
      <Text as="p" tone="muted" class="qob-welcome-body">
        {t("quiet.onboarding.welcome.body")}
      </Text>
    </SettingsPage>
  )
}

export type ModelsStepProps = {
  /** The OpenRouter block, first on the step; nothing until the server has said whether it is connected. */
  openrouter: OpenRouterStatus | undefined
  /** The key is being sent. */
  saving: boolean
  /** The server's reason a key was refused. */
  keyError: string | undefined
  /** Sends the key. Resolves true when the server accepted it. */
  onSaveKey: (key: string) => Promise<boolean>
  /** What the server says about Claude Agent; nothing until it has said it. */
  claude: ClaudeStatus | undefined
  /** A check or a connect is under way. */
  checking: boolean
  onCheck: () => void
  /** The providers list; the host draws the real one, the Lab a sample. */
  keys: JSX.Element
}

export function ModelsStep(props: ModelsStepProps) {
  const t = useLanguage().t
  const [copied, setCopied] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => clearTimeout(timer))

  const copy = async () => {
    if (!(await writeClipboard(CLAUDE_LOGIN_COMMAND))) return

    setCopied(true)
    clearTimeout(timer)
    timer = setTimeout(() => setCopied(false), 1600)
  }

  const connected = () => props.claude?.type === "connected"

  return (
    <SettingsPage embedded class="qob-step" data-step="models">
      <StepTitle step="models" />

      <Show when={props.openrouter && props.openrouter.type !== "unavailable" ? props.openrouter : undefined}>
        {(status) => (
          <Section
            gap={3}
            title={t("quiet.onboarding.models.openrouter.title")}
            description={status().type === "connected" ? undefined : t("quiet.onboarding.models.openrouter.hint")}
            quiet="onboardingOpenRouter"
            data-status={status().type}
          >
            <Show
              when={keyForm(status())}
              fallback={
                <Text size="small" tone="ok" role="status" quiet="onboardingOpenRouterStatus">
                  {t("quiet.onboarding.models.openrouter.connected")}
                </Text>
              }
            >
              {(form) => <OpenRouterKey fields={form().fields} saving={props.saving} error={props.keyError} onSave={props.onSaveKey} />}
            </Show>
          </Section>
        )}
      </Show>

      <Section
        gap={3}
        title={t("quiet.onboarding.models.keys.title")}
        description={t("quiet.onboarding.models.keys.hint")}
        quiet="onboardingKeys"
      >
        {props.keys}
      </Section>

      <Section
        gap={3}
        title={t("quiet.onboarding.models.claude.title")}
        description={t("quiet.onboarding.models.claude.hint")}
        quiet="onboardingClaude"
        data-status={props.claude?.type ?? "unknown"}
      >
        <Card tone="soft" width="form">
          <Inline gap={3} justify="between">
            <Mono class="qob-command">{CLAUDE_LOGIN_COMMAND}</Mono>
            <Button
              size="sm"
              variant="ghost"
              quiet="onboardingCopy"
              aria-label={t("quiet.onboarding.models.claude.copyLabel")}
              onClick={() => void copy()}
            >
              {copied() ? t("quiet.onboarding.models.claude.copied") : t("quiet.onboarding.models.claude.copy")}
            </Button>
          </Inline>
        </Card>

        <Inline gap={3} wrap>
          <Button quiet="onboardingCheckAgain" loading={props.checking} disabled={!props.claude} onClick={props.onCheck}>
            {props.checking ? t("quiet.onboarding.models.claude.checking") : t("quiet.onboarding.models.claude.check")}
          </Button>
          <Text size="small" tone={connected() ? "ok" : "muted"} role="status" data-state={connected() ? "ok" : "off"} quiet="onboardingClaudeStatus">
            <Show when={props.claude}>
              {connected() ? t("quiet.onboarding.models.claude.connected") : t("quiet.onboarding.models.claude.missing")}
            </Show>
          </Text>
        </Inline>

        <Show when={props.claude?.type === "problem" ? props.claude.message : undefined}>
          {(message) => <Notice tone="warning">{message()}</Notice>}
        </Show>

        <Text as="p" size="small" tone="muted">
          {t("quiet.onboarding.models.claude.note")}
        </Text>
      </Section>
    </SettingsPage>
  )
}

const keyForm = (status: OpenRouterStatus) => (status.type === "key" ? status : undefined)

function OpenRouterKey(props: {
  fields: Extract<OpenRouterStatus, { type: "key" }>["fields"]
  saving: boolean
  error: string | undefined
  onSave: (key: string) => Promise<boolean>
}) {
  const t = useLanguage().t
  const [key, setKey] = createSignal("")

  const ready = () => openRouterReady(props.fields, key())

  const save = async () => {
    if (!ready() || props.saving) return

    // Cleared once the server has it, so a saved key does not sit in the field.
    if (await props.onSave(key())) setKey("")
  }

  return (
    <form onSubmit={(event) => (event.preventDefault(), void save())}>
      <Card width="form">
        <SecretField
          labelled
          width="fill"
          quiet="onboardingOpenRouterKey"
          label={t("quiet.providers.key.label", { provider: "OpenRouter" })}
          showLabel={t("quiet.providers.key.show")}
          hideLabel={t("quiet.providers.key.hide")}
          value={key()}
          onInput={setKey}
        />
        <Inline gap={2}>
          <Button type="submit" variant="primary" quiet="onboardingOpenRouterSave" disabled={!ready()} loading={props.saving}>
            {t("quiet.providers.key.save")}
          </Button>
        </Inline>
        <Show when={props.error}>
          {(message) => (
            <Notice tone="danger" quiet="onboardingOpenRouterError">
              {message()}
            </Notice>
          )}
        </Show>
      </Card>
    </form>
  )
}

export type FolderRow = {
  readonly key: string
  readonly name: string
  readonly path: string
}

export type FoldersStepProps = {
  folders: readonly FolderRow[]
  /** There is a server to add folders to. */
  canAdd: boolean
  busy: boolean
  error: string | undefined
  onAdd: () => void
}

export function FoldersStep(props: FoldersStepProps) {
  const t = useLanguage().t

  return (
    <SettingsPage embedded class="qob-step" data-step="folders">
      <StepTitle step="folders" hint={t("quiet.onboarding.folders.hint")} />

      <Section gap={3} quiet="onboardingFolders">
        <Show
          when={props.folders.length > 0}
          fallback={
            <EmptyState quiet="onboardingNoFolders">
              {props.canAdd ? t("quiet.onboarding.folders.empty") : t("quiet.onboarding.folders.unavailable")}
            </EmptyState>
          }
        >
          <List label={t("quiet.onboarding.folders.list")}>
            <For each={props.folders}>
              {(folder) => (
                <ListItem
                  quiet="onboardingFolder"
                  title={folder.name}
                  description={
                    <Mono tone="muted" clip class="qob-path">
                      {folder.path}
                    </Mono>
                  }
                />
              )}
            </For>
          </List>
        </Show>

        <Inline>
          <Button quiet="onboardingAddFolder" loading={props.busy} disabled={!props.canAdd} onClick={props.onAdd}>
            {props.busy ? t("quiet.onboarding.folders.adding") : t("quiet.onboarding.folders.add")}
          </Button>
        </Inline>

        <Show when={props.error}>
          {(message) => <Notice tone="danger">{t("quiet.onboarding.folders.failed", { reason: message() })}</Notice>}
        </Show>
      </Section>
    </SettingsPage>
  )
}

export type PermissionsStepProps = {
  mode: Mode
  onMode: (mode: Mode) => void
}

export function PermissionsStep(props: PermissionsStepProps) {
  const t = useLanguage().t
  const [pending, setPending] = createSignal<Mode>()

  const press = (pressed: Mode) => {
    const next = chooseMode({ mode: props.mode, pending: pending() } satisfies ModeChoice, pressed)

    setPending(next.pending)

    if (next.mode !== props.mode) props.onMode(next.mode)
  }

  const items = createMemo(() =>
    MODES.map((mode) => ({
      value: mode,
      title: t(`quiet.onboarding.mode.${mode}.name`),
      description: t(`quiet.onboarding.mode.${mode}.hint`),
      quiet: "onboardingMode",
    })),
  )

  return (
    <SettingsPage embedded class="qob-step" data-step="permissions">
      <StepTitle step="permissions" hint={t("quiet.onboarding.permissions.hint")} />

      <ChoiceList label={t("quiet.onboarding.permissions.label")} items={items()} value={props.mode} onChange={press}>
          <Show when={pending()}>
            {(mode) => (
              <Notice
                tone="warning"
                boxed
                quiet="onboardingBypassConfirm"
                actions={
                  <>
                    <Button size="sm" variant="danger" onClick={() => press(mode())}>
                      {t("quiet.onboarding.mode.bypass.confirm")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setPending(undefined)}>
                      {t("quiet.onboarding.mode.bypass.cancel")}
                    </Button>
                  </>
                }
              >
                {t("quiet.onboarding.mode.bypass.warning")}
              </Notice>
            )}
          </Show>
      </ChoiceList>
    </SettingsPage>
  )
}

const APPLY = ["auto", "ask"] as const

export type LearningStepProps = {
  /** Nothing is selected until the learner has said what it does now. */
  apply: "auto" | "ask" | undefined
  error?: string
  onApply: (apply: "auto" | "ask") => void
}

export function LearningStep(props: LearningStepProps) {
  const t = useLanguage().t

  const items = createMemo(() =>
    APPLY.map((value) => ({
      value,
      title: t(`quiet.onboarding.learning.${value}.name`),
      description: t(`quiet.onboarding.learning.${value}.hint`),
      quiet: "onboardingApply",
    })),
  )

  return (
    <SettingsPage embedded class="qob-step" data-step="learning">
      <StepTitle step="learning" hint={t("quiet.onboarding.learning.hint")} />

      <ChoiceList
        label={t("quiet.onboarding.learning.label")}
        items={items()}
        value={props.apply ?? ""}
        onChange={(value) => props.onApply(value === "ask" ? "ask" : "auto")}
      >
        <Show when={props.error}>{(message) => <Notice tone="danger">{message()}</Notice>}</Show>
      </ChoiceList>
    </SettingsPage>
  )
}

const THEMES = ["system", "light", "dark"] as const satisfies readonly Theme[]

export type ThemeStepProps = {
  theme: Theme
  onTheme: (theme: Theme) => void
}

export function ThemeStep(props: ThemeStepProps) {
  const t = useLanguage().t
  const items = createMemo(() => THEMES.map((theme) => ({ value: theme, label: t(`quiet.onboarding.theme.${theme}`) })))

  return (
    <SettingsPage embedded class="qob-step" data-step="theme">
      <StepTitle step="theme" hint={t("quiet.onboarding.theme.hint")} />

      <Section gap={3}>
        <Inline>
          <Segmented
            label={t("quiet.onboarding.theme.label")}
            quiet="onboardingThemes"
            items={items()}
            value={props.theme}
            onChange={props.onTheme}
          />
        </Inline>

        <Card width="form" quiet="onboardingPreview" role="region" aria-label={t("quiet.onboarding.theme.preview")}>
          <Stack gap={1} data-who="you">
            <Mono tone="muted">{t("quiet.onboarding.theme.you")}</Mono>
            <Text as="p" tone="strong">
              {t("quiet.onboarding.theme.message")}
            </Text>
          </Stack>
          <Stack gap={1} data-who="molly">
            <Mono tone="muted" class="qob-who">
              Molly
            </Mono>
            <Text as="p" tone="strong">
              {t("quiet.onboarding.theme.agent")}
            </Text>
          </Stack>
        </Card>
      </Section>
    </SettingsPage>
  )
}

export function ImportStep(props: { panel: JSX.Element }) {
  return (
    <SettingsPage embedded class="qob-step" data-step="import">
      <StepTitle step="import" />
      {props.panel}
    </SettingsPage>
  )
}

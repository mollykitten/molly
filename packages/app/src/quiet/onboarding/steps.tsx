import { createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { writeClipboard } from "../notice/clipboard"
import { QuietMascot } from "../mascot/mascot"
import { MODES, type Mode, type Step, type Theme } from "./machine"
import { CLAUDE_LOGIN_COMMAND, chooseMode, radioAfter, type ClaudeStatus, type ModeChoice } from "./view"

// The bodies of the six steps. Each is a view of what it is given: the host hands over the server's data, the Lab hands over
// samples, and nothing here reads or writes anything of its own except the clipboard (the Copy button).

/** The step's name, with focus on it when it appears: a screen reader says where the person is, the keyboard starts there. */
function StepTitle(props: { step: Step; hint?: string }) {
  const t = useLanguage().t

  return (
    <header class="qob-title">
      <h2 tabindex="-1" data-quiet="onboardingTitle" ref={(element) => queueMicrotask(() => element.focus({ preventScroll: true }))}>
        {t(`quiet.onboarding.step.${props.step}`)}
      </h2>
      <Show when={props.hint}>{(hint) => <p>{hint()}</p>}</Show>
    </header>
  )
}

export function WelcomeStep() {
  const t = useLanguage().t

  return (
    <div class="qob-step" data-step="welcome">
      <QuietMascot />
      <StepTitle step="welcome" />
      <div class="qob-by">{t("quiet.onboarding.welcome.by")}</div>
      <p class="qob-welcome-body">{t("quiet.onboarding.welcome.body")}</p>
    </div>
  )
}

export type ModelsStepProps = {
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
    <div class="qob-step" data-step="models">
      <StepTitle step="models" />

      <section class="qob-section" data-quiet="onboardingClaude" data-status={props.claude?.type ?? "unknown"}>
        <h3>{t("quiet.onboarding.models.claude.title")}</h3>
        <p class="qob-hint">{t("quiet.onboarding.models.claude.hint")}</p>

        <div class="qob-command">
          <code>{CLAUDE_LOGIN_COMMAND}</code>
          <button
            type="button"
            class="qob-text"
            data-quiet="onboardingCopy"
            aria-label={t("quiet.onboarding.models.claude.copyLabel")}
            onClick={() => void copy()}
          >
            {copied() ? t("quiet.onboarding.models.claude.copied") : t("quiet.onboarding.models.claude.copy")}
          </button>
        </div>

        <div class="qob-check">
          <button
            type="button"
            class="qob-button"
            data-quiet="onboardingCheckAgain"
            disabled={props.checking || !props.claude}
            onClick={props.onCheck}
          >
            {props.checking ? t("quiet.onboarding.models.claude.checking") : t("quiet.onboarding.models.claude.check")}
          </button>
          <span class="qob-status" role="status" data-state={connected() ? "ok" : "off"} data-quiet="onboardingClaudeStatus">
            <Show when={props.claude}>
              {connected() ? t("quiet.onboarding.models.claude.connected") : t("quiet.onboarding.models.claude.missing")}
            </Show>
          </span>
        </div>

        <Show when={props.claude?.type === "problem" ? props.claude.message : undefined}>
          {(message) => <p class="qob-problem">{message()}</p>}
        </Show>

        <p class="qob-note">{t("quiet.onboarding.models.claude.note")}</p>
      </section>

      <section class="qob-section" data-quiet="onboardingKeys">
        <h3>{t("quiet.onboarding.models.keys.title")}</h3>
        <p class="qob-hint">{t("quiet.onboarding.models.keys.hint")}</p>
        {props.keys}
      </section>
    </div>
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
    <div class="qob-step" data-step="folders">
      <StepTitle step="folders" hint={t("quiet.onboarding.folders.hint")} />

      <section class="qob-section" data-quiet="onboardingFolders">
        <Show
          when={props.folders.length > 0}
          fallback={
            <p class="qob-empty" data-quiet="onboardingNoFolders">
              {props.canAdd ? t("quiet.onboarding.folders.empty") : t("quiet.onboarding.folders.unavailable")}
            </p>
          }
        >
          <ul class="qob-folders" aria-label={t("quiet.onboarding.folders.list")}>
            <For each={props.folders}>
              {(folder) => (
                <li data-quiet="onboardingFolder">
                  <span class="qob-folder-name">{folder.name}</span>
                  <span class="qob-folder-path">{folder.path}</span>
                </li>
              )}
            </For>
          </ul>
        </Show>

        <div class="qob-actions">
          <button type="button" class="qob-button" data-quiet="onboardingAddFolder" disabled={!props.canAdd || props.busy} onClick={props.onAdd}>
            {props.busy ? t("quiet.onboarding.folders.adding") : t("quiet.onboarding.folders.add")}
          </button>
        </div>

        <Show when={props.error}>
          {(message) => (
            <p class="qob-problem" role="alert">
              {t("quiet.onboarding.folders.failed", { reason: message() })}
            </p>
          )}
        </Show>
      </section>
    </div>
  )
}

export type PermissionsStepProps = {
  mode: Mode
  onMode: (mode: Mode) => void
}

export function PermissionsStep(props: PermissionsStepProps) {
  const t = useLanguage().t
  const [pending, setPending] = createSignal<Mode>()
  const buttons: HTMLButtonElement[] = []

  const press = (pressed: Mode) => {
    const next = chooseMode({ mode: props.mode, pending: pending() } satisfies ModeChoice, pressed)

    setPending(next.pending)

    if (next.mode !== props.mode) props.onMode(next.mode)
  }

  // Arrows move through the modes as they do in a radio group, and land on one as a press does (Bypass still asks).
  const onKeyDown = (event: KeyboardEvent) => {
    const at = buttons.findIndex((button) => button === document.activeElement)
    const to = radioAfter(at === -1 ? MODES.indexOf(props.mode) : at, MODES.length, event.key)

    if (to === undefined) return

    event.preventDefault()
    buttons[to]?.focus()
    press(MODES[to]!)
  }

  // The tab stop is the chosen mode, as in a radio group; the one that waits for its answer is reachable too.
  const tabStop = (mode: Mode) => props.mode === mode || pending() === mode

  return (
    <div class="qob-step" data-step="permissions">
      <StepTitle step="permissions" hint={t("quiet.onboarding.permissions.hint")} />

      <div role="radiogroup" class="qob-modes" aria-label={t("quiet.onboarding.permissions.label")} onKeyDown={onKeyDown}>
        <For each={MODES}>
          {(mode, index) => (
            <div class="qob-mode" data-pending={pending() === mode ? "" : undefined}>
              <button
                type="button"
                role="radio"
                aria-checked={props.mode === mode}
                tabindex={tabStop(mode) ? 0 : -1}
                data-quiet="onboardingMode"
                data-mode={mode}
                ref={(element) => (buttons[index()] = element)}
                onClick={() => press(mode)}
              >
                <span class="qob-radio" aria-hidden="true" />
                <span class="qob-mode-text">
                  <span class="qob-mode-name">{t(`quiet.onboarding.mode.${mode}.name`)}</span>
                  <span class="qob-mode-hint">{t(`quiet.onboarding.mode.${mode}.hint`)}</span>
                </span>
              </button>

              <Show when={pending() === mode}>
                <div class="qob-confirm" data-quiet="onboardingBypassConfirm" role="group">
                  <p>{t("quiet.onboarding.mode.bypass.warning")}</p>
                  <div class="qob-actions">
                    <button type="button" class="qob-button" data-kind="warn" onClick={() => press(mode)}>
                      {t("quiet.onboarding.mode.bypass.confirm")}
                    </button>
                    <button type="button" class="qob-text" onClick={() => setPending(undefined)}>
                      {t("quiet.onboarding.mode.bypass.cancel")}
                    </button>
                  </div>
                </div>
              </Show>
            </div>
          )}
        </For>
      </div>
    </div>
  )
}

const THEMES = ["system", "light", "dark"] as const satisfies readonly Theme[]

export type ThemeStepProps = {
  theme: Theme
  onTheme: (theme: Theme) => void
}

export function ThemeStep(props: ThemeStepProps) {
  const t = useLanguage().t

  return (
    <div class="qob-step" data-step="theme">
      <StepTitle step="theme" hint={t("quiet.onboarding.theme.hint")} />

      <div role="group" class="qs-segment qob-segment" aria-label={t("quiet.onboarding.theme.label")} data-quiet="onboardingThemes">
        <For each={THEMES}>
          {(theme) => (
            <button
              type="button"
              aria-pressed={props.theme === theme}
              data-quiet="onboardingTheme"
              data-theme-choice={theme}
              onClick={() => props.theme !== theme && props.onTheme(theme)}
            >
              {t(`quiet.onboarding.theme.${theme}`)}
            </button>
          )}
        </For>
      </div>

      <section class="qob-preview" data-quiet="onboardingPreview" aria-label={t("quiet.onboarding.theme.preview")}>
        <div class="qob-preview-line" data-who="you">
          <span>{t("quiet.onboarding.theme.you")}</span>
          <p>{t("quiet.onboarding.theme.message")}</p>
        </div>
        <div class="qob-preview-line" data-who="molly">
          <span>Molly</span>
          <p>{t("quiet.onboarding.theme.agent")}</p>
        </div>
      </section>
    </div>
  )
}

export function ImportStep(props: { panel: JSX.Element }) {
  return (
    <div class="qob-step" data-step="import">
      <StepTitle step="import" />
      {props.panel}
    </div>
  )
}

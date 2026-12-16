import { createEffect, Match, on, onCleanup, onMount, Show, Switch, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { Button, Inline, Stepper } from "@molly/quiet-kit"
import { isFirst, isLast, progress, STEPS, stepOf, type Event, type State } from "./machine"
import { ImportStep, PermissionsStep, ThemeStep, WelcomeStep } from "./steps"
import { dotState, trapTarget } from "./view"
import "./onboarding.css"

export type WizardProps = {
  state: State
  /** The color scheme the window shows (the Quiet tokens come from it). */
  scheme: "light" | "dark"
  send: (event: Event) => void
  /** The strip above the steps moves the window (macOS and Windows draw their own frame around it). */
  draggable?: boolean
  /** The setup has ended and is on its way out. */
  closing?: boolean
  /** The steps that need the app: each is drawn when its step is on screen and not before. */
  models: () => JSX.Element
  folders: () => JSX.Element
  learning: () => JSX.Element
  importer: () => JSX.Element
}

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * The first-run setup: one column over the whole window, seven steps with a way forward, a way back and a way out on each.
 * It is a view of the machine's state (`machine.ts`): what a press does is sent back as an event, and the host decides what
 * the world does about it. A dialog that is modal: the keyboard stays inside it, and Escape does not close it (leaving is
 * a button, and "Skip setup" is on every step).
 */
export function QuietOnboarding(props: WizardProps) {
  const t = useLanguage().t
  let root!: HTMLDivElement
  let scroll!: HTMLDivElement

  const step = () => stepOf(props.state)
  const where = () => progress(props.state)
  const first = () => isFirst(props.state)
  const last = () => isLast(props.state)

  // A new step starts at its top, with its title in focus (the step does that when it appears).
  createEffect(on(step, () => scroll && (scroll.scrollTop = 0), { defer: true }))

  const controls = () =>
    [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => element.getClientRects().length > 0)

  // Tab wraps at the dialog's edges. The directory picker and other dialogs are not inside this root, so their keys are
  // not seen here.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") return event.stopPropagation()

    if (event.key !== "Tab" || event.defaultPrevented) return

    const list = controls()
    const active = list.findIndex((element) => element === document.activeElement)
    const target = trapTarget(list.length, active, event.shiftKey)

    if (target === undefined) return

    event.preventDefault()
    list[target]?.focus()
  }

  // Focus that lands behind the dialog (something above it closed and gave it back to the page) is brought back; other
  // dialogs, such as the folder picker, are left alone.
  onMount(() => {
    const guard = (event: FocusEvent) => {
      const target = event.target

      if (!(target instanceof Element) || root.contains(target) || target.closest('[role="dialog"], [role="alertdialog"]')) return

      root.querySelector<HTMLElement>('[data-quiet="onboardingTitle"]')?.focus({ preventScroll: true })
    }

    document.addEventListener("focusin", guard)
    onCleanup(() => document.removeEventListener("focusin", guard))
  })

  const nextLabel = () => t(first() ? "quiet.onboarding.start" : last() ? "quiet.onboarding.finish" : "quiet.onboarding.next")

  return (
    <div
      ref={root}
      class="q-root qob"
      role="dialog"
      aria-modal="true"
      aria-label={t("quiet.onboarding.label")}
      data-th={props.scheme}
      data-quiet="onboarding"
      data-closing={props.closing ? "" : undefined}
      onKeyDown={onKeyDown}
    >
      <div class="qob-drag" aria-hidden="true" data-tauri-drag-region={props.draggable ? "" : undefined} />

      <div class="qob-frame">
        <div class="qob-head">
          <Stepper
            quiet="onboardingProgress"
            position={where().position}
            total={where().total}
            text={t("quiet.onboarding.progress", where())}
            steps={STEPS.map((item, index) => ({
              key: item,
              label: t("quiet.onboarding.progress.go", { position: index + 1, title: t(`quiet.onboarding.step.${item}`) }),
              state: dotState(props.state, item),
            }))}
            onGo={(key) => {
              const target = STEPS.find((item) => item === key)

              if (target) props.send({ type: "goto", step: target })
            }}
          />
          <Show when={!first()}>
            <Button variant="ghost" size="sm" class="qob-skip-all" quiet="onboardingSkipAll" onClick={() => props.send({ type: "skipAll" })}>
              {t("quiet.onboarding.skipAll")}
            </Button>
          </Show>
        </div>

        <div class="qob-scroll" ref={scroll}>
          <Switch>
            <Match when={step() === "welcome"}>
              <WelcomeStep />
            </Match>
            <Match when={step() === "models"}>{props.models()}</Match>
            <Match when={step() === "folders"}>{props.folders()}</Match>
            <Match when={step() === "permissions"}>
              <PermissionsStep mode={props.state.mode} onMode={(mode) => props.send({ type: "mode", mode })} />
            </Match>
            <Match when={step() === "learning"}>{props.learning()}</Match>
            <Match when={step() === "theme"}>
              <ThemeStep theme={props.state.theme} onTheme={(theme) => props.send({ type: "theme", theme })} />
            </Match>
            <Match when={step() === "import"}>
              <ImportStep panel={props.importer()} />
            </Match>
          </Switch>
        </div>

        <footer class="qob-foot">
          <Inline justify="between">
            <Show
              when={!first()}
              fallback={
                <Button variant="ghost" quiet="onboardingSkipAll" onClick={() => props.send({ type: "skipAll" })}>
                  {t("quiet.onboarding.skipAll")}
                </Button>
              }
            >
              <Button variant="ghost" quiet="onboardingBack" onClick={() => props.send({ type: "back" })}>
                ‹ {t("quiet.onboarding.back")}
              </Button>
            </Show>
            <Inline gap={2}>
              <Show when={!first()}>
                <Button variant="ghost" quiet="onboardingSkip" onClick={() => props.send({ type: "skip" })}>
                  {t("quiet.onboarding.skip")}
                </Button>
              </Show>
              {/* On the last step the same button is "Finish": the label carries that name too, so either one finds it. */}
              <Button variant="primary" size="lg" quiet="onboardingNext" onClick={() => props.send({ type: "next" })}>
                <Show when={last()} fallback={nextLabel()}>
                  <span data-quiet="onboardingFinish">{nextLabel()}</span>
                </Show>
              </Button>
            </Inline>
          </Inline>
        </footer>
      </div>
    </div>
  )
}

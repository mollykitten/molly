import { createSignal, Match, Show, Switch, type JSX } from "solid-js"
import { authorizationCode, type ProviderConnectView } from "@/providers/connect/machine"
import { useLanguage } from "@/runtime/i18n/language"
import {
  Button,
  Card,
  ChoiceList,
  Dialog,
  Inline,
  LinkButton,
  Notice,
  Spinner,
  Stack,
  Text,
  TextField,
} from "@molly/quiet-kit"
import type { ProvidersActions } from "./providers"
import type { ConnectWay } from "./providers-view"

/** Takes Escape for the step it wraps, so it closes the step and not the Settings around it. */
function Step(props: { onCancel: () => void; children: JSX.Element }) {
  return (
    <div
      onKeyDown={(event) =>
        event.key === "Escape" && (event.preventDefault(), event.stopPropagation(), props.onCancel())
      }
    >
      <Card width="form">{props.children}</Card>
    </div>
  )
}

const focusFirst = (selector: string) => (element: HTMLElement) =>
  queueMicrotask(() => element.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }))

/** Which way to connect a provider that has several. */
export function WayChoice(props: {
  name: string
  ways: readonly ConnectWay[]
  onPick: (way: ConnectWay) => void
  onCancel: () => void
}) {
  const t = useLanguage().t
  const label = (way: ConnectWay) => way.label ?? t("provider.connect.method.apiKey")

  return (
    <Step onCancel={props.onCancel}>
      <Stack gap={3} ref={focusFirst('[role="radio"]')}>
        <Text tone="muted">{t("provider.connect.methods.description", { provider: props.name })}</Text>
        <ChoiceList
          label={t("provider.connect.methods.description", { provider: props.name })}
          value=""
          activation="click"
          quiet="wayChoice"
          items={props.ways.map((way, index) => ({ value: String(index), title: label(way) }))}
          onChange={(value) => props.onPick(props.ways[Number(value)])}
        />
        <Inline gap={2}>
          <Button onClick={props.onCancel}>{t("common.cancel")}</Button>
        </Inline>
      </Stack>
    </Step>
  )
}

type StepProps = {
  name: string
  view: ProviderConnectView
  remote: boolean
  actions: ProvidersActions
  onCancel: () => void
}

/** The steps of a browser or device sign-in: the method's questions, then waiting, a typed code, or what went wrong. */
export function SignInSteps(props: StepProps) {
  const t = useLanguage().t

  return (
    <Step onCancel={props.onCancel}>
      <Stack gap={3} data-quiet="signIn" data-screen={props.view.screen}>
        <Text>{props.view.method?.label}</Text>
        <Switch
          fallback={
            <>
              <Inline gap={2} role="status">
                <Spinner />
                <Text tone="muted">{t("provider.connect.status.inProgress")}</Text>
              </Inline>
              <Inline gap={2}>
                <Button onClick={props.onCancel}>{t("common.cancel")}</Button>
              </Inline>
            </>
          }
        >
          <Match when={props.view.screen === "form"}>
            <FormStep {...props} />
          </Match>
          <Match when={props.view.screen === "browser"}>
            <BrowserStep {...props} />
          </Match>
          <Match when={props.view.screen === "code"}>
            <CodeStep {...props} />
          </Match>
          <Match when={props.view.screen === "failed"}>
            <Notice tone="danger" wrap quiet="signInError">
              {t("provider.connect.status.failed", { error: props.view.error ?? "" })}
            </Notice>
            <Inline gap={2}>
              <Button variant="primary" onClick={() => props.actions.signInInput({ type: "retry" })}>
                {t("common.retry")}
              </Button>
              <Button onClick={props.onCancel}>{t("common.cancel")}</Button>
            </Inline>
          </Match>
        </Switch>
      </Stack>
    </Step>
  )
}

/** One question of the method's form at a time: a list of choices or a line of text. */
function FormStep(props: StepProps) {
  const t = useLanguage().t
  const form = () => props.view.form

  const choice = () => {
    const current = form()

    return current?.kind === "choice" ? current : undefined
  }

  const text = () => {
    const current = form()

    return current?.kind === "text" ? current : undefined
  }

  const options = () => {
    const field = choice()?.field

    return field?.type === "string" ? (field.options ?? []) : []
  }

  const send = (event: Extract<Parameters<ProvidersActions["signInInput"]>[0], { type: "form" }>["event"]) =>
    props.actions.signInInput({ type: "form", event })

  const error = () => {
    const value = choice()?.error ?? text()?.error

    if (value === "required") return t("provider.connect.form.required")

    if (value === "number") return t("provider.connect.form.number")
  }

  return (
    // Keyed by question, so each one mounts fresh fields that take the focus.
    <Show when={form()?.key} keyed>
      <form
        ref={focusFirst('input, [role="radio"]')}
        onSubmit={(event) => (event.preventDefault(), send({ type: "step.submitted" }))}
      >
        <Stack gap={3}>
          <Show when={choice()}>
            {(step) => (
              <>
                <Text tone="muted">{step().title}</Text>
                <ChoiceList
                  label={step().title}
                  value={step().selected ?? ""}
                  items={[
                    ...options().map((option) => ({
                      value: option.value,
                      title: option.label,
                      description: option.description,
                    })),
                    ...(step().custom ? [{ value: "custom", title: t("ui.messagePart.option.typeOwnAnswer") }] : []),
                  ]}
                  onChange={(value) => send({ type: "choice.selected", value })}
                />
                <Show when={step().selected === "custom"}>
                  <TextField
                    width="fill"
                    autofocus
                    label={t("ui.messagePart.option.typeOwnAnswer")}
                    placeholder={step().placeholder ?? t("ui.question.custom.placeholder")}
                    value={step().customText}
                    error={error()}
                    onInput={(value) => send({ type: "custom.text.changed", value })}
                  />
                </Show>
              </>
            )}
          </Show>
          <Show when={text()}>
            {(step) => (
              <TextField
                labelled
                width="fill"
                label={step().title}
                help={step().description}
                placeholder={step().placeholder}
                value={step().text}
                error={error()}
                autocomplete="off"
                spellcheck={false}
                onInput={(value) => send({ type: "text.changed", value })}
              />
            )}
          </Show>
          <Inline gap={2}>
            <Button type="submit" variant="primary" disabled={choice() ? !choice()!.canContinue : false}>
              {t("common.continue")}
            </Button>
            <Show when={choice()?.canSkip}>
              <Button onClick={() => send({ type: "step.skipped" })}>{t("provider.connect.form.skip")}</Button>
            </Show>
            <Button onClick={props.onCancel}>{t("common.cancel")}</Button>
          </Inline>
        </Stack>
      </form>
    </Show>
  )
}

/** Waiting on the browser, with a device code to type there or the redirect URL to paste back. */
function BrowserStep(props: StepProps) {
  const t = useLanguage().t
  const code = () => authorizationCode(props.view.authorization)
  const paste = () => props.view.paste
  const pasteOpen = () => paste()?.open ?? props.remote
  const [copied, setCopied] = createSignal(false)

  const pasteError = () => {
    const error = paste()?.error

    if (error?.type === "rejected") return error.message

    if (error) return t("ui.redirectPaste.required")
  }

  return (
    <>
      <Text tone="muted">{t("provider.connect.oauth.auto.description", { provider: props.name })}</Text>
      <Show when={code()}>
        {(value) => (
          <Inline gap={2} align="end">
            <TextField
              labelled
              mono
              readOnly
              width="md"
              quiet="signInCode"
              label={t("provider.connect.oauth.auto.confirmationCode")}
              value={value()}
              onInput={() => undefined}
              spellcheck={false}
            />
            <Button onClick={() => void props.actions.copy(value()).then(setCopied)}>
              {t(copied() ? "ui.textField.copied" : "ui.message.copy")}
            </Button>
          </Inline>
        )}
      </Show>
      <Show when={props.view.browserFailed}>
        <Notice tone="danger" wrap>
          {t("provider.connect.oauth.browserFailed")}
        </Notice>
      </Show>
      <Show when={paste()}>
        {(current) => (
          <Stack gap={2}>
            <div>
              <LinkButton
                aria-expanded={pasteOpen()}
                quiet="pasteToggle"
                onClick={() => props.actions.signInInput({ type: "paste.toggled", open: !pasteOpen() })}
              >
                {t("provider.connect.oauth.paste.toggle")}
              </LinkButton>
            </div>
            <Show when={pasteOpen()}>
              <Text size="small" tone="muted">
                {t("provider.connect.oauth.paste.description")}
              </Text>
              <form
                onSubmit={(event) => (event.preventDefault(), props.actions.signInInput({ type: "paste.submitted" }))}
              >
                <Inline gap={2} align="end">
                  <TextField
                    labelled
                    mono
                    width="fill"
                    quiet="pasteInput"
                    autofocus={current().open === true}
                    label={t("ui.redirectPaste.label")}
                    placeholder={t("ui.redirectPaste.placeholder")}
                    value={current().value}
                    error={pasteError()}
                    readOnly={current().locked}
                    autocomplete="off"
                    spellcheck={false}
                    onInput={(value) => props.actions.signInInput({ type: "paste.changed", value })}
                  />
                  <Button type="submit" disabled={current().locked} loading={current().submitting}>
                    {t("common.continue")}
                  </Button>
                </Inline>
              </form>
            </Show>
          </Stack>
        )}
      </Show>
      <Inline gap={2} role="status">
        <Spinner />
        <Text size="small" tone="muted">
          {t("provider.connect.status.waiting")}
        </Text>
      </Inline>
      <Inline gap={2}>
        <Button onClick={() => props.actions.signInInput({ type: "browser.open" })}>
          {t("provider.connect.oauth.openBrowser")}
        </Button>
        <Button onClick={props.onCancel}>{t("common.cancel")}</Button>
      </Inline>
    </>
  )
}

/** A sign-in that ends with a code copied from the provider's page. */
function CodeStep(props: StepProps) {
  const t = useLanguage().t
  const [code, setCode] = createSignal("")

  const error = () => {
    const current = props.view.entryError

    if (current?.type === "rejected") return current.message

    if (current) return t("provider.connect.oauth.code.required")
  }

  return (
    <form
      ref={focusFirst("input")}
      onSubmit={(event) => (
        event.preventDefault(),
        props.actions.signInInput({ type: "entry.submitted", value: code() })
      )}
    >
      <Stack gap={3}>
        <Text tone="muted">{t("provider.connect.oauth.code.description", { provider: props.name })}</Text>
        <TextField
          labelled
          mono
          width="fill"
          quiet="codeInput"
          label={t("provider.connect.oauth.code.label", { method: props.view.method?.label ?? "" })}
          placeholder={t("provider.connect.oauth.code.placeholder")}
          value={code()}
          error={error()}
          readOnly={props.view.submitting}
          autocomplete="off"
          spellcheck={false}
          onInput={setCode}
        />
        <Inline gap={2}>
          <Button type="submit" variant="primary" loading={props.view.submitting}>
            {t("common.continue")}
          </Button>
          <Button onClick={() => props.actions.signInInput({ type: "browser.open" })}>
            {t("provider.connect.oauth.openBrowser")}
          </Button>
          <Button onClick={props.onCancel}>{t("common.cancel")}</Button>
        </Inline>
      </Stack>
    </form>
  )
}

/** The welcome after a ChatGPT plan is connected for the first time, with the words the connect dialog uses. */
export function ChatGPTWelcome(props: { open: boolean; onClose: () => void; onOpenLink: (url: string) => void }) {
  const t = useLanguage().t

  return (
    <Dialog
      open={props.open}
      quiet="chatgptWelcome"
      title={t("provider.connect.chatgptWelcome.title")}
      description={t("provider.connect.chatgptWelcome.description")}
      onClose={props.onClose}
      actions={
        <Button variant="primary" data-autofocus onClick={props.onClose}>
          {t("provider.connect.chatgptWelcome.confirm")}
        </Button>
      }
    >
      <LinkButton onClick={() => props.onOpenLink("https://chatgpt.com/settings/usage")}>
        {t("provider.connect.chatgptWelcome.usage")}
      </LinkButton>
    </Dialog>
  )
}

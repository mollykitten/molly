import { lazy, Show, Suspense, type Component, type ComponentProps } from "solid-js"
import { Button, Card, HeroNotice, Inline, LinkButton, Mono, Notice, Stack, Text, TextField } from "@molly/quiet-kit"
import { QuietNoticeScreen } from "@/quiet/notice/notice"
import { useLanguage } from "@/runtime/i18n/language"
import { createServerConnectController } from "./controller"
import "./screen.css"

const PairingScanner = lazy(() => import("./scanner").then((module) => ({ default: module.PairingScanner })))

export function ConnectServerScreen(props: { url?: string } = {}) {
  // Read once: the screen leaves when the server it signs in to answers, so its address does not change while it shows.
  const form = createServerConnectController({ surface: "screen", target: { kind: "connect", url: props.url } })

  return <ConnectServerForm form={form} scanner={PairingScanner} />
}

export function ConnectServerForm(props: {
  form: ReturnType<typeof createServerConnectController>
  scanner: Component<ComponentProps<typeof PairingScanner>>
}) {
  const language = useLanguage()

  const form = props.form

  const view = form.view

  const method = () => view().draft.method

  return (
    <QuietNoticeScreen>
      <HeroNotice
        tone="info"
        state="connect-server"
        title={language.t("server.connect.title")}
        body={language.t(method() === "link" ? "server.connect.description.pairing" : "server.connect.description")}
        actions={[]}
      >
        <Show
          when={!view().scanning}
          fallback={
            <Suspense fallback={<p role="status">{language.t("server.connect.camera.starting")}</p>}>
              <props.scanner
                redeem={form.redeem}
                onCancel={() => form.dispatch({ type: "scan.cancelled" })}
                onScan={(link) => form.dispatch({ type: "scan.completed", link })}
              />
            </Suspense>
          }
        >
          <form
            class="server-connect-form"
            onSubmit={(event) => {
              event.preventDefault()
              form.dispatch({ type: "submitted" })
            }}
          >
            <Stack gap={4}>
              <Show
                when={method() === "password"}
                fallback={
                  <TextField
                    name="link"
                    dir="ltr"
                    inputmode="url"
                    autocapitalize="off"
                    required
                    mono
                    size="xl"
                    width="fill"
                    labelled
                    label={language.t("server.connect.link")}
                    placeholder={language.t("server.connect.link.placeholder")}
                    value={view().draft.link}
                    disabled={view().disabled}
                    aria-describedby={view().error ? "server-connect-error" : undefined}
                    onInput={(value) => form.dispatch({ type: "field.changed", field: "link", value })}
                  />
                }
              >
                <TextField
                  name="server"
                  dir="ltr"
                  inputmode="url"
                  autocomplete="url"
                  autocapitalize="off"
                  required
                  mono
                  size="xl"
                  width="fill"
                  labelled
                  label={language.t("dialog.server.add.url")}
                  placeholder={language.t("dialog.server.add.placeholder")}
                  value={view().draft.url}
                  disabled={view().disabled}
                  aria-describedby={view().error ? "server-connect-error" : undefined}
                  onInput={(value) => form.dispatch({ type: "field.changed", field: "url", value })}
                />
                <TextField
                  name="password"
                  type="password"
                  autocomplete="current-password"
                  mono
                  size="xl"
                  width="fill"
                  labelled
                  label={language.t("dialog.server.add.password")}
                  help={<span id="server-connect-password-hint">{language.t("server.connect.password.hint")}</span>}
                  aria-describedby="server-connect-password-hint"
                  value={view().draft.password}
                  disabled={view().disabled}
                  onInput={(value) => form.dispatch({ type: "field.changed", field: "password", value })}
                />
              </Show>
              <Show when={view().error}>
                <div id="server-connect-error">
                  <Notice tone="danger" variant="filled" role="alert">
                    {view().error}
                  </Notice>
                </div>
              </Show>
              <Button type="submit" variant="inverse" rounding="pill" size="xl" data-kind="primary" disabled={!view().canSubmit}>
                {language.t(view().busy ? "dialog.server.add.checking" : "server.connect.button")}
              </Button>
            </Stack>
          </form>
          <Show when={view().showScan}>
            <Button rounding="pill" size="xl" class="server-connect-scan" disabled={!view().canScan} onClick={() => form.dispatch({ type: "scan.started" })}>
              {language.t("server.connect.scan")}
            </Button>
          </Show>
          <Show when={view().cameraHint}>
            {(hint) => (
              <Text size="small" tone="muted" as="p">
                {hint()}
              </Text>
            )}
          </Show>
          <Inline gap={1} wrap class="server-connect-method">
            <Text size="small" tone="muted">
              {language.t(method() === "link" ? "server.connect.password.prompt" : "server.connect.link.prompt")}
            </Text>
            <LinkButton
              inline
              disabled={view().disabled}
              onClick={() => form.dispatch({ type: "method.changed", method: method() === "link" ? "password" : "link" })}
            >
              {language.t(method() === "link" ? "server.connect.password.use" : "server.connect.link.use")}
            </LinkButton>
          </Inline>
          <Show when={method() === "link"}>
            <Stack gap={3} class="server-connect-pair">
              <Text size="small" tone="muted" as="p">
                {language.t("server.connect.pair.link")}
              </Text>
              <Card>
                <Mono dir="ltr">opencode pair</Mono>
              </Card>
            </Stack>
          </Show>
        </Show>
      </HeroNotice>
    </QuietNoticeScreen>
  )
}

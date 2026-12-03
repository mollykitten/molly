import { lazy, Show, Suspense, type Component, type ComponentProps } from "solid-js"
import { QuietMascot } from "@/quiet/mascot/mascot"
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
    <main data-component="connect-server" aria-labelledby="server-connect-title">
      <div class="server-connect-content">
        <div class="server-connect-brand q-notice-mark" aria-hidden="true">
          <QuietMascot still />
        </div>
        <header>
          <h1 id="server-connect-title">{language.t("server.connect.title")}</h1>
          <p>
            {language.t(
              view().draft.method === "link" ? "server.connect.description.pairing" : "server.connect.description",
            )}
          </p>
        </header>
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
            onSubmit={(event) => {
              event.preventDefault()
              form.dispatch({ type: "submitted" })
            }}
          >
            <Show
              when={view().draft.method === "password"}
              fallback={
                <div class="server-connect-field">
                  <label for="server-connect-link">{language.t("server.connect.link")}</label>
                  <input
                    id="server-connect-link"
                    name="link"
                    dir="ltr"
                    type="text"
                    inputmode="url"
                    autocapitalize="off"
                    spellcheck={false}
                    required
                    placeholder={language.t("server.connect.link.placeholder")}
                    value={view().draft.link}
                    disabled={view().disabled}
                    aria-describedby={view().error ? "server-connect-error" : undefined}
                    onInput={(event) =>
                      form.dispatch({ type: "field.changed", field: "link", value: event.currentTarget.value })
                    }
                  />
                </div>
              }
            >
              <div class="server-connect-field">
                <label for="server-connect-url">{language.t("dialog.server.add.url")}</label>
                <input
                  id="server-connect-url"
                  name="server"
                  dir="ltr"
                  type="text"
                  inputmode="url"
                  autocomplete="url"
                  autocapitalize="off"
                  spellcheck={false}
                  required
                  placeholder={language.t("dialog.server.add.placeholder")}
                  value={view().draft.url}
                  disabled={view().disabled}
                  aria-describedby={view().error ? "server-connect-error" : undefined}
                  onInput={(event) =>
                    form.dispatch({ type: "field.changed", field: "url", value: event.currentTarget.value })
                  }
                />
              </div>
              <div class="server-connect-field">
                <label for="server-connect-password">{language.t("dialog.server.add.password")}</label>
                <input
                  id="server-connect-password"
                  name="password"
                  type="password"
                  autocomplete="current-password"
                  value={view().draft.password}
                  disabled={view().disabled}
                  aria-describedby="server-connect-password-hint"
                  onInput={(event) =>
                    form.dispatch({ type: "field.changed", field: "password", value: event.currentTarget.value })
                  }
                />
                <p id="server-connect-password-hint" class="server-connect-hint">
                  {language.t("server.connect.password.hint")}
                </p>
              </div>
            </Show>
            <Show when={view().error}>
              <p id="server-connect-error" class="server-connect-error" role="alert">
                {view().error}
              </p>
            </Show>
            <button type="submit" class="server-connect-action" data-kind="primary" disabled={!view().canSubmit}>
              {language.t(view().busy ? "dialog.server.add.checking" : "server.connect.button")}
            </button>
          </form>
          <Show when={view().showScan}>
            <button
              type="button"
              class="server-connect-action"
              disabled={!view().canScan}
              onClick={() => form.dispatch({ type: "scan.started" })}
            >
              {language.t("server.connect.scan")}
            </button>
          </Show>
          <Show when={view().cameraHint}>{(hint) => <p>{hint()}</p>}</Show>
          <div class="server-connect-method" data-component="server-connect-method">
            <span>
              {language.t(method() === "link" ? "server.connect.password.prompt" : "server.connect.link.prompt")}
            </span>
            <button
              type="button"
              disabled={view().disabled}
              onClick={() => form.dispatch({ type: "method.changed", method: method() === "link" ? "password" : "link" })}
            >
              {language.t(method() === "link" ? "server.connect.password.use" : "server.connect.link.use")}
            </button>
          </div>
          <Show when={view().draft.method === "link"}>
            <footer>
              <p>{language.t("server.connect.pair.link")}</p>
              <code dir="ltr">opencode pair</code>
            </footer>
          </Show>
        </Show>
      </div>
    </main>
    </QuietNoticeScreen>
  )
}

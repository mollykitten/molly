import { createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { WarningIcon } from "../shell/icons"
import { keyAnswer, keyReady, type AccountLine, type AvailableLine, type ConnectedLine, type ProvidersView } from "./providers-view"
import { ErrorLine, LinkButton, Mono, Notice, SectionHead, Th } from "./parts"
import "./settings.css"
import "./models.css"
import "./providers.css"

/** Past this many providers the list gets a filter, so a long catalog stays reachable by keyboard. */
const FILTER_FROM = 12

export type ProvidersActions = {
  /** Saves a key (and the text fields its form asks for). Resolves true when the server accepted it. */
  connectKey: (id: string, key: string, answer: Record<string, string>) => Promise<boolean>
  /** Records the choice of a provider that signs in elsewhere (Claude Agent). Resolves true when it was saved. */
  connectExternal: (id: string, methodID: string) => Promise<boolean>
  disconnect: (id: string, accountID: string) => Promise<void>
}

export type ProvidersProps = {
  view: ProvidersView
  /** The id of the provider or account a call is working on; one call at a time. */
  busy: string | undefined
  error: { id: string; message: string } | undefined
  actions: ProvidersActions
}

/**
 * Settings, Providers: which services the models run on. The connected ones with a way to disconnect, then the ones that
 * can be connected here with an API key (Claude Agent with one press). Providers that sign in through a browser are not
 * on this page yet; the page says how many there are.
 */
export function QuietProviders(props: ProvidersProps) {
  const t = useLanguage().t
  const [opened, setOpened] = createSignal<string>()
  const [filter, setFilter] = createSignal("")
  const [expanded, setExpanded] = createSignal(false)

  const popular = () => props.view.available.filter((line) => line.popular)
  const collapsible = () => popular().length > 0 && popular().length < props.view.available.length

  // The catalog has hundreds of providers: the usual ones show first, a filter searches them all.
  const available = () => {
    const needle = filter().trim().toLowerCase()

    if (needle !== "")
      return props.view.available.filter((line) => line.name.toLowerCase().includes(needle) || line.id.includes(needle))

    return collapsible() && !expanded() ? popular() : props.view.available
  }

  return (
    <div class="qs-page" data-page="providers">
      <div class="qs-intro" data-quiet="intro">
        <h1>{t("quiet.providers.title")}</h1>
        <div>{t("quiet.providers.description")}</div>
      </div>

      <section class="qs-section" data-quiet="connectedSection">
        <SectionHead title={t("quiet.providers.connected.title")} hint={t("quiet.providers.connected.description")} />
        <Show
          when={props.view.connected.length > 0}
          fallback={<div class="qs-empty">{t("quiet.providers.connected.empty")}</div>}
        >
          <div class="qs-table-wrap">
            <table class="qs-table" data-quiet="connectedTable" data-min="640" data-fill="">
              <thead>
                <tr>
                  <Th>{t("quiet.providers.provider")}</Th>
                  <Th>{t("quiet.providers.connection")}</Th>
                  <Th end>{t("quiet.providers.models")}</Th>
                  <Th end>
                    <span class="qs-sr">{t("quiet.providers.change")}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                <For each={props.view.connected}>{(line) => <ConnectedRows line={line} {...props} />}</For>
              </tbody>
            </table>
          </div>
        </Show>
      </section>

      <section class="qs-section" data-quiet="availableSection">
        <div class="qs-section-split">
          <SectionHead title={t("quiet.providers.add.title")} hint={t("quiet.providers.add.description")} />
          <Show when={props.view.available.length > FILTER_FROM}>
            <input
              class="qs-input qs-providers-filter"
              type="search"
              aria-label={t("quiet.providers.filter")}
              placeholder={t("quiet.providers.filter")}
              value={filter()}
              onInput={(event) => setFilter(event.currentTarget.value)}
            />
          </Show>
        </div>
        <Show
          when={available().length > 0}
          fallback={<div class="qs-empty">{t(filter() ? "quiet.providers.none" : "quiet.providers.add.empty")}</div>}
        >
          <div class="qs-table-wrap">
            <table class="qs-table" data-quiet="availableTable" data-min="480" data-fill="">
              <thead>
                <tr>
                  <Th>{t("quiet.providers.provider")}</Th>
                  <Th end>
                    <span class="qs-sr">{t("quiet.providers.change")}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                <For each={available()}>
                  {(line) => (
                    <AvailableRow
                      line={line}
                      open={opened() === line.id}
                      busy={props.busy}
                      error={props.error?.id === line.id ? props.error.message : undefined}
                      onOpen={() => setOpened(line.id)}
                      onClose={() => setOpened(undefined)}
                      actions={props.actions}
                    />
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
        <Show when={filter().trim() === "" && collapsible()}>
          <div class="qs-foot" data-quiet="showAll">
            <LinkButton onClick={() => setExpanded(!expanded())}>
              {expanded()
                ? t("quiet.providers.showFewer")
                : t("quiet.providers.showAll", { count: props.view.available.length })}
            </LinkButton>
          </div>
        </Show>
        <Show when={props.view.unsupported > 0}>
          <div class="qs-foot" data-quiet="unsupportedNote">
            <span>{t("quiet.providers.unsupported", { count: props.view.unsupported })}</span>
          </div>
        </Show>
      </section>
    </div>
  )
}

// An account the server labels with the provider's own name says nothing the row does not; then the way it was connected does.
function wayLabel(line: ConnectedLine, account: AccountLine) {
  const t = useLanguage().t

  if (line.id === "claude-agent") return t("quiet.providers.claude.way")

  return account.label !== line.name ? account.label : t(`quiet.providers.way.${account.method}`)
}

function ConnectedRows(props: { line: ConnectedLine } & ProvidersProps) {
  const t = useLanguage().t

  // One row per way a provider is connected; the first carries its name and its models.
  const ways = () => [
    ...props.line.accounts.map((account) => ({ type: "account" as const, ...account })),
    ...props.line.env.map((name) => ({ type: "env" as const, name })),
  ]

  return (
    <For each={ways()}>
      {(way, index) => (
        <tr data-quiet="providerRow" data-provider={props.line.id}>
          <td>
            <Show when={index() === 0}>
              <span class="qs-provider-name">{props.line.name}</span>
            </Show>
          </td>
          <td>
            <Show
              when={way.type === "account" ? way : undefined}
              fallback={
                <span class="qs-muted">
                  {t("quiet.providers.env")} <Mono small>{way.type === "env" ? way.name : ""}</Mono>
                </span>
              }
            >
              {(account) => (
                <span class="qs-provider-way">
                  <span>{wayLabel(props.line, account())}</span>
                  <Show when={props.line.billing && index() === 0}>
                    <span class="qs-muted">{t(props.line.billing!)}</span>
                  </Show>
                  <Show when={index() === 0 ? props.line.envWarning : undefined}>
                    {(warning) => (
                      <span class="qs-warn" data-quiet="providerEnvWarning">
                        {t(warning().key, { names: warning().names })}
                      </span>
                    )}
                  </Show>
                  <Show when={account().problem ?? (index() === 0 ? props.line.problem : undefined)}>
                    {(problem) => (
                      <span class="qs-warn" role="alert">
                        {problem()}
                      </span>
                    )}
                  </Show>
                  <Show when={props.line.accounts.length > 1 && account().inUse}>
                    <span class="qs-muted">{t("quiet.providers.inUse")}</span>
                  </Show>
                </span>
              )}
            </Show>
          </td>
          <td data-end="">
            <Show when={index() === 0 && props.line.models !== undefined}>
              <Mono tone="soft">{props.line.models}</Mono>
            </Show>
          </td>
          <td data-end="">
            <Show when={way.type === "account" ? way : undefined}>
              {(account) => (
                <span class="qs-cell-edit">
                  <button
                    type="button"
                    data-danger=""
                    disabled={!!props.busy}
                    aria-label={t("quiet.providers.disconnect.label", {
                      provider: props.line.name,
                      account: account().label,
                    })}
                    onClick={() => void props.actions.disconnect(props.line.id, account().id)}
                  >
                    {t("quiet.providers.disconnect")}
                  </button>
                </span>
              )}
            </Show>
          </td>
        </tr>
      )}
    </For>
  )
}

function AvailableRow(props: {
  line: AvailableLine
  open: boolean
  busy: string | undefined
  error: string | undefined
  actions: ProvidersActions
  onOpen: () => void
  onClose: () => void
}) {
  const t = useLanguage().t
  const working = () => props.busy === props.line.id
  const connect = () => props.line.connect

  const keyFields = () => {
    const how = connect()

    return how.type === "key" ? how.fields : undefined
  }

  const press = async () => {
    const how = connect()

    if (how.type === "key") return props.onOpen()

    await props.actions.connectExternal(props.line.id, how.methodID)
  }

  return (
    <>
      <tr data-quiet="availableRow" data-provider={props.line.id}>
        <td>
          <span class="qs-provider-name">{props.line.name}</span>
          <Show when={connect().type === "external"}>
            <span class="qs-muted qs-provider-hint">{t("quiet.providers.claude.hint")}</span>
          </Show>
        </td>
        <td data-end="">
          <Show when={!props.open}>
            <span class="qs-cell-edit">
              <button
                type="button"
                aria-pressed="true"
                disabled={!!props.busy}
                aria-label={t("quiet.providers.connect.label", { provider: props.line.name })}
                onClick={() => void press()}
              >
                {t("quiet.providers.connect")}
              </button>
            </span>
          </Show>
        </td>
      </tr>
      <Show when={props.error && !props.open}>
        <tr>
          <td colSpan={2}>
            <ErrorLine message={props.error} />
          </td>
        </tr>
      </Show>
      <Show when={props.open ? keyFields() : undefined}>
        {(fields) => (
          <tr data-quiet="keyRow">
            <td colSpan={2}>
              <KeyForm
                name={props.line.name}
                fields={fields()}
                working={working()}
                error={props.error}
                onSave={async (key, answer) => {
                  if (await props.actions.connectKey(props.line.id, key, answer)) props.onClose()
                }}
                onCancel={props.onClose}
              />
            </td>
          </tr>
        )}
      </Show>
    </>
  )
}

function KeyForm(props: {
  name: string
  fields: Extract<AvailableLine["connect"], { type: "key" }>["fields"]
  working: boolean
  error: string | undefined
  onSave: (key: string, answer: Record<string, string>) => void
  onCancel: () => void
}) {
  const t = useLanguage().t
  const [key, setKey] = createSignal("")
  const [answer, setAnswer] = createSignal<Record<string, string>>({})

  const ready = () => keyReady(props.fields, key(), answer())
  const save = () => ready() && !props.working && props.onSave(key().trim(), keyAnswer(props.fields, answer()))

  return (
    <form
      class="qs-key-form"
      onSubmit={(event) => (event.preventDefault(), save())}
      onKeyDown={(event) => event.key === "Escape" && (event.preventDefault(), event.stopPropagation(), props.onCancel())}
    >
      <For each={props.fields}>
        {(field) => (
          <label class="qs-key-field">
            <span class="qs-key-label">{field.title}</span>
            <input
              class="qs-input"
              type="text"
              autocomplete="off"
              spellcheck={false}
              placeholder={field.placeholder ?? field.default}
              value={answer()[field.key] ?? ""}
              onInput={(event) => setAnswer({ ...answer(), [field.key]: event.currentTarget.value })}
            />
            <Show when={field.description}>
              <span class="qs-muted qs-key-help">{field.description}</span>
            </Show>
          </label>
        )}
      </For>
      <label class="qs-key-field">
        <span class="qs-key-label">{t("quiet.providers.key.label", { provider: props.name })}</span>
        <input
          class="qs-input qs-key-input"
          type="password"
          autocomplete="off"
          spellcheck={false}
          ref={(element) => queueMicrotask(() => element.focus())}
          value={key()}
          onInput={(event) => setKey(event.currentTarget.value)}
        />
      </label>
      <div class="qs-key-actions">
        <span class="qs-cell-edit">
          <button type="submit" aria-pressed="true" disabled={!ready() || props.working}>
            {t("quiet.providers.key.save")}
          </button>
          <button type="button" onClick={props.onCancel}>
            {t("quiet.safety.class.cancel")}
          </button>
        </span>
        <Show when={props.error}>
          {(message) => (
            <Notice icon={<WarningIcon />} tone="warn" quiet="keyError">
              {message()}
            </Notice>
          )}
        </Show>
      </div>
    </form>
  )
}

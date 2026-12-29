import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { providerNoteKey } from "@/providers/catalog/order"
import { useLanguage } from "@/runtime/i18n/language"
import { Button, Card, Confirm, EmptyState, Footnote, Inline, LinkButton, Mono, Notice, SecretField, Section, SettingsPage, Stack, Table, Td, Text, TextField, Th, VisuallyHidden } from "@molly/quiet-kit"
import type { ProviderConnectEvent } from "@/providers/connect/machine"
import type { ProviderSignInState } from "./providers-sign-in"
import { ChatGPTWelcome, SignInSteps, WayChoice } from "./providers-sign-in-view"
import { keyAnswer, keyReady, type AccountLine, type AvailableLine, type ConnectedLine, type ConnectWay, type KeyField, type ProvidersView } from "./providers-view"
import "./providers.css"

/** Past this many providers the list gets a filter, so a long catalog stays reachable by keyboard. */
const FILTER_FROM = 12

export type ProvidersActions = {
  /** Saves a key (and the text fields its form asks for). Resolves true when the server accepted it. */
  connectKey: (id: string, key: string, answer: Record<string, string>) => Promise<boolean>
  /** Records the choice of a provider that signs in elsewhere (Claude Agent). Resolves true when it was saved. */
  connectExternal: (id: string, methodID: string) => Promise<boolean>
  disconnect: (id: string, accountID: string) => Promise<void>
  /** Starts a browser or device sign-in; one at a time, a new one cancels the last. */
  startSignIn: (id: string, methodID: string) => boolean
  signInInput: (event: ProviderConnectEvent) => void
  cancelSignIn: () => void
  closeWelcome: () => void
  openLink: (url: string) => void
  /** Resolves false when the clipboard refused. */
  copy: (text: string) => Promise<boolean>
}

export type ProvidersProps = {
  view: ProvidersView
  /** The id of the provider or account a call is working on; one call at a time. */
  busy: string | undefined
  error: { id: string; message: string } | undefined
  actions: ProvidersActions
  signIn?: ProviderSignInState
  /** A ChatGPT plan was just connected for the first time. */
  welcome?: boolean
  /** The server runs on another computer than the browser. */
  remote?: boolean
  /** A provider whose key form is open when the page appears (a link from Models for OpenRouter). */
  connect?: string
  /** Inside the setup's models step: no title and no page padding, the step owns the column. */
  embedded?: boolean
}

/**
 * Settings, Providers: which services the models run on. The connected ones with a way to disconnect, then the ones that
 * can be connected here: with an API key, by signing in through the browser or with a device code, or with one press
 * (Claude Agent). A provider with several ways asks which one first. Providers that need more are counted in a note.
 */
export function QuietProviders(props: ProvidersProps) {
  const t = useLanguage().t
  const [opened, setOpened] = createSignal<string | undefined>(props.connect)
  const [filter, setFilter] = createSignal("")
  const [expanded, setExpanded] = createSignal(false)

  const popular = () => props.view.available.filter((line) => line.popular)
  const collapsible = () => popular().length > 0 && popular().length < props.view.available.length

  // The catalog has hundreds of providers: the usual ones show first, a filter searches them all.
  const shown = () => {
    const needle = filter().trim().toLowerCase()

    if (needle !== "")
      return props.view.available.filter((line) => line.name.toLowerCase().includes(needle) || line.id.includes(needle))

    return collapsible() && !expanded() ? popular() : props.view.available
  }

  // Rows are kept by provider id, so a catalog refresh does not rebuild a form somebody is typing into.
  const available = createMemo(() => shown().map((line) => line.id))
  const line = (id: string) => props.view.available.find((item) => item.id === id)

  // A provider that left the list (it got connected) must not come back with its form open after a disconnect.
  createEffect(() => {
    const id = opened()

    if (id && !line(id)) setOpened(undefined)
  })

  return (
    <SettingsPage
      page="providers"
      embedded={props.embedded}
      title={props.embedded ? undefined : t("quiet.providers.title")}
      description={t("quiet.providers.description")}
    >
      <Section
        quiet="connectedSection"
        title={t("quiet.providers.connected.title")}
        description={t("quiet.providers.connected.description")}
      >
        <Show
          when={props.view.connected.length > 0}
          fallback={<EmptyState>{t("quiet.providers.connected.empty")}</EmptyState>}
        >
          <Table fill roomy quiet="connectedTable">
            <thead>
              <tr>
                <Th>{t("quiet.providers.provider")}</Th>
                <Th>{t("quiet.providers.connection")}</Th>
                <Th end>{t("quiet.providers.models")}</Th>
                <Th end>
                  <VisuallyHidden>{t("quiet.providers.change")}</VisuallyHidden>
                </Th>
              </tr>
            </thead>
            <tbody>
              <For each={props.view.connected}>{(line) => <ConnectedRows line={line} {...props} />}</For>
            </tbody>
          </Table>
        </Show>
      </Section>

      <Section
        quiet="availableSection"
        title={t("quiet.providers.add.title")}
        description={t("quiet.providers.add.description")}
        aside={
          <Show when={props.view.available.length > FILTER_FROM}>
            <TextField
              type="search"
              width="md"
              label={t("quiet.providers.filter")}
              placeholder={t("quiet.providers.filter")}
              value={filter()}
              onInput={setFilter}
            />
          </Show>
        }
      >
        <Show
          when={available().length > 0}
          fallback={<EmptyState>{t(filter() ? "quiet.providers.none" : "quiet.providers.add.empty")}</EmptyState>}
        >
          <Table fill roomy quiet="availableTable">
            <thead>
              <tr>
                <Th>{t("quiet.providers.provider")}</Th>
                <Th end>
                  <VisuallyHidden>{t("quiet.providers.change")}</VisuallyHidden>
                </Th>
              </tr>
            </thead>
            <tbody>
              <For each={available()}>
                {(id) => (
                  <Show when={line(id)}>
                    {(current) => (
                      <AvailableRow
                        line={current()}
                        open={opened() === id}
                        busy={props.busy}
                        error={props.error?.id === id ? props.error.message : undefined}
                        signIn={props.signIn?.id === id ? props.signIn : undefined}
                        remote={props.remote}
                        onOpen={() => setOpened(id)}
                        onClose={() => setOpened(undefined)}
                        actions={props.actions}
                      />
                    )}
                  </Show>
                )}
              </For>
            </tbody>
          </Table>
        </Show>
        <Show when={filter().trim() === "" && collapsible()}>
          <Footnote quiet="showAll">
            <LinkButton onClick={() => setExpanded(!expanded())}>
              {expanded()
                ? t("quiet.providers.showFewer")
                : t("quiet.providers.showAll", { count: props.view.available.length })}
            </LinkButton>
          </Footnote>
        </Show>
        <Show when={props.view.unsupported > 0}>
          <Footnote quiet="unsupportedNote">{t("quiet.providers.unsupported", { count: props.view.unsupported })}</Footnote>
        </Show>
      </Section>
      <ChatGPTWelcome open={!!props.welcome} onClose={props.actions.closeWelcome} onOpenLink={props.actions.openLink} />
    </SettingsPage>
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
  // The account whose Disconnect is asking for a confirmation.
  const [asking, setAsking] = createSignal<string>()

  // One row per way a provider is connected; the first carries its name and its models.
  const ways = () => [
    ...props.line.accounts.map((account) => ({ type: "account" as const, ...account })),
    ...props.line.env.map((name) => ({ type: "env" as const, name })),
  ]

  return (
    <For each={ways()}>
      {(way, index) => (
        <tr data-quiet="providerRow" data-provider={props.line.id}>
          <Td tone="strong">
            <Show when={index() === 0}>{props.line.name}</Show>
          </Td>
          <Td tone={way.type === "env" ? "muted" : undefined}>
            <Show
              when={way.type === "account" ? way : undefined}
              fallback={
                <>
                  {t("quiet.providers.env")} <Mono tone="muted">{way.type === "env" ? way.name : ""}</Mono>
                </>
              }
            >
              {(account) => (
                <Inline gap={3} wrap align="baseline">
                  <span>{wayLabel(props.line, account())}</span>
                  <Show when={props.line.billing && index() === 0}>
                    <Text size="small" tone="muted">
                      {t(props.line.billing!)}
                    </Text>
                  </Show>
                  <For each={index() === 0 ? (props.line.warnings ?? []) : []}>
                    {(warning) => (
                      <Text size="small" tone="warn" quiet="providerEnvWarning">
                        {t(warning.key, { names: warning.names })}
                      </Text>
                    )}
                  </For>
                  <Show when={account().problem ?? (index() === 0 ? props.line.problem : undefined)}>
                    {(problem) => (
                      <Text size="small" tone="warn" role="alert">
                        {problem()}
                      </Text>
                    )}
                  </Show>
                  <Show when={props.line.accounts.length > 1 && account().inUse}>
                    <Text size="small" tone="muted">
                      {t("quiet.providers.inUse")}
                    </Text>
                  </Show>
                </Inline>
              )}
            </Show>
          </Td>
          <Td end>
            <Show when={index() === 0 && props.line.models !== undefined}>
              <Mono tone="muted">{props.line.models}</Mono>
            </Show>
          </Td>
          <Td end>
            <Show when={way.type === "account" ? way : undefined}>
              {(account) => {
                const names = () => ({ provider: props.line.name, account: account().label })

                // A quiet button at rest, like Extensions' Remove; the red answer is in the kit's Confirm, where Cancel has the
                // focus. A question in the row itself would widen the action column and push the table's other columns.
                return (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!!props.busy}
                      aria-label={t("quiet.providers.disconnect.label", names())}
                      onClick={() => setAsking(account().id)}
                    >
                      {t("quiet.providers.disconnect")}
                    </Button>
                    <Confirm
                      open={asking() === account().id}
                      // named as the row says it ("Claude Code login", "Work key"), not "Claude Agent (Claude Agent)"
                      title={t("quiet.providers.disconnect.ask", { provider: props.line.name, account: wayLabel(props.line, account()) })}
                      confirmLabel={t("quiet.providers.disconnect")}
                      cancelLabel={t("quiet.providers.cancel")}
                      danger
                      // another operation that starts while the question is open (a reconnect, a refresh) holds the answer
                      confirmDisabled={!!props.busy}
                      quiet="providerDisconnect"
                      confirmQuiet="providerDisconnectConfirm"
                      onCancel={() => setAsking(undefined)}
                      onConfirm={() => {
                        setAsking(undefined)
                        void props.actions.disconnect(props.line.id, account().id)
                      }}
                    />
                  </>
                )
              }}
            </Show>
          </Td>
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
  /** This provider's sign-in, while there is one. */
  signIn: ProviderSignInState | undefined
  remote: boolean | undefined
  actions: ProvidersActions
  onOpen: () => void
  onClose: () => void
}) {
  const t = useLanguage().t
  const working = () => props.busy === props.line.id
  // The way picked from the choice; a provider with one way needs no pick.
  const [picked, setPicked] = createSignal<ConnectWay>()
  const only = () => (props.line.ways.length === 1 ? props.line.ways[0] : undefined)
  const way = () => only() ?? picked()
  // The row's Connect button gives way to whatever is open under it.
  const expanded = () => !!props.signIn || (props.open && (!way() || way()?.type === "key"))

  const keyFields = () => {
    const current = way()

    return current?.type === "key" ? current.fields : undefined
  }

  const close = () => {
    setPicked(undefined)
    props.onClose()
  }

  const cancel = () => {
    props.actions.cancelSignIn()
    close()
  }

  const use = async (chosen: ConnectWay) => {
    setPicked(chosen)

    if (chosen.type === "key") return

    if (chosen.type === "oauth") {
      // A sign-in that could not start leaves the row as it was before the press.
      if (!props.actions.startSignIn(props.line.id, chosen.methodID)) close()

      return
    }

    if (await props.actions.connectExternal(props.line.id, chosen.methodID)) close()
  }

  const press = () => {
    // Leaving for another provider cancels the sign-in in progress.
    props.actions.cancelSignIn()
    setPicked(undefined)
    const single = only()

    if (single?.type === "external") return void use(single)

    props.onOpen()

    if (single) void use(single)
  }

  return (
    <>
      <tr data-quiet="availableRow" data-provider={props.line.id}>
        <Td tone="strong">
          <Stack>
            <span>{props.line.name}</span>
            <Show when={only()?.type === "external"}>
              <Text size="caption" tone="muted">
                {t("quiet.providers.claude.hint")}
              </Text>
            </Show>
            <Show when={providerNoteKey(props.line.id)}>
              {(key) => (
                <Text size="caption" tone="muted">
                  {t(key())}
                </Text>
              )}
            </Show>
          </Stack>
        </Td>
        <Td end>
          <Show when={!expanded()}>
            <Button
              size="sm"
              disabled={!!props.busy}
              aria-label={t("quiet.providers.connect.label", { provider: props.line.name })}
              onClick={press}
            >
              {t("quiet.providers.connect")}
            </Button>
          </Show>
        </Td>
      </tr>
      <Show when={props.error && !(props.open && way()?.type === "key")}>
        <tr data-quiet="rowError" data-wrap>
          <Td colspan={2}>
            <Notice tone="danger">{props.error}</Notice>
          </Td>
        </tr>
      </Show>
      <Show when={props.open && !props.signIn && !way()}>
        <tr data-quiet="wayRow" data-wrap>
          <Td colspan={2}>
            <WayChoice name={props.line.name} ways={props.line.ways} onPick={(chosen) => void use(chosen)} onCancel={close} />
          </Td>
        </tr>
      </Show>
      <Show when={props.signIn}>
        {(signIn) => (
          <tr data-quiet="signInRow" data-wrap>
            <Td colspan={2}>
              <SignInSteps
                name={props.line.name}
                view={signIn().view}
                remote={!!props.remote}
                actions={props.actions}
                onCancel={cancel}
              />
            </Td>
          </tr>
        )}
      </Show>
      <Show when={props.open && !props.signIn ? keyFields() : undefined}>
        {(fields) => (
          <tr data-quiet="keyRow" data-wrap>
            <Td colspan={2}>
              <KeyForm
                name={props.line.name}
                fields={fields()}
                working={working()}
                error={props.error}
                onSave={async (key, answer) => {
                  if (await props.actions.connectKey(props.line.id, key, answer)) close()
                }}
                onCancel={close}
              />
            </Td>
          </tr>
        )}
      </Show>
    </>
  )
}

function KeyForm(props: {
  name: string
  fields: readonly KeyField[]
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
      ref={(form) => queueMicrotask(() => form.querySelector<HTMLInputElement>('[data-quiet="keyInput"]')?.focus())}
      onSubmit={(event) => (event.preventDefault(), save())}
      onKeyDown={(event) => event.key === "Escape" && (event.preventDefault(), event.stopPropagation(), props.onCancel())}
    >
      <Card width="form">
        <For each={props.fields}>
          {(field) => (
            <TextField
              labelled
              width="fill"
              label={field.title}
              help={field.description}
              placeholder={field.placeholder ?? field.default}
              value={answer()[field.key] ?? ""}
              onInput={(value) => setAnswer({ ...answer(), [field.key]: value })}
            />
          )}
        </For>
        <SecretField
          labelled
          width="fill"
          quiet="keyInput"
          label={t("quiet.providers.key.label", { provider: props.name })}
          showLabel={t("quiet.providers.key.show")}
          hideLabel={t("quiet.providers.key.hide")}
          value={key()}
          onInput={setKey}
        />
        <Inline gap={2}>
          <Button type="submit" variant="primary" disabled={!ready()} loading={props.working}>
            {t("quiet.providers.key.save")}
          </Button>
          <Button onClick={props.onCancel}>{t("quiet.safety.class.cancel")}</Button>
        </Inline>
        <Show when={props.error}>
          {(message) => (
            <Notice tone="danger" quiet="keyError">
              {message()}
            </Notice>
          )}
        </Show>
      </Card>
    </form>
  )
}

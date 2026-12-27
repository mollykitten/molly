import { createSignal, For, Show } from "solid-js"
import { useDialog } from "@opencode/ui/context/dialog"
import { createServerUsage } from "../usage/data"
import { UsageLine } from "../usage/line"
import { providerNoteKey } from "@/providers/catalog/order"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { Button, Card, Confirm, EmptyState, Footnote, Inline, LinkButton, Mono, Notice, SecretField, Section, SettingsPage, Stack, Table, Td, Text, TextField, Th, VisuallyHidden } from "@molly/quiet-kit"
import { keyAnswer, keyReady, type AccountLine, type AvailableLine, type ConnectedLine, type ProvidersView } from "./providers-view"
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
  /** A provider whose key form is open when the page appears (a link from Models for OpenRouter). */
  connect?: string
  /** Inside the setup's models step: no title and no page padding, the step owns the column. */
  embedded?: boolean
}

function useChatGPTDialog() {
  const dialog = useDialog()

  return async (accounts = false) => {
    const { DialogConnectProvider, useProviderConnectController } = await import("@/providers/connect/dialog")
    const controller = useProviderConnectController()
    controller.select("openai")
    void dialog.show(() => <DialogConnectProvider controller={controller} standalone defaultLocation accounts={accounts} />)
  }
}

function ChatGPTAccounts(props: { busy: boolean; line: ConnectedLine }) {
  const t = useLanguage().t
  const platform = usePlatform()
  const open = useChatGPTDialog()
  const usage = createServerUsage()

  return (
    <tr data-quiet="chatgptInfo">
      <Td colspan={4}>
        <Stack>
          <UsageLine row={usage.row("openai")} now={usage.now()} />
          <Text size="small" tone="warn">{t("quiet.providers.chatgpt.fallback")}</Text>
          <Inline gap={2} wrap>
            <Button size="sm" disabled={props.busy} onClick={() => void open()}>
              {t("settings.providers.account.add")}
            </Button>
            <Show when={props.line.accounts.length > 0}>
              <Button size="sm" disabled={props.busy} onClick={() => void open(true)}>
                {t("dialog.model.account.manage")}
              </Button>
            </Show>
            <Show when={props.line.accounts.some((account) => account.method === "oauth")}>
              <LinkButton onClick={() => void platform.openExternal("https://chatgpt.com/settings/usage")}>
                {t("provider.connect.chatgptWelcome.usage")}
              </LinkButton>
            </Show>
          </Inline>
        </Stack>
      </Td>
    </tr>
  )
}

export function QuietProviders(props: ProvidersProps) {
  const t = useLanguage().t
  const [opened, setOpened] = createSignal<string | undefined>(props.connect)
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
              <For each={props.view.connected}>
                {(line) => (
                  <>
                    <ConnectedRows line={line} {...props} />
                    <Show when={line.chatgpt}>
                      <ChatGPTAccounts busy={!!props.busy} line={line} />
                    </Show>
                  </>
                )}
              </For>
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
  actions: ProvidersActions
  onOpen: () => void
  onClose: () => void
}) {
  const t = useLanguage().t
  const working = () => props.busy === props.line.id
  const connect = () => props.line.connect
  const openChatGPT = useChatGPTDialog()

  const keyFields = () => {
    const how = connect()

    return how.type === "key" ? how.fields : undefined
  }

  const press = async () => {
    const how = connect()

    if (how.type === "key") return props.onOpen()

    if (how.type === "chatgpt") return openChatGPT()

    await props.actions.connectExternal(props.line.id, how.methodID)
  }

  return (
    <>
      <tr data-quiet="availableRow" data-provider={props.line.id}>
        <Td tone="strong">
          <Stack>
            <span>{props.line.name}</span>
            <Show when={props.line.connect.type === "chatgpt" && props.line.connect}>
              {(method) => (
                <Text size="caption" tone="muted">
                  {t(method().key ? "quiet.providers.chatgpt.orKey" : "quiet.providers.chatgpt.login")}
                </Text>
              )}
            </Show>
            <Show when={connect().type === "external"}>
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
          <Show when={!props.open}>
            <Button
              size="sm"
              disabled={!!props.busy}
              aria-label={t("quiet.providers.connect.label", { provider: props.line.name })}
              onClick={() => void press()}
            >
              {t("quiet.providers.connect")}
            </Button>
          </Show>
        </Td>
      </tr>
      <Show when={connect().type === "chatgpt"}>
        <tr data-quiet="chatgptInfo">
          <Td colspan={2}>
            <Text size="small" tone="warn">{t("quiet.providers.chatgpt.fallback")}</Text>
          </Td>
        </tr>
      </Show>
      <Show when={props.error && !props.open}>
        <tr data-quiet="rowError">
          <Td colspan={2}>
            <Notice tone="danger">{props.error}</Notice>
          </Td>
        </tr>
      </Show>
      <Show when={props.open ? keyFields() : undefined}>
        {(fields) => (
          <tr data-quiet="keyRow">
            <Td colspan={2}>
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
            </Td>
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

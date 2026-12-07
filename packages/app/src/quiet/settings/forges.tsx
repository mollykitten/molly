import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { MollyForges } from "@opencode/schema/molly-forges"
import { useLanguage } from "@/runtime/i18n/language"
import { Badge, Button, Card, Field, Inline, Mono, Notice, Section, Segmented, SettingsPage, Stack, Table, Td, Text, TextField, Th, Tr, VisuallyHidden } from "@molly/quiet-kit"
import { portRefused, hintOf, hostReady, siteOf, statusTone, toolOf, type Forge, type ForgeHint, type ForgeLine } from "./forges-view"

export type ForgesActions = {
  /** Asks the forge's tool again whether it is signed in on the host. */
  check: (line: ForgeLine) => void
  /** Adds the host. Resolves true when the server took it, so the form can clear. */
  add: (hostname: string, forge: Forge) => Promise<boolean>
  remove: (hostname: string) => void
}

export type ForgesProps = {
  lines: readonly ForgeLine[]
  /** An add or a remove is running; one at a time. */
  busy: boolean
  /** What the server refused when a host was added, or why the call failed. */
  addError: string | undefined
  removeError: string | undefined
  actions: ForgesActions
}

const FORGES: readonly Forge[] = MollyForges.HOSTS

/**
 * Settings, Forges: the hosts Molly takes pull requests from, and whether `gh` or `glab` is signed in on each. It reads the
 * tools' status and never a secret, so there is no token field: the page shows the command that signs in instead.
 */
export function QuietForges(props: ForgesProps) {
  const t = useLanguage().t

  return (
    <SettingsPage page="forges" title={t("quiet.forges.title")} description={t("quiet.forges.description")}>
      <Section quiet="hostsSection" title={t("quiet.forges.hosts.title")} description={t("quiet.forges.hosts.description")}>
        <Table fill roomy quiet="hostsTable" label={t("quiet.forges.hosts.title")}>
          <thead>
            <Tr>
              <Th>{t("quiet.forges.host")}</Th>
              <Th>{t("quiet.forges.type")}</Th>
              <Th>{t("quiet.forges.status")}</Th>
              <Th end>
                <VisuallyHidden>{t("quiet.forges.actions")}</VisuallyHidden>
              </Th>
            </Tr>
          </thead>
          <tbody>
            <For each={props.lines}>{(line) => <HostRows line={line} busy={props.busy} actions={props.actions} />}</For>
          </tbody>
        </Table>
        <Show when={props.removeError}>
          {(message) => (
            <Notice tone="danger" quiet="removeError">
              {message()}
            </Notice>
          )}
        </Show>
      </Section>

      <Section quiet="addSection" title={t("quiet.forges.add.title")} description={t("quiet.forges.add.description")}>
        <AddForm busy={props.busy} error={props.addError} actions={props.actions} />
      </Section>
    </SettingsPage>
  )
}

function HostRows(props: { line: ForgeLine; busy: boolean; actions: ForgesActions }) {
  const t = useLanguage().t

  const hint = createMemo(() => hintOf(props.line))

  // The three hints are told apart here, so each one reads its own fields without a cast.
  const login = () => {
    const found = hint()

    return found?.type === "login" ? found : undefined
  }

  const install = () => {
    const found = hint()

    return found?.type === "install" ? found : undefined
  }

  const failed = () => {
    const found = hint()

    return found?.type === "failed" ? found : undefined
  }

  const status = () => {
    const tool = toolOf(props.line.forge)

    switch (props.line.status) {
      case "signed-in":
        return t("quiet.forges.status.signedIn")
      case "signed-out":
        return t("quiet.forges.status.signedOut")
      case "missing":
        return t("quiet.forges.status.missing", { tool })
      case "failed":
        return t("quiet.forges.status.failed")
      default:
        return t("quiet.forges.status.checking")
    }
  }

  return (
    <>
      <Tr quiet="hostRow" data-host={props.line.hostname}>
        <Td>
          <Mono tone="strong">{props.line.hostname}</Mono>
        </Td>
        <Td>
          <Inline gap={2} align="baseline">
            <Text size="small">{siteOf(props.line.forge)}</Text>
            <Show when={props.line.builtin}>
              <Text size="small" tone="muted">
                {t("quiet.forges.builtin")}
              </Text>
            </Show>
          </Inline>
        </Td>
        <Td>
          <Badge dot tone={statusTone(props.line.status)} quiet="hostStatus">
            {status()}
          </Badge>
        </Td>
        <Td end>
          <Inline gap={2} justify="end">
            <Button
              size="sm"
              loading={props.line.status === "checking"}
              aria-label={t("quiet.forges.check.label", { host: props.line.hostname })}
              onClick={() => props.actions.check(props.line)}
            >
              {t("quiet.forges.check")}
            </Button>
            <Show when={!props.line.builtin}>
              <Button
                size="sm"
                variant="danger"
                disabled={props.busy}
                aria-label={t("quiet.forges.remove.label", { host: props.line.hostname })}
                onClick={() => props.actions.remove(props.line.hostname)}
              >
                {t("quiet.forges.remove")}
              </Button>
            </Show>
          </Inline>
        </Td>
      </Tr>
      <Show when={hint()}>
        <Tr wrap quiet="hostHint" data-host={props.line.hostname}>
          <Td colspan={4}>
            <Switch>
              <Match when={login()}>{(found) => <LoginHint hint={found()} />}</Match>
              <Match when={install()}>{(found) => <InstallHint hint={found()} />}</Match>
              <Match when={failed()}>{(found) => <FailedHint hint={found()} />}</Match>
            </Switch>
          </Td>
        </Tr>
      </Show>
    </>
  )
}

function LoginHint(props: { hint: Extract<ForgeHint, { type: "login" }> }) {
  const t = useLanguage().t

  return (
    <Stack gap={1}>
      <Text size="small" tone="muted">
        {t("quiet.forges.hint.signedOut", { tool: props.hint.tool })}
      </Text>
      <Show when={props.hint.command}>{(command) => <Mono>{command()}</Mono>}</Show>
    </Stack>
  )
}

function InstallHint(props: { hint: Extract<ForgeHint, { type: "install" }> }) {
  const t = useLanguage().t

  return (
    <Stack gap={1}>
      <Text size="small" tone="muted">
        {t("quiet.forges.hint.missing", { tool: props.hint.tool })}
      </Text>
      <Mono>{props.hint.command}</Mono>
      <Text size="small" tone="muted">
        {t("quiet.forges.hint.installPage")} <Mono tone="muted">{props.hint.page}</Mono>
      </Text>
    </Stack>
  )
}

function FailedHint(props: { hint: Extract<ForgeHint, { type: "failed" }> }) {
  const t = useLanguage().t

  return (
    <Text size="small" tone="danger" role="alert">
      {t("quiet.forges.hint.failed", { reason: props.hint.message })}
    </Text>
  )
}

function AddForm(props: { busy: boolean; error: string | undefined; actions: ForgesActions }) {
  const t = useLanguage().t
  const [host, setHost] = createSignal("")
  const [forge, setForge] = createSignal<Forge>(MollyForges.FALLBACK)

  // A forge whose tool cannot sign in on a host with a port (GitHub's) has the form refuse one before anything is sent.
  const portError = () => (portRefused(host().trim(), forge()) ? t("quiet.forges.error.port", { site: siteOf(forge()) }) : undefined)

  const submit = async () => {
    if (!hostReady(host()) || portError() || props.busy) return

    if (await props.actions.add(host().trim(), forge())) setHost("")
  }

  return (
    <form onSubmit={(event) => (event.preventDefault(), void submit())}>
      <Card width="form">
        <TextField
          labelled
          width="fill"
          mono
          quiet="hostInput"
          label={t("quiet.forges.add.host.label")}
          help={t("quiet.forges.add.host.help")}
          error={portError()}
          value={host()}
          onInput={setHost}
        />
        <Field label={t("quiet.forges.add.type.label")}>
          {/* In a row, so the switch keeps its own width instead of stretching to the field's. */}
          <Inline>
            <Segmented
              label={t("quiet.forges.add.type.label")}
              items={FORGES.map((value) => ({ value, label: siteOf(value) }))}
              value={forge()}
              onChange={setForge}
            />
          </Inline>
        </Field>
        <Inline gap={2}>
          <Button type="submit" variant="primary" disabled={!hostReady(host()) || portError() !== undefined} loading={props.busy}>
            {t("quiet.forges.add.button")}
          </Button>
        </Inline>
        <Show when={props.error}>
          {(message) => (
            <Notice tone="danger" quiet="addError">
              {message()}
            </Notice>
          )}
        </Show>
      </Card>
    </form>
  )
}

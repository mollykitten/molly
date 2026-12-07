import { createSignal, For, Index, Show } from "solid-js"
import type { MollyExtensions } from "@opencode/schema/molly-extensions"
import { useLanguage } from "@/runtime/i18n/language"
import { WarningIcon } from "@molly/quiet-kit/icons"
import { openClaudeImport } from "../claude-import/open"
import { formatDay } from "../claude-import/format"
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Footnote,
  Inline,
  LinkButton,
  List,
  ListItem,
  Mono,
  Notice,
  Section,
  SecretField,
  Segmented,
  Select,
  SettingsPage,
  Stack,
  Table,
  Td,
  Text,
  TextField,
  Th,
  Toggle,
} from "@molly/quiet-kit"
import {
  formReady,
  canApprove,
  heldRows,
  integrityOf,
  partLabel,
  pluginGroups,
  serverInput,
  skillGroups,
  type McpLine,
  type PairRow,
  type PluginLine,
  type ServerForm,
} from "./extensions-view"
import "./extensions.css"

/** Past this many skills the list gets a filter. */
const FILTER_FROM = 10

export type ExtensionsActions = {
  /** Adds or replaces one of the user's servers. Resolves true when the server accepted it. */
  saveServer: (name: string, server: MollyExtensions.McpInput) => Promise<boolean>
  removeServer: (name: string) => void
  setServerEnabled: (name: string, enabled: boolean) => void
  restartServer: (name: string) => void
  signIn: (name: string) => void
  /** Approves the project's servers as shown; `hash` is the one the answer carried. */
  approveProject: (hash: string) => void
  /** Moves a damaged file of yours aside so the page can write again. */
  startOver: (file: "servers" | "disabled") => void
  setPluginEnabled: (id: string, enabled: boolean) => void
  setSkillEnabled: (id: string, enabled: boolean) => void
  /** Reads what differs between an extension now and the content that was approved; the answer is `review`. */
  reviewIntegrity: (kind: MollyExtensions.IntegrityKind, id: string) => void
  closeReview: () => void
  /** Approves the extension as the card showed it (the card's digest goes back with the call). */
  approveIntegrity: (shown: MollyExtensions.IntegrityReview) => void
  setProject: (key: string) => void
  openFile: (file: string) => void
  clearError: () => void
}

export type ExtensionsProps = {
  directory: string
  projects: readonly { key: string; name: string }[]
  project: string
  mcp: readonly McpLine[]
  approval: MollyExtensions.Approval
  /** Files of yours the page could not read whole. */
  problems: readonly MollyExtensions.Problem[]
  plugins: readonly PluginLine[]
  skills: readonly MollyExtensions.SkillRow[]
  /** Every skill, agent and server of yours against the content you approved. */
  integrity: readonly MollyExtensions.IntegrityRow[]
  /** The extension being reviewed, when the user opened one. */
  review: MollyExtensions.IntegrityReview | undefined
  /** What a call is working on (`mcp:<name>`, `plugin:<id>`, `skill:<id>`, `approval`, `integrity:<kind>:<id>`); one call at a time. */
  busy: string | undefined
  error: { id: string; message: string } | undefined
  canOpen: boolean
  actions: ExtensionsActions
}

/** The message of a call that failed, announced as an alert. */
function ErrorNotice(props: { message: string | undefined; quiet?: string }) {
  return (
    <Show when={props.message}>
      {(message) => (
        <Notice tone="danger" quiet={props.quiet}>
          {message()}
        </Notice>
      )}
    </Show>
  )
}

/**
 * Settings, Extensions: the MCP servers the agents can call, the plugins that run in the server, and the skills they can
 * load. Each says where it comes from. A project's own MCP servers wait for the user's approval here; nothing else can
 * approve them.
 */
export function QuietExtensions(props: ExtensionsProps) {
  const t = useLanguage().t

  return (
    <SettingsPage
      page="extensions"
      title={t("quiet.extensions.title")}
      description={t("quiet.extensions.description")}
      actions={
        <Button quiet="importFromClaudeCode" onClick={openClaudeImport}>
          {t("quiet.claudeImport.title")}
        </Button>
      }
    >
      <Show when={props.projects.length > 1}>
        <Inline gap={2} quiet="extensionsProject">
          <Text size="small" tone="muted">
            {t("quiet.extensions.project")}
          </Text>
          <Select
            label={t("quiet.extensions.project")}
            items={props.projects.map((item) => ({ value: item.key, label: item.name }))}
            value={props.project}
            onChange={props.actions.setProject}
            action="extensions-project"
          />
        </Inline>
      </Show>

      <Problems {...props} />
      <IntegritySection {...props} />
      <McpSection {...props} />
      <PluginsSection {...props} />
      <SkillsSection {...props} />
    </SettingsPage>
  )
}

// --- files that could not be read ---------------------------------------------------------------------------------

function Problems(props: ExtensionsProps) {
  const t = useLanguage().t

  return (
    <Show when={props.problems.length > 0}>
      <Section quiet="storeProblems">
        <For each={props.problems}>
          {(problem) => (
            <Inline gap={3} wrap align="baseline" role="alert" data-file={problem.file} data-damaged={problem.damaged ? "" : undefined}>
              <Text size="small" tone="warn">
                {problem.message}
              </Text>
              <Show when={problem.damaged}>
                <Text size="small" tone="muted">
                  {t("quiet.extensions.problem.damaged")}
                </Text>
                <Button
                  size="sm"
                  variant="ghost"
                  data-action="store-start-over"
                  disabled={props.busy !== undefined}
                  onClick={() => props.actions.startOver(problem.file)}
                >
                  {t("quiet.extensions.problem.startOver")}
                </Button>
              </Show>
            </Inline>
          )}
        </For>
        <ErrorNotice message={props.error?.id.startsWith("store:") ? props.error.message : undefined} />
      </Section>
    </Show>
  )
}

// --- extensions that differ from what was approved ---------------------------------------------------------------------

function IntegritySection(props: ExtensionsProps) {
  const t = useLanguage().t
  const held = () => heldRows(props.integrity)

  return (
    <Show when={held().length > 0}>
      <Section quiet="integritySection" gap={3} title={t("quiet.extensions.integrity.title")} description={t("quiet.extensions.integrity.description")}>
        <Stack quiet="integrityHeld">
          <Card width="form" tone="warn">
            <List label={t("quiet.extensions.integrity.title")}>
              <For each={held()}>
                {(row) => {
                  const open = () => props.review?.kind === row.kind && props.review.id === row.id

                  return (
                    <ListItem
                      quiet="integrityRow"
                      data-kind={row.kind}
                      data-id={row.id}
                      data-state={row.state}
                      data-reason={row.reason}
                      title={<Mono>{row.id}</Mono>}
                      meta={
                        <Badge tone="warn" quiet="integrityState">
                          {t(`quiet.extensions.integrity.state.${row.state}`)}
                        </Badge>
                      }
                      description={
                        <Stack gap={1}>
                          <Text size="small" tone="muted">
                            {t(`quiet.extensions.integrity.kind.${row.kind}`)}
                            <Show when={canApprove(row.reason)}>
                              {" "}
                              · {t("quiet.extensions.integrity.digest")} <Mono>{row.digest}</Mono>
                            </Show>
                          </Text>
                          <Show when={row.reason}>
                            {(reason) => (
                              <Text size="small" tone="muted" quiet="integrityReason" data-reason={reason()}>
                                {t(`quiet.extensions.integrity.reason.${reason()}`)}
                              </Text>
                            )}
                          </Show>
                        </Stack>
                      }
                      actions={
                        <Show when={!open() && canApprove(row.reason)}>
                          <Button
                            size="sm"
                            variant="ghost"
                            data-action="integrity-review"
                            disabled={props.busy !== undefined}
                            onClick={() => props.actions.reviewIntegrity(row.kind, row.id)}
                          >
                            {t("quiet.extensions.integrity.review")}
                          </Button>
                        </Show>
                      }
                    >
                      <Show when={open() ? props.review : undefined}>{(review) => <IntegrityReviewCard {...props} review={review()} />}</Show>
                      <ErrorNotice message={props.error?.id === `integrity:${row.kind}:${row.id}` ? props.error.message : undefined} />
                    </ListItem>
                  )
                }}
              </For>
            </List>
          </Card>
        </Stack>
      </Section>
    </Show>
  )
}

/** One part of a changed extension, in words: a file by its path, a server's command, address or variable by its name. */
function PartName(props: { kind: MollyExtensions.IntegrityKind; part: string }) {
  const t = useLanguage().t
  const label = () => partLabel(props.kind, props.part)

  return (
    <Show when={label()} keyed>
      {(current) =>
        "file" in current ? (
          <Mono>{current.file}</Mono>
        ) : "name" in current ? (
          <Text size="small">{t(`quiet.extensions.integrity.part.${current.key}`, { name: current.name })}</Text>
        ) : (
          <Text size="small">{t(`quiet.extensions.integrity.part.${current.key}`)}</Text>
        )
      }
    </Show>
  )
}

function IntegrityReviewCard(props: ExtensionsProps & { review: MollyExtensions.IntegrityReview }) {
  const t = useLanguage().t
  const short = (digest: string) => digest.replace(/^sha256:/, "").slice(0, 12)

  return (
    <Stack gap={3} quiet="integrityReview" data-kind={props.review.kind} data-id={props.review.id}>
      <Show when={props.review.reason}>
        {(reason) => (
          <Text size="small" tone="muted" quiet="integrityReason" data-reason={reason()}>
            {t(`quiet.extensions.integrity.reason.${reason()}`)}
          </Text>
        )}
      </Show>
      <Inline gap={4} wrap align="baseline">
        <Text size="small" tone="muted">
          {t("quiet.extensions.integrity.approvedVersion")}{" "}
          <Show when={props.review.approvedDigest} fallback={t("quiet.extensions.integrity.never")}>
            {(digest) => <Mono>{digest()}</Mono>}
          </Show>
        </Text>
        <Text size="small" tone="muted">
          {t("quiet.extensions.integrity.now")} <Mono>{short(props.review.digest)}</Mono>
        </Text>
      </Inline>
      <Show when={props.review.target}>
        {(target) => (
          <Text size="small" as="div">
            <Text size="small" tone="muted">
              {props.review.kind === "mcp" ? t("quiet.extensions.mcp.command") : ""}
            </Text>{" "}
            <Mono>{target()}</Mono>
          </Text>
        )}
      </Show>
      <Show
        when={props.review.changes.length > 0}
        fallback={
          <Show
            when={props.review.reason === "keyChanged"}
            fallback={<Text size="small" tone="muted">{t("quiet.extensions.integrity.nothing")}</Text>}
          >
            <Text size="small" tone="warn" quiet="integrityNoCompare">
              {t("quiet.extensions.integrity.noCompare")}
            </Text>
          </Show>
        }
      >
        <Stack gap={1}>
          <Text size="small" tone="muted">
            {t("quiet.extensions.integrity.changes")}
          </Text>
          <List label={t("quiet.extensions.integrity.changes")}>
            <For each={props.review.changes}>
              {(change) => (
                <ListItem
                  quiet="integrityChange"
                  data-part={change.part}
                  data-change={change.change}
                  title={<PartName kind={props.review.kind} part={change.part} />}
                  meta={
                    <Text size="small" tone={change.change === "removed" ? "warn" : "muted"}>
                      {t(`quiet.extensions.integrity.change.${change.change}`)}
                    </Text>
                  }
                />
              )}
            </For>
          </List>
        </Stack>
      </Show>
      <Show when={props.review.kind === "mcp"}>
        <Text size="small" tone="muted">
          {t("quiet.extensions.integrity.valuesNote")}
        </Text>
      </Show>
      <Inline gap={2}>
        <Show when={canApprove(props.review.reason)}>
          <Button variant="primary" data-action="integrity-approve" disabled={props.busy !== undefined} onClick={() => props.actions.approveIntegrity(props.review)}>
            {t("quiet.extensions.integrity.approve")}
          </Button>
        </Show>
        <Button variant="ghost" data-action="integrity-close" onClick={props.actions.closeReview}>
          {t("quiet.extensions.integrity.close")}
        </Button>
      </Inline>
    </Stack>
  )
}

// --- MCP ------------------------------------------------------------------------------------------------------------

type StateTone = "ok" | "muted" | "warn" | "danger"

const STATE_TONE: Record<MollyExtensions.McpState, StateTone> = {
  connected: "ok",
  pending: "muted",
  disabled: "muted",
  failed: "danger",
  needs_auth: "warn",
  waiting: "warn",
}

function McpSection(props: ExtensionsProps) {
  const t = useLanguage().t
  const [adding, setAdding] = createSignal(false)
  const [opened, setOpened] = createSignal<string>()
  const [removing, setRemoving] = createSignal<string>()
  const waiting = () => props.approval.state === "unapproved" || props.approval.state === "changed"

  return (
    <Section
      quiet="mcpSection"
      gap={3}
      title={t("quiet.extensions.mcp.title")}
      description={t("quiet.extensions.mcp.description")}
      aside={
        <LinkButton data-action="mcp-add" onClick={() => setAdding(!adding())}>
          {t("quiet.extensions.mcp.add")}
        </LinkButton>
      }
    >
      <Show when={waiting() && props.approval.hash}>
        {(hash) => (
          <Stack quiet="mcpApproval" data-state={props.approval.state}>
            <Card width="form" tone="warn">
              <Notice tone="warning" icon={<WarningIcon size={14} />}>
                {props.approval.state === "changed"
                  ? t("quiet.extensions.approval.changed", { files: props.approval.files.join(", ") })
                  : t("quiet.extensions.approval.unapproved", { files: props.approval.files.join(", ") })}
              </Notice>
              <List label={t("quiet.extensions.approval.servers")}>
                <For each={props.approval.servers}>
                  {(server) => (
                    <ListItem quiet="approvalServer" data-server={server.name} title={server.name} description={<Mono>{server.target}</Mono>}>
                      <Show when={server.envNames.length > 0}>
                        <Text size="small" tone="muted">
                          {t("quiet.extensions.mcp.env")}: <Mono>{server.envNames.join(", ")}</Mono>
                        </Text>
                      </Show>
                      <Show when={server.headerNames.length > 0}>
                        <Text size="small" tone="muted">
                          {t("quiet.extensions.mcp.headers")}: <Mono>{server.headerNames.join(", ")}</Mono>
                        </Text>
                      </Show>
                      <Show when={server.replaces}>
                        {(replaced) => (
                          <Text size="small" tone="warn">
                            {t("quiet.extensions.approval.replaces", { source: replaced() })}
                          </Text>
                        )}
                      </Show>
                    </ListItem>
                  )}
                </For>
              </List>
              <Inline>
                <Button variant="primary" data-action="mcp-approve" disabled={props.busy !== undefined} onClick={() => props.actions.approveProject(hash())}>
                  {t("quiet.extensions.approval.approve")}
                </Button>
              </Inline>
              <ErrorNotice message={props.error?.id === "approval" ? props.error.message : undefined} />
            </Card>
          </Stack>
        )}
      </Show>

      <Show when={adding()}>
        <AddServer
          busy={props.busy}
          error={props.error?.id.startsWith("mcp:") ? props.error.message : undefined}
          onSave={props.actions.saveServer}
          onClose={() => {
            setAdding(false)
            props.actions.clearError()
          }}
        />
      </Show>

      <Show when={props.mcp.length > 0} fallback={<EmptyState>{t("quiet.extensions.mcp.empty")}</EmptyState>}>
        <Table fill roomy quiet="mcpTable">
          <colgroup data-kind="mcp">
            <col />
            <col />
            <col />
            <col />
            <col />
          </colgroup>
          <thead>
            <tr>
              <Th>{t("quiet.extensions.mcp.server")}</Th>
              <Th>{t("quiet.extensions.status")}</Th>
              <Th end>{t("quiet.extensions.mcp.tools")}</Th>
              <Th>{t("quiet.extensions.source")}</Th>
              <Th end>
                <span class="ext-sr">{t("quiet.extensions.change")}</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            <For each={props.mcp}>
              {(line) => (
                <>
                  <tr data-quiet="mcpRow" data-server={line.name} data-state={line.state}>
                    <Td tone="strong">
                      <LinkButton
                        class="ext-clip"
                        aria-expanded={opened() === line.name}
                        data-action="mcp-details"
                        onClick={() => setOpened(opened() === line.name ? undefined : line.name)}
                      >
                        {line.name}
                      </LinkButton>
                    </Td>
                    <Td>
                      <Text size="small" tone={STATE_TONE[line.state]}>
                        {t(`quiet.extensions.state.${line.state}`)}
                      </Text>
                    </Td>
                    <Td end>{line.state === "connected" ? line.toolCount : "–"}</Td>
                    <Td tone="muted">
                      <Mono as="div" clip>
                        {sourceLabel(line, t)}
                      </Mono>
                    </Td>
                    <Td end>
                      <Inline gap={2} justify="end">
                        <Show when={line.canSignIn}>
                          <Button size="sm" variant="ghost" data-action="mcp-sign-in" onClick={() => props.actions.signIn(line.name)}>
                            {t("quiet.extensions.mcp.signIn")}
                          </Button>
                        </Show>
                        <Show when={line.canRestart}>
                          <Button
                            size="sm"
                            variant="ghost"
                            data-action="mcp-restart"
                            disabled={props.busy !== undefined}
                            onClick={() => props.actions.restartServer(line.name)}
                          >
                            {t("quiet.extensions.mcp.restart")}
                          </Button>
                        </Show>
                        <Show when={line.editable}>
                          <Show
                            when={removing() === line.name}
                            fallback={
                              <Button size="sm" variant="ghost" data-action="mcp-remove" onClick={() => setRemoving(line.name)}>
                                {t("quiet.extensions.mcp.remove")}
                              </Button>
                            }
                          >
                            <Inline gap={1} role="group" aria-label={t("quiet.extensions.mcp.removeAsk", { name: line.name })}>
                              <Button
                                size="sm"
                                variant="danger"
                                data-action="mcp-remove-confirm"
                                onClick={() => {
                                  setRemoving(undefined)
                                  props.actions.removeServer(line.name)
                                }}
                              >
                                {t("quiet.extensions.mcp.removeConfirm")}
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setRemoving(undefined)}>
                                {t("quiet.extensions.cancel")}
                              </Button>
                            </Inline>
                          </Show>
                        </Show>
                        <Show when={line.state !== "waiting"}>
                          <Toggle
                            label={t("quiet.extensions.mcp.switch", { name: line.name })}
                            checked={line.enabled}
                            disabled={props.busy !== undefined}
                            quiet="mcpSwitch"
                            onChange={(on) => props.actions.setServerEnabled(line.name, on)}
                          />
                        </Show>
                      </Inline>
                    </Td>
                  </tr>
                  <Show when={opened() === line.name}>
                    <tr data-quiet="mcpDetails" data-server={line.name}>
                      <Td colspan={5} quiet="mcpDetailsCell">
                        <McpDetails line={line} integrity={integrityOf(props.integrity, "mcp", line.name)} error={props.error?.id === `mcp:${line.name}` ? props.error.message : undefined} />
                      </Td>
                    </tr>
                  </Show>
                </>
              )}
            </For>
          </tbody>
        </Table>
      </Show>
    </Section>
  )
}

function sourceLabel(line: McpLine, t: ReturnType<typeof useLanguage>["t"]) {
  if (line.scope === "runtime") return t("quiet.extensions.source.runtime")

  return line.source ?? t(`quiet.extensions.scope.${line.scope}`)
}

function targetLabel(line: McpLine, t: ReturnType<typeof useLanguage>["t"]) {
  if (line.transport === "stdio") return t("quiet.extensions.mcp.command")

  if (line.transport === "http") return t("quiet.extensions.mcp.address")

  return t("quiet.extensions.mcp.unknownTarget")
}

/** The digest of what is loaded, and when and how it was approved. */
function DigestLine(props: { row: MollyExtensions.IntegrityRow }) {
  const t = useLanguage().t

  return (
    <Text size="small" as="div" quiet="digestLine" data-state={props.row.state}>
      <Text size="small" tone="muted">
        {t("quiet.extensions.integrity.digest")}
      </Text>{" "}
      <Mono>{props.row.digest}</Mono>
      <Show when={props.row.state === "approved" && props.row.approvedAt !== undefined && props.row.how}>
        {(how) => (
          <Text size="small" tone="muted">
            {" · "}
            {t("quiet.extensions.integrity.approvedOn", {
              date: formatDay(props.row.approvedAt!),
              how: t(`quiet.extensions.integrity.how.${how()}`),
            })}
          </Text>
        )}
      </Show>
    </Text>
  )
}

function McpDetails(props: { line: McpLine; integrity: MollyExtensions.IntegrityRow | undefined; error: string | undefined }) {
  const language = useLanguage()
  const t = language.t
  const held = () => props.integrity !== undefined && props.integrity.state !== "approved"

  return (
    <Stack gap={2}>
      <Show when={props.line.title}>
        <Text size="small" tone="muted" as="div">
          {props.line.title}
        </Text>
      </Show>
      <Text size="small" as="div">
        <Text size="small" tone="muted">
          {targetLabel(props.line, t)}
        </Text>{" "}
        <Mono>{props.line.target || "–"}</Mono>
        <Show when={(props.line.hiddenValues ?? 0) > 0}>
          {" "}
          <Text size="small" tone="muted" quiet="hiddenValues">
            {language.plural("quiet.extensions.mcp.hiddenValues", props.line.hiddenValues ?? 0)}
          </Text>
        </Show>
      </Text>
      <Show when={props.line.envNames.length > 0}>
        <Text size="small" as="div">
          <Text size="small" tone="muted">
            {t("quiet.extensions.mcp.env")}
          </Text>{" "}
          <Mono>{props.line.envNames.join(", ")}</Mono>
        </Text>
      </Show>
      <Show when={props.line.headerNames.length > 0}>
        <Text size="small" as="div">
          <Text size="small" tone="muted">
            {t("quiet.extensions.mcp.headers")}
          </Text>{" "}
          <Mono>{props.line.headerNames.join(", ")}</Mono>
        </Text>
      </Show>
      <Show when={props.line.state === "waiting"}>
        <Text size="small" tone="warn" as="div">
          {held() ? t("quiet.extensions.mcp.heldNote") : t("quiet.extensions.mcp.waitingNote")}
        </Text>
      </Show>
      <Show when={props.integrity}>{(row) => <DigestLine row={row()} />}</Show>
      <Show when={!props.line.editable && props.line.scope !== "runtime"}>
        <Text size="small" tone="muted" as="div">
          {t("quiet.extensions.mcp.byHand", { file: props.line.source ?? "" })}
        </Text>
      </Show>
      <ErrorNotice message={props.line.error} quiet="mcpError" />
      <ErrorNotice message={props.error} />
      <Show when={props.line.state === "connected"}>
        <Show
          when={props.line.tools.length > 0}
          fallback={
            <Text size="small" tone="muted" as="div">
              {t("quiet.extensions.mcp.noTools")}
            </Text>
          }
        >
          <Show when={props.line.toolTotal > props.line.tools.length}>
            <Text size="small" tone="muted" as="div">
              {t("quiet.extensions.mcp.toolsShown", { shown: props.line.tools.length, total: props.line.toolTotal })}
            </Text>
          </Show>
          <Stack gap={1} class="ext-tools" role="list" aria-label={t("quiet.extensions.mcp.tools")}>
            <For each={props.line.tools}>
              {(tool) => (
                <Text size="small" as="div" role="listitem">
                  <Mono>{tool.name}</Mono>
                  <Show when={tool.description}>
                    <Text size="small" tone="muted">
                      {" "}
                      {tool.description}
                    </Text>
                  </Show>
                </Text>
              )}
            </For>
          </Stack>
        </Show>
      </Show>
    </Stack>
  )
}

function emptyForm(type: ServerForm["type"]): ServerForm {
  return type === "stdio"
    ? { type, name: "", command: "", args: "", env: [] }
    : { type, name: "", url: "", headers: [] }
}

/**
 * The form that adds a server. The values of a header or an environment variable are typed into password fields and go
 * from here to the call; they are not kept after Save or Cancel, and nothing reads them back.
 */
function AddServer(props: {
  busy: string | undefined
  error: string | undefined
  onSave: (name: string, server: MollyExtensions.McpInput) => Promise<boolean>
  onClose: () => void
}) {
  const language = useLanguage()
  const t = language.t
  const [form, setForm] = createSignal<ServerForm>(emptyForm("stdio"))
  // SAFETY: a field is patched only by the input that belongs to the form's current kind (name, command, args or url), so the
  // result is still a whole form of that kind.
  const patch = (fields: Record<string, string>) => setForm((current) => ({ ...current, ...fields }) as ServerForm)

  const stdio = () => {
    const current = form()

    return current.type === "stdio" ? current : undefined
  }

  const http = () => {
    const current = form()

    return current.type === "http" ? current : undefined
  }

  const rows = () => {
    const current = form()

    return current.type === "stdio" ? current.env : current.headers
  }

  const setRows = (next: readonly PairRow[]) => setForm((current) => (current.type === "stdio" ? { ...current, env: next } : { ...current, headers: next }))

  const setRow = (index: number, fields: Partial<PairRow>) => setRows(rows().map((item, at) => (at === index ? { ...item, ...fields } : item)))

  const save = async () => {
    const current = form()

    if (!formReady(current) || props.busy) return

    if (await props.onSave(current.name.trim(), serverInput(current))) props.onClose()
  }

  return (
    <form
      data-quiet="mcpAddForm"
      autocomplete="off"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.preventDefault()
        event.stopPropagation()
        props.onClose()
      }}
    >
      <Card width="form">
        <TextField
          labelled
          id="mcp-name"
          data-field="name"
          label={t("quiet.extensions.form.name")}
          width="fill"
          value={form().name}
          onInput={(value) => patch({ name: value })}
        />

        <Inline>
          <Segmented
            quiet="mcpType"
            label={t("quiet.extensions.form.type")}
            value={form().type}
            items={[
              { value: "stdio", label: t("quiet.extensions.form.stdio") },
              { value: "http", label: t("quiet.extensions.form.http") },
            ]}
            onChange={(type) => setForm({ ...emptyForm(type), name: form().name })}
          />
        </Inline>

        <Show
          when={stdio()}
          fallback={
            <Show when={http()}>
              {(current) => (
                <TextField
                  labelled
                  id="mcp-url"
                  data-field="url"
                  label={t("quiet.extensions.form.url")}
                  width="fill"
                  placeholder="https://"
                  value={current().url}
                  onInput={(value) => patch({ url: value })}
                />
              )}
            </Show>
          }
        >
          {(current) => (
            <>
              <TextField
                labelled
                id="mcp-command"
                data-field="command"
                label={t("quiet.extensions.form.command")}
                width="fill"
                placeholder="npx"
                value={current().command}
                onInput={(value) => patch({ command: value })}
              />
              <TextField
                labelled
                id="mcp-args"
                data-field="args"
                label={t("quiet.extensions.form.args")}
                help={t("quiet.extensions.form.argsNote")}
                width="fill"
                placeholder="-y @modelcontextprotocol/server-filesystem ."
                value={current().args}
                onInput={(value) => patch({ args: value })}
              />
            </>
          )}
        </Show>

        <Field label={form().type === "stdio" ? t("quiet.extensions.form.env") : t("quiet.extensions.form.headers")} help={t("quiet.extensions.form.secretNote")}>
          <Stack gap={2}>
            <Index each={rows()}>
              {(row, index) => (
                <div class="ext-pair">
                  <TextField
                    label={t("quiet.extensions.form.pairName")}
                    width="fill"
                    value={row().key}
                    onInput={(value) => setRow(index, { key: value })}
                  />
                  <SecretField
                    label={t("quiet.extensions.form.pairValue")}
                    showLabel={t("server.menu.show")}
                    hideLabel={t("server.menu.hide")}
                    width="fill"
                    value={row().value}
                    onInput={(value) => setRow(index, { value })}
                  />
                  <Button size="sm" variant="ghost" aria-label={t("quiet.extensions.form.pairRemove")} onClick={() => setRows(rows().filter((_, at) => at !== index))}>
                    ×
                  </Button>
                </div>
              )}
            </Index>
            <Inline>
              <LinkButton onClick={() => setRows([...rows(), { key: "", value: "" }])}>
                {form().type === "stdio" ? t("quiet.extensions.form.addEnv") : t("quiet.extensions.form.addHeader")}
              </LinkButton>
            </Inline>
          </Stack>
        </Field>

        <ErrorNotice message={props.error} />

        <Inline gap={2}>
          <Button type="submit" variant="primary" data-action="mcp-save" disabled={!formReady(form()) || props.busy !== undefined}>
            {t("quiet.extensions.form.save")}
          </Button>
          <Button variant="ghost" onClick={props.onClose}>
            {t("quiet.extensions.cancel")}
          </Button>
        </Inline>
      </Card>
    </form>
  )
}

// --- plugins --------------------------------------------------------------------------------------------------------

function PluginsSection(props: ExtensionsProps) {
  const t = useLanguage().t
  const [builtin, setBuiltin] = createSignal(false)
  const groups = () => pluginGroups(props.plugins)

  return (
    <Section quiet="pluginsSection" title={t("quiet.extensions.plugins.title")} description={t("quiet.extensions.plugins.description")}>
      <Show when={props.plugins.length > 0} fallback={<EmptyState>{t("quiet.extensions.plugins.empty")}</EmptyState>}>
        <Show when={groups().shown.length > 0} fallback={<EmptyState>{t("quiet.extensions.plugins.onlyBuiltin")}</EmptyState>}>
          <PluginTable lines={groups().shown} {...props} />
        </Show>
        <Show when={groups().builtin.length > 0}>
          <Footnote quiet="builtinToggle">
            <LinkButton onClick={() => setBuiltin(!builtin())}>
              {builtin()
                ? t("quiet.extensions.plugins.hideBuiltin")
                : t("quiet.extensions.plugins.showBuiltin", { count: groups().builtin.length })}
            </LinkButton>
          </Footnote>
          <Show when={builtin()}>
            <PluginTable lines={groups().builtin} {...props} />
          </Show>
        </Show>
        <Footnote>{t("quiet.extensions.plugins.restart")}</Footnote>
        <ErrorNotice message={props.error?.id.startsWith("plugin:") ? props.error.message : undefined} />
      </Show>
    </Section>
  )
}

function pluginTone(state: PluginLine["state"]): StateTone {
  if (state === "active") return "ok"

  if (state === "failed") return "danger"

  return "muted"
}

function PluginTable(props: ExtensionsProps & { lines: readonly PluginLine[] }) {
  const t = useLanguage().t

  return (
    <Table fill roomy quiet="pluginsTable">
      <colgroup data-kind="plugins">
        <col />
        <col />
        <col />
        <col />
      </colgroup>
      <thead>
        <tr>
          <Th>{t("quiet.extensions.plugins.plugin")}</Th>
          <Th>{t("quiet.extensions.source")}</Th>
          <Th>{t("quiet.extensions.status")}</Th>
          <Th end>
            <span class="ext-sr">{t("quiet.extensions.change")}</span>
          </Th>
        </tr>
      </thead>
      <tbody>
        <For each={props.lines}>
          {(line) => (
            <tr data-quiet="pluginRow" data-plugin={line.id} data-state={line.state}>
              <Td tone="strong">{line.id}</Td>
              <Td tone="muted">
                <Mono as="div" clip>
                  {line.target ?? t(`quiet.extensions.plugins.source.${line.source}`)}
                </Mono>
              </Td>
              <Td>
                <Text size="small" tone={pluginTone(line.state)}>
                  {t(`quiet.extensions.plugins.state.${line.state}`)}
                </Text>
                <Show when={line.error}>
                  <Text size="small" tone="danger" as="div" role="alert" class="ext-wrap">
                    {line.error}
                  </Text>
                </Show>
              </Td>
              <Td end>
                <Show
                  when={!line.locked}
                  fallback={
                    <Text size="small" tone="muted">
                      {t("quiet.extensions.plugins.locked")}
                    </Text>
                  }
                >
                  <Toggle
                    label={t("quiet.extensions.plugins.switch", { name: line.id })}
                    checked={line.state !== "off"}
                    disabled={props.busy !== undefined}
                    quiet="pluginSwitch"
                    onChange={(on) => props.actions.setPluginEnabled(line.id, on)}
                  />
                </Show>
              </Td>
            </tr>
          )}
        </For>
      </tbody>
    </Table>
  )
}

// --- skills ---------------------------------------------------------------------------------------------------------

function SkillsSection(props: ExtensionsProps) {
  const t = useLanguage().t
  const [query, setQuery] = createSignal("")
  const groups = () => skillGroups(props.skills, query())

  return (
    <Section
      quiet="skillsSection"
      title={t("quiet.extensions.skills.title")}
      description={t("quiet.extensions.skills.description")}
      aside={
        <Show when={props.skills.length > FILTER_FROM}>
          <TextField
            type="search"
            width="md"
            action="skills-filter"
            label={t("quiet.extensions.skills.filter")}
            placeholder={t("quiet.extensions.skills.filter")}
            value={query()}
            onInput={setQuery}
          />
        </Show>
      }
    >
      <Show when={props.skills.length > 0} fallback={<EmptyState>{t("quiet.extensions.skills.empty")}</EmptyState>}>
        <Show when={groups().length > 0} fallback={<EmptyState>{t("quiet.extensions.skills.none")}</EmptyState>}>
          <Stack gap={4}>
            <For each={groups()}>
              {(group) => (
                <Stack quiet="skillGroup" data-scope={group.scope}>
                  <Table fill roomy>
                    <colgroup data-kind="skills">
                      <col />
                      <col />
                      <col />
                      <col />
                    </colgroup>
                    <thead>
                      <tr>
                        <Th>{t(`quiet.extensions.skills.scope.${group.scope}`)}</Th>
                        <Th>{t("quiet.extensions.skills.path")}</Th>
                        <Th>{t("quiet.extensions.status")}</Th>
                        <Th end>
                          <span class="ext-sr">{t("quiet.extensions.change")}</span>
                        </Th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={group.skills}>
                        {(skill) => (
                          <tr data-quiet="skillRow" data-skill={skill.id} data-wins={skill.wins ? "" : "no"} data-enabled={skill.enabled ? "" : "no"}>
                            <Td tone="strong">
                              <Text as="div" tone="strong" size="small" clip>
                                {skill.name}
                              </Text>
                              <Show when={skill.description}>
                                <Text as="div" tone="muted" size="caption" clip>
                                  {skill.description}
                                </Text>
                              </Show>
                            </Td>
                            <Td tone="muted">
                              <Show when={skill.wins ? integrityOf(props.integrity, "skill", skill.id) : undefined}>
                                {(row) => (
                                  <Text as="div" tone="muted" size="caption" quiet="skillDigest" data-state={row().state}>
                                    {t("quiet.extensions.integrity.digest")} <Mono>{row().digest}</Mono>
                                  </Text>
                                )}
                              </Show>
                              <Show
                                when={skill.file && props.canOpen}
                                fallback={
                                  <Mono as="div" clip>
                                    {skill.path}
                                  </Mono>
                                }
                              >
                                <LinkButton
                                  class="ext-clip"
                                  data-action="skill-open"
                                  title={t("quiet.extensions.skills.open")}
                                  onClick={() => props.actions.openFile(skill.file!)}
                                >
                                  <Mono>{skill.path}</Mono>
                                </LinkButton>
                              </Show>
                            </Td>
                            <Td>
                              <Show
                                when={skill.wins}
                                fallback={
                                  <Text size="small" tone="muted" as="div" clip title={skill.shadowedBy}>
                                    {t("quiet.extensions.skills.shadowed", { path: skill.shadowedBy ?? "" })}
                                  </Text>
                                }
                              >
                                <Text size="small" tone={skill.enabled ? "ok" : "muted"}>
                                  {t(skill.enabled ? "quiet.extensions.skills.on" : "quiet.extensions.skills.off")}
                                </Text>
                              </Show>
                            </Td>
                            <Td end>
                              <Show when={skill.wins}>
                                <Toggle
                                  label={t("quiet.extensions.skills.switch", { name: skill.name })}
                                  checked={skill.enabled}
                                  disabled={props.busy !== undefined}
                                  quiet="skillSwitch"
                                  onChange={(on) => props.actions.setSkillEnabled(skill.id, on)}
                                />
                              </Show>
                            </Td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </Table>
                </Stack>
              )}
            </For>
          </Stack>
        </Show>
        <ErrorNotice message={props.error?.id.startsWith("skill:") ? props.error.message : undefined} />
      </Show>
    </Section>
  )
}

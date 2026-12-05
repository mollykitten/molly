import { createSignal, For, Index, Show } from "solid-js"
import type { MollyExtensions } from "@opencode/schema/molly-extensions"
import { useLanguage } from "@/runtime/i18n/language"
import { WarningIcon } from "../shell/icons"
import { openClaudeImport } from "../claude-import/open"
import {
  formReady,
  pluginGroups,
  serverInput,
  skillGroups,
  type McpLine,
  type PairRow,
  type PluginLine,
  type ServerForm,
} from "./extensions-view"
import { Dropdown, ErrorLine, LinkButton, Mono, Notice, SectionHead, Switch, Th } from "./parts"
import "./settings.css"
import "./models.css"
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
  /** What a call is working on (`mcp:<name>`, `plugin:<id>`, `skill:<id>`, `approval`); one call at a time. */
  busy: string | undefined
  error: { id: string; message: string } | undefined
  canOpen: boolean
  actions: ExtensionsActions
}

/**
 * Settings, Extensions: the MCP servers the agents can call, the plugins that run in the server, and the skills they can
 * load. Each says where it comes from. A project's own MCP servers wait for the user's approval here; nothing else can
 * approve them.
 */
export function QuietExtensions(props: ExtensionsProps) {
  const t = useLanguage().t

  return (
    <div class="qs-page" data-page="extensions">
      <div class="qs-bench-head">
        <div class="qs-intro" data-quiet="intro">
          <h1>{t("quiet.extensions.title")}</h1>
          <div>{t("quiet.extensions.description")}</div>
        </div>
        <div class="qs-bench-buttons" data-quiet="headerButtons">
          <button type="button" data-quiet="importFromClaudeCode" onClick={openClaudeImport}>
            {t("quiet.claudeImport.title")}
          </button>
        </div>
      </div>

      <Show when={props.projects.length > 1}>
        <div class="qs-ext-project" data-quiet="extensionsProject">
          <span class="qs-muted">{t("quiet.extensions.project")}</span>
          <Dropdown
            label={t("quiet.extensions.project")}
            items={props.projects.map((item) => ({ value: item.key, label: item.name }))}
            value={props.project}
            onChange={props.actions.setProject}
            action="extensions-project"
          />
        </div>
      </Show>

      <Problems {...props} />
      <McpSection {...props} />
      <PluginsSection {...props} />
      <SkillsSection {...props} />
    </div>
  )
}

// --- files that could not be read ---------------------------------------------------------------------------------

function Problems(props: ExtensionsProps) {
  const t = useLanguage().t

  return (
    <Show when={props.problems.length > 0}>
      <section class="qs-section" data-quiet="storeProblems">
        <For each={props.problems}>
          {(problem) => (
            <div class="qs-ext-problem" role="alert" data-file={problem.file} data-damaged={problem.damaged ? "" : undefined}>
              <span class="qs-warn">{problem.message}</span>
              <Show when={problem.damaged}>
                <span class="qs-muted">{t("quiet.extensions.problem.damaged")}</span>
                <button
                  type="button"
                  class="qs-cell-button"
                  data-action="store-start-over"
                  disabled={props.busy !== undefined}
                  onClick={() => props.actions.startOver(problem.file)}
                >
                  {t("quiet.extensions.problem.startOver")}
                </button>
              </Show>
            </div>
          )}
        </For>
        <ErrorLine message={props.error?.id.startsWith("store:") ? props.error.message : undefined} />
      </section>
    </Show>
  )
}

// --- MCP ------------------------------------------------------------------------------------------------------------

const STATE_TONE: Record<MollyExtensions.McpState, "ok" | "muted" | "warn" | "del"> = {
  connected: "ok",
  pending: "muted",
  disabled: "muted",
  failed: "del",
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
    <section class="qs-section" data-quiet="mcpSection">
      <div class="qs-section-split">
        <SectionHead title={t("quiet.extensions.mcp.title")} hint={t("quiet.extensions.mcp.description")} />
        <LinkButton onClick={() => setAdding(!adding())}>
          <span data-action="mcp-add">{t("quiet.extensions.mcp.add")}</span>
        </LinkButton>
      </div>

      <Show when={waiting() && props.approval.hash}>
        {(hash) => (
          <div class="qs-ext-approval" data-quiet="mcpApproval" data-state={props.approval.state}>
            <Notice tone="warn" icon={<WarningIcon size={14} />}>
              {props.approval.state === "changed"
                ? t("quiet.extensions.approval.changed", { files: props.approval.files.join(", ") })
                : t("quiet.extensions.approval.unapproved", { files: props.approval.files.join(", ") })}
            </Notice>
            <ul class="qs-ext-approval-list" aria-label={t("quiet.extensions.approval.servers")}>
              <For each={props.approval.servers}>
                {(server) => (
                  <li data-quiet="approvalServer" data-server={server.name}>
                    <span class="qs-ext-approval-name">{server.name}</span>
                    <Mono>{server.target}</Mono>
                    <Show when={server.envNames.length > 0}>
                      <span class="qs-muted">
                        {t("quiet.extensions.mcp.env")}: <Mono small>{server.envNames.join(", ")}</Mono>
                      </span>
                    </Show>
                    <Show when={server.headerNames.length > 0}>
                      <span class="qs-muted">
                        {t("quiet.extensions.mcp.headers")}: <Mono small>{server.headerNames.join(", ")}</Mono>
                      </span>
                    </Show>
                    <Show when={server.replaces}>
                      {(replaced) => <span class="qs-warn">{t("quiet.extensions.approval.replaces", { source: replaced() })}</span>}
                    </Show>
                  </li>
                )}
              </For>
            </ul>
            <div>
              <button
                type="button"
                data-action="mcp-approve"
                disabled={props.busy !== undefined}
                onClick={() => props.actions.approveProject(hash())}
              >
                {t("quiet.extensions.approval.approve")}
              </button>
            </div>
            <ErrorLine message={props.error?.id === "approval" ? props.error.message : undefined} />
          </div>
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

      <Show when={props.mcp.length > 0} fallback={<div class="qs-empty">{t("quiet.extensions.mcp.empty")}</div>}>
        <div class="qs-table-wrap">
          <table class="qs-table qs-ext-table" data-kind="mcp" data-quiet="mcpTable" data-min="640" data-fill="">
            <colgroup>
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
                  <span class="qs-sr">{t("quiet.extensions.change")}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              <For each={props.mcp}>
                {(line) => (
                  <>
                    <tr data-quiet="mcpRow" data-server={line.name} data-state={line.state}>
                      <td data-strong="">
                        <button
                          type="button"
                          class="qs-cell-button qs-ext-name"
                          aria-expanded={opened() === line.name}
                          data-action="mcp-details"
                          onClick={() => setOpened(opened() === line.name ? undefined : line.name)}
                        >
                          {line.name}
                        </button>
                      </td>
                      <td data-tone={STATE_TONE[line.state] === "ok" ? "ok" : undefined}>
                        <span class="qs-ext-state" data-tone={STATE_TONE[line.state]}>
                          {t(`quiet.extensions.state.${line.state}`)}
                        </span>
                      </td>
                      <td data-end="">{line.state === "connected" ? line.toolCount : "–"}</td>
                      <td data-muted="">
                        <Mono small>{sourceLabel(line, t)}</Mono>
                      </td>
                      <td data-end="">
                        <span class="qs-ext-actions">
                          <Show when={line.canSignIn}>
                            <button type="button" class="qs-cell-button" data-action="mcp-sign-in" onClick={() => props.actions.signIn(line.name)}>
                              {t("quiet.extensions.mcp.signIn")}
                            </button>
                          </Show>
                          <Show when={line.canRestart}>
                            <button
                              type="button"
                              class="qs-cell-button"
                              data-action="mcp-restart"
                              disabled={props.busy !== undefined}
                              onClick={() => props.actions.restartServer(line.name)}
                            >
                              {t("quiet.extensions.mcp.restart")}
                            </button>
                          </Show>
                          <Show when={line.editable}>
                            <Show
                              when={removing() === line.name}
                              fallback={
                                <button
                                  type="button"
                                  class="qs-cell-button"
                                  data-action="mcp-remove"
                                  onClick={() => setRemoving(line.name)}
                                >
                                  {t("quiet.extensions.mcp.remove")}
                                </button>
                              }
                            >
                              <span class="qs-cell-edit" role="group" aria-label={t("quiet.extensions.mcp.removeAsk", { name: line.name })}>
                                <button
                                  type="button"
                                  data-danger=""
                                  data-action="mcp-remove-confirm"
                                  onClick={() => {
                                    setRemoving(undefined)
                                    props.actions.removeServer(line.name)
                                  }}
                                >
                                  {t("quiet.extensions.mcp.removeConfirm")}
                                </button>
                                <button type="button" onClick={() => setRemoving(undefined)}>
                                  {t("quiet.extensions.cancel")}
                                </button>
                              </span>
                            </Show>
                          </Show>
                          <Show when={line.state !== "waiting"}>
                            <Switch
                              label={t("quiet.extensions.mcp.switch", { name: line.name })}
                              checked={line.enabled}
                              disabled={props.busy !== undefined}
                              quiet="mcpSwitch"
                              onChange={(on) => props.actions.setServerEnabled(line.name, on)}
                            />
                          </Show>
                        </span>
                      </td>
                    </tr>
                    <Show when={opened() === line.name}>
                      <tr data-quiet="mcpDetails" data-server={line.name}>
                        <td colspan="5" class="qs-ext-details">
                          <McpDetails line={line} error={props.error?.id === `mcp:${line.name}` ? props.error.message : undefined} />
                        </td>
                      </tr>
                    </Show>
                  </>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
    </section>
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

function McpDetails(props: { line: McpLine; error: string | undefined }) {
  const language = useLanguage()
  const t = language.t

  return (
    <div class="qs-ext-detail">
      <Show when={props.line.title}>
        <div class="qs-muted">{props.line.title}</div>
      </Show>
      <div>
        <span class="qs-muted">{targetLabel(props.line, t)}</span> <Mono>{props.line.target || "–"}</Mono>
        <Show when={(props.line.hiddenValues ?? 0) > 0}>
          {" "}
          <span class="qs-muted" data-quiet="hiddenValues">
            {language.plural("quiet.extensions.mcp.hiddenValues", props.line.hiddenValues ?? 0)}
          </span>
        </Show>
      </div>
      <Show when={props.line.envNames.length > 0}>
        <div>
          <span class="qs-muted">{t("quiet.extensions.mcp.env")}</span> <Mono small>{props.line.envNames.join(", ")}</Mono>
        </div>
      </Show>
      <Show when={props.line.headerNames.length > 0}>
        <div>
          <span class="qs-muted">{t("quiet.extensions.mcp.headers")}</span> <Mono small>{props.line.headerNames.join(", ")}</Mono>
        </div>
      </Show>
      <Show when={props.line.state === "waiting"}>
        <div class="qs-warn">{t("quiet.extensions.mcp.waitingNote")}</div>
      </Show>
      <Show when={!props.line.editable && props.line.scope !== "runtime"}>
        <div class="qs-muted">{t("quiet.extensions.mcp.byHand", { file: props.line.source ?? "" })}</div>
      </Show>
      <Show when={props.line.error}>
        {(message) => (
          <div class="qs-error" role="alert" data-quiet="mcpError">
            {message()}
          </div>
        )}
      </Show>
      <ErrorLine message={props.error} />
      <Show when={props.line.state === "connected"}>
        <Show when={props.line.tools.length > 0} fallback={<div class="qs-muted">{t("quiet.extensions.mcp.noTools")}</div>}>
          <Show when={props.line.toolTotal > props.line.tools.length}>
            <div class="qs-muted">
              {t("quiet.extensions.mcp.toolsShown", { shown: props.line.tools.length, total: props.line.toolTotal })}
            </div>
          </Show>
          <ul class="qs-ext-tools" aria-label={t("quiet.extensions.mcp.tools")}>
            <For each={props.line.tools}>
              {(tool) => (
                <li>
                  <Mono>{tool.name}</Mono>
                  <Show when={tool.description}>
                    <span class="qs-muted"> {tool.description}</span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </div>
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
  const t = useLanguage().t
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

  const save = async () => {
    const current = form()

    if (!formReady(current) || props.busy) return

    if (await props.onSave(current.name.trim(), serverInput(current))) props.onClose()
  }

  return (
    <form
      class="qs-ext-form"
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
      <div class="qs-key-field">
        <label class="qs-key-label" for="mcp-name">
          {t("quiet.extensions.form.name")}
        </label>
        <input
          id="mcp-name"
          class="qs-input"
          data-field="name"
          autocomplete="off"
          spellcheck={false}
          value={form().name}
          onInput={(event) => patch({ name: event.currentTarget.value })}
        />
      </div>

      <div class="qs-segment" role="group" aria-label={t("quiet.extensions.form.type")} data-quiet="mcpType">
        <button type="button" aria-pressed={form().type === "stdio"} onClick={() => setForm({ ...emptyForm("stdio"), name: form().name })}>
          {t("quiet.extensions.form.stdio")}
        </button>
        <button type="button" aria-pressed={form().type === "http"} onClick={() => setForm({ ...emptyForm("http"), name: form().name })}>
          {t("quiet.extensions.form.http")}
        </button>
      </div>

      <Show
        when={stdio()}
        fallback={
          <Show when={http()}>
            {(current) => (
              <div class="qs-key-field">
                <label class="qs-key-label" for="mcp-url">
                  {t("quiet.extensions.form.url")}
                </label>
                <input
                  id="mcp-url"
                  class="qs-input"
                  data-field="url"
                  autocomplete="off"
                  spellcheck={false}
                  placeholder="https://"
                  value={current().url}
                  onInput={(event) => patch({ url: event.currentTarget.value })}
                />
              </div>
            )}
          </Show>
        }
      >
        {(current) => (
          <>
            <div class="qs-key-field">
              <label class="qs-key-label" for="mcp-command">
                {t("quiet.extensions.form.command")}
              </label>
              <input
                id="mcp-command"
                class="qs-input"
                data-field="command"
                autocomplete="off"
                spellcheck={false}
                placeholder="npx"
                value={current().command}
                onInput={(event) => patch({ command: event.currentTarget.value })}
              />
            </div>
            <div class="qs-key-field">
              <label class="qs-key-label" for="mcp-args">
                {t("quiet.extensions.form.args")}
              </label>
              <input
                id="mcp-args"
                class="qs-input"
                data-field="args"
                autocomplete="off"
                spellcheck={false}
                placeholder="-y @modelcontextprotocol/server-filesystem ."
                value={current().args}
                onInput={(event) => patch({ args: event.currentTarget.value })}
              />
              <span class="qs-muted qs-ext-secret">{t("quiet.extensions.form.argsNote")}</span>
            </div>
          </>
        )}
      </Show>

      <div class="qs-key-field">
        <span class="qs-key-label">{form().type === "stdio" ? t("quiet.extensions.form.env") : t("quiet.extensions.form.headers")}</span>
        <Index each={rows()}>
          {(row, index) => (
            <div class="qs-ext-pair">
              <input
                class="qs-input"
                aria-label={t("quiet.extensions.form.pairName")}
                autocomplete="off"
                spellcheck={false}
                value={row().key}
                onInput={(event) => setRows(rows().map((item, at) => (at === index ? { ...item, key: event.currentTarget.value } : item)))}
              />
              <input
                class="qs-input"
                type="password"
                aria-label={t("quiet.extensions.form.pairValue")}
                autocomplete="new-password"
                spellcheck={false}
                value={row().value}
                onInput={(event) => setRows(rows().map((item, at) => (at === index ? { ...item, value: event.currentTarget.value } : item)))}
              />
              <button type="button" class="qs-cell-button" aria-label={t("quiet.extensions.form.pairRemove")} onClick={() => setRows(rows().filter((_, at) => at !== index))}>
                ×
              </button>
            </div>
          )}
        </Index>
        <div>
          <LinkButton onClick={() => setRows([...rows(), { key: "", value: "" }])}>
            {form().type === "stdio" ? t("quiet.extensions.form.addEnv") : t("quiet.extensions.form.addHeader")}
          </LinkButton>
        </div>
        <span class="qs-muted qs-ext-secret">{t("quiet.extensions.form.secretNote")}</span>
      </div>

      <ErrorLine message={props.error} />

      <div class="qs-actions">
        <button type="submit" data-action="mcp-save" data-kind="primary" disabled={!formReady(form()) || props.busy !== undefined}>
          {t("quiet.extensions.form.save")}
        </button>
        <button type="button" data-kind="quiet" onClick={props.onClose}>
          {t("quiet.extensions.cancel")}
        </button>
      </div>
    </form>
  )
}

// --- plugins --------------------------------------------------------------------------------------------------------

function PluginsSection(props: ExtensionsProps) {
  const t = useLanguage().t
  const [builtin, setBuiltin] = createSignal(false)
  const groups = () => pluginGroups(props.plugins)

  return (
    <section class="qs-section" data-quiet="pluginsSection">
      <SectionHead title={t("quiet.extensions.plugins.title")} hint={t("quiet.extensions.plugins.description")} />
      <Show when={props.plugins.length > 0} fallback={<div class="qs-empty">{t("quiet.extensions.plugins.empty")}</div>}>
        <Show
          when={groups().shown.length > 0}
          fallback={<div class="qs-empty">{t("quiet.extensions.plugins.onlyBuiltin")}</div>}
        >
          <PluginTable lines={groups().shown} {...props} />
        </Show>
        <Show when={groups().builtin.length > 0}>
          <div class="qs-foot" data-quiet="builtinToggle">
            <LinkButton onClick={() => setBuiltin(!builtin())}>
              {builtin()
                ? t("quiet.extensions.plugins.hideBuiltin")
                : t("quiet.extensions.plugins.showBuiltin", { count: groups().builtin.length })}
            </LinkButton>
          </div>
          <Show when={builtin()}>
            <PluginTable lines={groups().builtin} {...props} />
          </Show>
        </Show>
        <div class="qs-foot">
          <span>{t("quiet.extensions.plugins.restart")}</span>
        </div>
        <ErrorLine message={props.error?.id.startsWith("plugin:") ? props.error.message : undefined} />
      </Show>
    </section>
  )
}

function pluginTone(state: PluginLine["state"]) {
  if (state === "active") return "ok"

  if (state === "failed") return "del"

  return "muted"
}

function PluginTable(props: ExtensionsProps & { lines: readonly PluginLine[] }) {
  const t = useLanguage().t

  return (
    <div class="qs-table-wrap">
      <table class="qs-table qs-ext-table" data-kind="plugins" data-quiet="pluginsTable" data-min="560" data-fill="">
        <colgroup>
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
              <span class="qs-sr">{t("quiet.extensions.change")}</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          <For each={props.lines}>
            {(line) => (
              <tr data-quiet="pluginRow" data-plugin={line.id} data-state={line.state}>
                <td data-strong="">{line.id}</td>
                <td data-muted="">
                  <Mono small>{line.target ?? t(`quiet.extensions.plugins.source.${line.source}`)}</Mono>
                </td>
                <td>
                  <span class="qs-ext-state" data-tone={pluginTone(line.state)}>
                    {t(`quiet.extensions.plugins.state.${line.state}`)}
                  </span>
                  <Show when={line.error}>
                    <span class="qs-error qs-ext-inline" role="alert">
                      {line.error}
                    </span>
                  </Show>
                </td>
                <td data-end="">
                  <Show when={!line.locked} fallback={<span class="qs-muted">{t("quiet.extensions.plugins.locked")}</span>}>
                    <Switch
                      label={t("quiet.extensions.plugins.switch", { name: line.id })}
                      checked={line.state !== "off"}
                      disabled={props.busy !== undefined}
                      quiet="pluginSwitch"
                      onChange={(on) => props.actions.setPluginEnabled(line.id, on)}
                    />
                  </Show>
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  )
}

// --- skills ---------------------------------------------------------------------------------------------------------

function SkillsSection(props: ExtensionsProps) {
  const t = useLanguage().t
  const [query, setQuery] = createSignal("")
  const groups = () => skillGroups(props.skills, query())

  return (
    <section class="qs-section" data-quiet="skillsSection">
      <div class="qs-section-split">
        <SectionHead title={t("quiet.extensions.skills.title")} hint={t("quiet.extensions.skills.description")} />
        <Show when={props.skills.length > FILTER_FROM}>
          <input
            class="qs-input qs-providers-filter"
            type="search"
            data-action="skills-filter"
            aria-label={t("quiet.extensions.skills.filter")}
            placeholder={t("quiet.extensions.skills.filter")}
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </Show>
      </div>
      <Show when={props.skills.length > 0} fallback={<div class="qs-empty">{t("quiet.extensions.skills.empty")}</div>}>
        <Show when={groups().length > 0} fallback={<div class="qs-empty">{t("quiet.extensions.skills.none")}</div>}>
          <For each={groups()}>
            {(group) => (
              <div class="qs-table-wrap" data-quiet="skillGroup" data-scope={group.scope}>
                <table class="qs-table qs-ext-table" data-kind="skills" data-min="640" data-fill="">
                  <colgroup>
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
                        <span class="qs-sr">{t("quiet.extensions.change")}</span>
                      </Th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={group.skills}>
                      {(skill) => (
                        <tr data-quiet="skillRow" data-skill={skill.id} data-wins={skill.wins ? "" : "no"} data-enabled={skill.enabled ? "" : "no"}>
                          <td data-strong="">
                            <span>{skill.name}</span>
                            <Show when={skill.description}>
                              <span class="qs-ext-desc">{skill.description}</span>
                            </Show>
                          </td>
                          <td data-muted="">
                            <Show when={skill.file && props.canOpen} fallback={<Mono small>{skill.path}</Mono>}>
                              <button
                                type="button"
                                class="qs-cell-button qs-ext-file"
                                data-action="skill-open"
                                title={t("quiet.extensions.skills.open")}
                                onClick={() => props.actions.openFile(skill.file!)}
                              >
                                <Mono small>{skill.path}</Mono>
                              </button>
                            </Show>
                          </td>
                          <td>
                            <Show
                              when={skill.wins}
                              fallback={
                                <span class="qs-ext-state" data-tone="muted" title={skill.shadowedBy}>
                                  {t("quiet.extensions.skills.shadowed", { path: skill.shadowedBy ?? "" })}
                                </span>
                              }
                            >
                              <span class="qs-ext-state" data-tone={skill.enabled ? "ok" : "muted"}>
                                {t(skill.enabled ? "quiet.extensions.skills.on" : "quiet.extensions.skills.off")}
                              </span>
                            </Show>
                          </td>
                          <td data-end="">
                            <Show when={skill.wins}>
                              <Switch
                                label={t("quiet.extensions.skills.switch", { name: skill.name })}
                                checked={skill.enabled}
                                disabled={props.busy !== undefined}
                                quiet="skillSwitch"
                                onChange={(on) => props.actions.setSkillEnabled(skill.id, on)}
                              />
                            </Show>
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            )}
          </For>
        </Show>
        <ErrorLine message={props.error?.id.startsWith("skill:") ? props.error.message : undefined} />
      </Show>
    </section>
  )
}

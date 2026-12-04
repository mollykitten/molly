import { createEffect, createSignal, createUniqueId, For, onCleanup, Show } from "solid-js"
import type { MollyModels } from "@opencode/schema/molly-models"
import { useLanguage } from "@/runtime/i18n/language"
import { WarningIcon } from "../shell/icons"
import {
  capLines,
  money,
  parseCap,
  profileLines,
  roleLines,
  slotLines,
  tilde,
  trustLine,
  type CapLine,
  type ModelOption,
  type ModelsProps,
  type ProfileSet,
  type RoleLine,
  type SlotLine,
} from "./models-view"
import { ErrorLine, LinkButton, Mono, Notice, Row, SectionHead, Segment, Switch, Th } from "./parts"
import "./settings.css"
import "./models.css"

/** Past this many models the list gets a filter, so a long catalog stays reachable by keyboard. */
const FILTER_FROM = 10

const BILLING = {
  subscription: "dialog.provider.claudeAgent.subscription",
  api: "dialog.provider.claudeAgent.apiKey",
} as const

const note = (option: ModelOption, t: ReturnType<typeof useLanguage>["t"]) => (option.note ? t(BILLING[option.note]) : undefined)

/**
 * A button that opens a list of models. `value` is marked in the list, `clear` is the first entry (it removes the
 * setting) and shows only while there is something to clear. Escape closes the list and nothing else, as it does for
 * the project picker of Safety.
 */
export function ModelPicker(props: {
  label: string
  /** What the button says. */
  button: string
  mono?: boolean
  value: string | null
  options: readonly ModelOption[]
  clear?: string
  disabled?: boolean
  onChange: (model: string | null) => void
  quiet?: string
}) {
  const t = useLanguage().t
  const id = createUniqueId()
  const [open, setOpen] = createSignal(false)
  const [filter, setFilter] = createSignal("")
  let root: HTMLDivElement | undefined
  let trigger: HTMLButtonElement | undefined

  const shown = () => {
    const needle = filter().trim().toLowerCase()

    return needle ? props.options.filter((item) => item.label.toLowerCase().includes(needle)) : props.options
  }

  const pick = (model: string | null) => {
    close()

    if (model !== props.value) props.onChange(model)
  }

  const entries = () => Array.from(root?.querySelectorAll<HTMLElement>("li[role='option']") ?? [])

  const move = (delta: number) => {
    const list = entries()
    const at = list.findIndex((item) => item === document.activeElement)

    list[Math.min(list.length - 1, Math.max(0, at + delta))]?.focus()
  }

  const close = () => {
    setOpen(false)
    setFilter("")
    trigger?.focus()
  }

  // A click anywhere else closes the list; opening it puts the keyboard inside (the filter, else the chosen model).
  createEffect(() => {
    if (!open()) return

    const away = (event: PointerEvent) => event.target instanceof Node && !root?.contains(event.target) && setOpen(false)

    document.addEventListener("pointerdown", away)
    onCleanup(() => document.removeEventListener("pointerdown", away))
    queueMicrotask(() => root?.querySelector<HTMLElement>("input, li[aria-selected='true'], li[role='option']")?.focus())
  })

  return (
    <div
      class="qs-picker qs-model-picker"
      ref={root}
      data-quiet={props.quiet}
      onKeyDown={(event) => {
        if (!open()) return

        if (event.key === "Escape") {
          // The settings screen leaves on Escape unless something inside handled it.
          event.preventDefault()
          event.stopPropagation()
          close()
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault()
          move(event.key === "ArrowDown" ? 1 : -1)
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open()}
        aria-controls={id}
        aria-label={props.label}
        disabled={props.disabled}
        data-mono={props.mono ? "" : undefined}
        onClick={() => setOpen(!open())}
      >
        {props.button} ▾
      </button>
      <Show when={open()}>
        <div class="qs-pop">
          <Show when={props.options.length > FILTER_FROM}>
            <input
              class="qs-filter"
              type="text"
              placeholder={t("quiet.models.filter")}
              aria-label={t("quiet.models.filter")}
              value={filter()}
              onInput={(event) => setFilter(event.currentTarget.value)}
            />
          </Show>
          <ul id={id} role="listbox" aria-label={props.label}>
            <Show when={props.clear && props.value !== null}>
              <li
                role="option"
                tabindex="0"
                aria-selected="false"
                data-clear=""
                onClick={() => pick(null)}
                onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && (event.preventDefault(), pick(null))}
              >
                {props.clear}
              </li>
            </Show>
            <For each={shown()}>
              {(item) => (
                <li
                  role="option"
                  tabindex="0"
                  aria-selected={item.value === props.value}
                  onClick={() => pick(item.value)}
                  onKeyDown={(event) =>
                    (event.key === "Enter" || event.key === " ") && (event.preventDefault(), pick(item.value))
                  }
                >
                  <Mono small>{item.label}</Mono>
                  <Show when={note(item, t)}>{(text) => <span class="qs-option-note">{text()}</span>}</Show>
                </li>
              )}
            </For>
            <Show when={shown().length === 0}>
              <li role="presentation" class="qs-option-empty">
                {t("quiet.models.none")}
              </li>
            </Show>
          </ul>
        </div>
      </Show>
    </div>
  )
}

/**
 * Settings, Models: which model does what. The roles with the model each one runs on and where it comes from, the
 * slots they draw from, routing for routine calls, spend caps, and the profiles that tune each model. It renders into
 * the settings screen's `main`, like Safety.
 */
export function QuietModels(props: ModelsProps) {
  const language = useLanguage()
  const t = language.t

  const hasProject = () => props.project !== ""
  const projectName = () => props.projects.find((item) => item.key === props.project)?.name ?? props.project
  const [layer, setLayer] = createSignal<MollyModels.Layer>("global")
  const target = () => (hasProject() ? layer() : "global")

  const roles = () => roleLines(props.view.roles)
  const slots = () => slotLines(props.view.slots, roles(), props.models, props.claude)
  const caps = () => capLines(props.view.caps)

  const layerItems = () => [
    { value: "global" as const, label: t("quiet.models.layer.global") },
    {
      value: "project" as const,
      label: t("quiet.models.layer.project"),
    },
  ]

  const path = (file: string) => tilde(file, props.view.files.home)
  const open = (file: Parameters<ModelsProps["actions"]["openFile"]>[0]) => props.actions.openFile(file)

  return (
    <div class="qs-page" data-page="models">
      <div class="qs-intro" data-quiet="intro">
        <h1>{t("quiet.models.title")}</h1>
        <div>{t("quiet.models.description")}</div>
      </div>

      <section class="qs-section" data-quiet="rolesSection">
        <div class="qs-section-split">
          <SectionHead title={t("quiet.models.roles.title")} hint={t("quiet.models.roles.description")} />
          <Show when={hasProject()}>
            <div class="qs-layer" data-quiet="layerControls">
              <Segment
                label={t("quiet.models.layer.label")}
                items={layerItems()}
                value={layer()}
                disabled={props.busy}
                onChange={setLayer}
                quiet="layerSegment"
              />
              <Show
                when={props.projects.length > 1}
                fallback={
                  <Mono small tone="muted">
                    {projectName()}
                  </Mono>
                }
              >
                <ModelPicker
                  label={t("quiet.models.layer.pick")}
                  button={projectName()}
                  value={props.project}
                  options={props.projects.map((item) => ({ value: item.key, label: item.name }))}
                  disabled={props.busy}
                  onChange={(key) => key && props.actions.setProject(key)}
                  quiet="projectPicker"
                />
              </Show>
            </div>
          </Show>
        </div>
        <div class="qs-table-wrap">
          <table class="qs-table" data-quiet="rolesTable" data-min="640" data-fill="">
            <thead>
              <tr>
                <Th>{t("quiet.models.roles.role")}</Th>
                <Th>{t("quiet.models.roles.model")}</Th>
                <Th>{t("quiet.models.roles.from")}</Th>
                <Th end>
                  <span class="qs-sr">{t("quiet.models.roles.change")}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              <For each={roles()}>
                {(line) => (
                  <RoleRow
                    line={line}
                    layer={target()}
                    options={props.models}
                    disabled={props.busy}
                    onChange={(model) => props.actions.setRole(target(), line.id, model)}
                  />
                )}
              </For>
            </tbody>
          </table>
        </div>
        <div class="qs-foot" data-quiet="rolesFooter">
          <span>
            {t("quiet.models.roles.written")}{" "}
            <Mono small tone="muted">
              {path(target() === "project" ? props.view.files.projectConfig : props.view.files.globalConfig)}
            </Mono>
          </span>
          <LinkButton disabled={!props.canOpen} onClick={() => open(target() === "project" ? "project" : "global")}>
            {t("quiet.models.openFile")}
          </LinkButton>
        </div>
      </section>

      <section class="qs-section" data-quiet="slotsSection">
        <SectionHead title={t("quiet.models.slots.title")} hint={t("quiet.models.slots.description")} />
        <For each={slots()}>
          {(line) => (
            <SlotRow
              line={line}
              disabled={props.busy}
              onChange={(model) => props.actions.setSlot(line.slot, model)}
            />
          )}
        </For>
        <div class="qs-foot" data-quiet="slotsFooter">
          <span>
            {t("quiet.models.slots.written")}{" "}
            <Mono small tone="muted">
              {path(props.view.files.slots)}
            </Mono>
          </span>
          <LinkButton disabled={!props.canOpen} onClick={() => open("slots")}>
            {t("quiet.models.openFile")}
          </LinkButton>
        </div>
      </section>

      <section class="qs-section" data-quiet="routingSection">
        <SectionHead title={t("quiet.models.routing.title")} hint={t("quiet.models.routing.description")} />
        <Row
          title={t("quiet.models.routing.cheap.title")}
          hint={
            props.view.routing.cheapEffective !== props.view.routing.cheap && props.view.routing.cheapEffective
              ? t("quiet.models.routing.cheap.narrowed", { model: props.view.routing.cheapEffective })
              : t("quiet.models.routing.cheap.hint")
          }
        >
          <ModelPicker
            label={t("quiet.models.routing.cheap.title")}
            button={props.view.routing.cheap ?? t("quiet.models.routing.off")}
            mono={props.view.routing.cheap !== null}
            value={props.view.routing.cheap}
            options={props.models}
            clear={t("quiet.models.routing.turnOff")}
            disabled={props.busy}
            onChange={(model) => props.actions.setRouting({ cheap: model })}
            quiet="cheapPicker"
          />
        </Row>
        <Row
          title={t("quiet.models.routing.escalation.title")}
          hint={t("quiet.models.routing.escalation.hint", {
            judge: props.view.routing.escalation.judgeFailures,
            tools: props.view.routing.escalation.toolFailures,
          })}
        >
          <ModelPicker
            label={t("quiet.models.routing.escalation.title")}
            button={props.view.routing.escalation.model ?? t("quiet.models.routing.off")}
            mono={props.view.routing.escalation.model !== null}
            value={props.view.routing.escalation.model}
            options={props.models}
            clear={t("quiet.models.routing.turnOff")}
            disabled={props.busy}
            onChange={(model) => props.actions.setRouting({ escalationModel: model })}
            quiet="escalationPicker"
          />
        </Row>
        <Row title={t("quiet.models.routing.auto.title")} hint={t("quiet.models.routing.auto.hint")}>
          <Switch
            label={t("quiet.models.routing.auto.title")}
            checked={props.view.routing.escalation.auto}
            disabled={props.busy}
            onChange={(auto) => props.actions.setRouting({ auto })}
            quiet="autoSwitch"
          />
        </Row>
        <div class="qs-foot" data-quiet="routingFooter">
          <span>
            {t("quiet.models.routing.written")}{" "}
            <Mono small tone="muted">
              {path(props.view.files.routing)}
            </Mono>
          </span>
          <LinkButton disabled={!props.canOpen} onClick={() => open("routing")}>
            {t("quiet.models.openFile")}
          </LinkButton>
        </div>
      </section>

      <section class="qs-section" data-quiet="capsSection">
        <SectionHead title={t("quiet.models.caps.title")} hint={t("quiet.models.caps.description")} />
        <div class="qs-table-wrap">
          <table class="qs-table qs-tn" data-quiet="capsTable" data-min="640" data-fill="">
            <thead>
              <tr>
                <Th>{t("quiet.models.caps.window")}</Th>
                <Th>{t("quiet.models.caps.yours")}</Th>
                <Th>{t("quiet.models.caps.project")}</Th>
                <Th>{t("quiet.models.caps.inForce")}</Th>
                <Th end>{t("quiet.models.caps.spent")}</Th>
              </tr>
            </thead>
            <tbody>
              <For each={caps()}>
                {(line) => (
                  <CapRow
                    line={line}
                    hasProject={hasProject()}
                    disabled={props.busy}
                    onSave={(cell, amount) => props.actions.setCap(cell, line.scope, amount)}
                  />
                )}
              </For>
            </tbody>
          </table>
        </div>
        <div class="qs-foot" data-quiet="capsFooter">
          <span>{t("quiet.models.caps.rule")}</span>
        </div>
      </section>

      <ProfilesSection {...props} />

      <ErrorLine message={props.error} />
      <Show when={props.view.warnings.length > 0}>
        <For each={props.view.warnings}>
          {(warning) => (
            <Notice tone="warn" icon={<WarningIcon size={14} />}>
              {warning}
            </Notice>
          )}
        </For>
      </Show>
    </div>
  )
}

function RoleRow(props: {
  line: RoleLine
  layer: MollyModels.Layer
  options: readonly ModelOption[]
  disabled?: boolean
  onChange: (model: string | null) => void
}) {
  const t = useLanguage().t
  const line = () => props.line
  const current = () => (props.layer === "project" ? line().project : line().global)

  const from = () => {
    const item = line()

    if (item.source === "config") {
      // A model no config file of the two names comes from an agent file or another config source.
      if (item.layer === null) return t("quiet.models.from.elsewhere")

      return t(item.layer === "project" ? "quiet.models.from.project" : "quiet.models.from.global")
    }

    return t(`quiet.models.from.${item.source}`)
  }

  return (
    <tr data-role={line().id}>
      <td>
        <Mono tone="strong">{line().name}</Mono>
      </td>
      <td>
        <Show
          when={line().model}
          fallback={
            <span class="qs-model-empty" data-tone={line().source === "none" ? "warn" : undefined}>
              {line().source === "none" ? t("quiet.models.noModel") : t("quiet.models.sessionModel")}
            </span>
          }
        >
          {(model) => <Mono tone="soft">{model()}</Mono>}
        </Show>
      </td>
      <td data-muted="" data-tone={line().source === "none" ? "warn" : undefined}>
        {from()}
        <Show when={line().overridden}>
          <span class="qs-from-extra">{t("quiet.models.from.agentFile")}</span>
        </Show>
      </td>
      <td data-end="">
        <ModelPicker
          label={t("quiet.models.roles.changeFor", { role: line().name })}
          button={t("quiet.models.roles.change")}
          value={current()}
          options={props.options}
          clear={t("quiet.models.roles.clear", { where: t(`quiet.models.where.${props.layer}`) })}
          disabled={props.disabled}
          onChange={props.onChange}
        />
      </td>
    </tr>
  )
}

function SlotRow(props: { line: SlotLine; disabled?: boolean; onChange: (model: string | null) => void }) {
  const t = useLanguage().t
  const line = () => props.line

  const hint = () => {
    // The Auto reviewer serves no role: the sandbox's reviewer in Auto mode asks for it.
    if (line().slot === "autoReviewer")
      return line().override ? t("quiet.models.slot.autoReviewer.hintOverride") : t("quiet.models.slot.autoReviewer.hint")

    const roles = line().roles.join(", ")
    const defaults = t("quiet.models.slots.default", { model: line().defaults[0] ?? "" })
    const base = line().override ? t("quiet.models.slots.hintOverride", { roles }) : t("quiet.models.slots.hint", { roles, default: defaults })

    const billing = line().note

    return billing ? `${base} ${t(BILLING[billing])}.` : base
  }

  return (
    <Row title={t(`quiet.models.slot.${line().slot}`)} hint={hint()}>
      <ModelPicker
        label={t("quiet.models.slots.changeFor", { slot: t(`quiet.models.slot.${line().slot}`) })}
        button={line().effective ?? t("quiet.models.slots.noModel")}
        mono={line().effective !== null}
        value={line().override}
        options={line().options}
        clear={t("quiet.models.slots.useDefault")}
        disabled={props.disabled}
        onChange={props.onChange}
        quiet={`${line().slot}Picker`}
      />
    </Row>
  )
}

function CapCell(props: {
  label: string
  layer: MollyModels.Layer
  value: number | null
  ceiling: number | null
  disabled?: boolean
  onSave: (amount: number | null) => void
}) {
  const t = useLanguage().t
  const [editing, setEditing] = createSignal(false)
  const [text, setText] = createSignal("")
  const [problem, setProblem] = createSignal<"number" | "widen">()

  const begin = () => {
    setText(props.value === null ? "" : String(props.value))
    setProblem(undefined)
    setEditing(true)
  }

  const save = () => {
    const edit = parseCap(text(), props.layer, props.ceiling)

    if (!edit.ok) return setProblem(edit.reason)

    setEditing(false)

    if (edit.amount !== props.value) props.onSave(edit.amount)
  }

  return (
    <Show
      when={editing()}
      fallback={
        <button type="button" class="qs-cell-button" aria-label={props.label} disabled={props.disabled} onClick={begin}>
          <Show when={props.value !== null} fallback={<span class="qs-muted">{t("quiet.models.caps.none")}</span>}>
            <Mono tone="soft">{money(props.value!)}</Mono>
          </Show>
        </button>
      }
    >
      <span class="qs-cap-edit" onKeyDown={(event) => event.key === "Escape" && (event.preventDefault(), event.stopPropagation(), setEditing(false))}>
        <input
          class="qs-input"
          type="text"
          inputmode="decimal"
          ref={(element) => queueMicrotask(() => (element.focus(), element.select()))}
          aria-label={props.label}
          aria-invalid={problem() ? "true" : undefined}
          value={text()}
          placeholder={t("quiet.models.caps.placeholder")}
          onInput={(event) => {
            setText(event.currentTarget.value)
            setProblem(undefined)
          }}
          onKeyDown={(event) => event.key === "Enter" && (event.preventDefault(), save())}
        />
        <span class="qs-cell-edit">
          <button type="button" aria-pressed="true" onClick={save}>
            {t("quiet.models.caps.save")}
          </button>
          <button type="button" onClick={() => setEditing(false)}>
            {t("quiet.safety.class.cancel")}
          </button>
        </span>
        <Show when={problem()}>
          {(reason) => (
            <span class="qs-warn" role="alert">
              {reason() === "widen"
                ? t("quiet.models.caps.widen", { cap: money(props.ceiling ?? 0) })
                : t("quiet.models.caps.invalid")}
            </span>
          )}
        </Show>
      </span>
    </Show>
  )
}

function CapRow(props: {
  line: CapLine
  hasProject: boolean
  disabled?: boolean
  onSave: (layer: MollyModels.Layer, amount: number | null) => void
}) {
  const t = useLanguage().t
  const line = () => props.line
  const window = () => t(`quiet.models.caps.scope.${line().scope}`)

  return (
    <tr data-cap={line().scope}>
      <td>{window()}</td>
      <td>
        <CapCell
          label={t("quiet.models.caps.editYours", { window: window() })}
          layer="global"
          value={line().global}
          ceiling={null}
          disabled={props.disabled}
          onSave={(amount) => props.onSave("global", amount)}
        />
      </td>
      <td>
        <Show when={props.hasProject} fallback={<span class="qs-muted">{t("quiet.models.caps.noProject")}</span>}>
          <CapCell
            label={t("quiet.models.caps.editProject", { window: window() })}
            layer="project"
            value={line().project}
            ceiling={line().ceiling}
            disabled={props.disabled}
            onSave={(amount) => props.onSave("project", amount)}
          />
        </Show>
      </td>
      <td data-strong="">
        <Show when={line().effective !== null} fallback={<span class="qs-muted">{t("quiet.models.caps.none")}</span>}>
          <Mono tone="strong">{money(line().effective!)}</Mono>
          <Show when={line().lowered}>
            <span class="qs-from-extra" data-inline="">
              {t("quiet.models.caps.lowered")}
            </span>
          </Show>
        </Show>
      </td>
      <td data-end="" data-muted="">
        <Show when={line().spent !== null} fallback={t("quiet.models.caps.perSession")}>
          <Mono tone="muted">{money(line().spent!)}</Mono>
        </Show>
      </td>
    </tr>
  )
}

function setLabel(set: ProfileSet, t: ReturnType<typeof useLanguage>["t"]) {
  const name = t(`quiet.models.profiles.sets.${set.key}`)

  return set.value ? `${name} ${set.value}` : name
}

function ProfilesSection(props: ModelsProps) {
  const t = useLanguage().t
  const lines = () => profileLines(props.view.profiles)
  const trust = () => trustLine(props.view.profiles)

  return (
    <section class="qs-section" data-quiet="profilesSection">
      <SectionHead title={t("quiet.models.profiles.title")} hint={t("quiet.models.profiles.description")} />
      <Show when={!props.view.profiles.enabled}>
        <Notice tone="warn" icon={<WarningIcon size={14} />}>
          {t("quiet.models.profiles.off")}
        </Notice>
      </Show>
      <div class="qs-table-wrap">
        <table class="qs-table" data-quiet="profilesTable" data-min="760" data-fill="">
          <thead>
            <tr>
              <Th>{t("quiet.models.profiles.profile")}</Th>
              <Th>{t("quiet.models.profiles.matches")}</Th>
              <Th>{t("quiet.models.profiles.source")}</Th>
              <Th>{t("quiet.models.profiles.sets")}</Th>
            </tr>
          </thead>
          <tbody>
            <For each={lines()}>
              {(line) => (
                <tr data-profile={line.id}>
                  <td>
                    <Mono tone="strong">{line.label}</Mono>
                  </td>
                  <td>
                    <span class="qs-clip" data-narrow="">
                      <Mono small tone="muted">
                        {line.matches}
                      </Mono>
                    </span>
                  </td>
                  <td data-muted="">{t(`quiet.models.profiles.source.${line.source}`)}</td>
                  <td>
                    <span class="qs-sets">
                      <For each={line.sets}>
                        {(set, index) => (
                          <span class="qs-set">
                            {index() > 0 ? ", " : ""}
                            {setLabel(set, t)}
                            <Show when={set.guess}>
                              <span class="qs-guess">{t("quiet.models.profiles.guess")}</span>
                            </Show>
                          </span>
                        )}
                      </For>
                    </span>
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
        <Show when={lines().length === 0}>
          <div class="qs-empty">{t("quiet.models.profiles.empty")}</div>
        </Show>
      </div>
      <Row
        title={t("quiet.models.profiles.project.title")}
        hint={t(`quiet.models.profiles.project.${trust().state}`)}
        wide
      >
        <Show when={props.project !== ""}>
          <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("projectProfiles")}>
            {t("quiet.models.openFile")}
          </LinkButton>
        </Show>
      </Row>
      <Show when={trust().command}>
        {(command) => (
          <div class="qs-command" data-quiet="trustCommand">
            <Mono tone="strong">{command()}</Mono>
            <span>{t("quiet.models.profiles.project.instruction")}</span>
          </div>
        )}
      </Show>
      <Show when={props.view.profiles.warnings.length > 0}>
        <For each={props.view.profiles.warnings}>
          {(warning) => (
            <Notice tone="warn" icon={<WarningIcon size={14} />}>
              {warning}
            </Notice>
          )}
        </For>
      </Show>
      <div class="qs-foot" data-quiet="profilesFooter">
        <span>
          {t("quiet.models.profiles.written")}{" "}
          <Mono small tone="muted">
            {tilde(props.view.files.profiles, props.view.files.home)}
          </Mono>
        </span>
        <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("profiles")}>
          {t("quiet.models.openFile")}
        </LinkButton>
      </div>
    </section>
  )
}


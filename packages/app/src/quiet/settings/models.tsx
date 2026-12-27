import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { MollyModels } from "@opencode/schema/molly-models"
import { MollyReview } from "@opencode/schema/molly-review"
import { useLanguage } from "@/runtime/i18n/language"
import { WarningIcon } from "@molly/quiet-kit/icons"
import {
  capLines,
  money,
  parseCap,
  profileLines,
  roleLines,
  setupHint,
  slotLines,
  tilde,
  trustLine,
  type CapLine,
  type ModelOption,
  type ModelsProps,
  type ProfileSet,
  type ReviewSettingsProps,
  type RoleLine,
  type SlotLine,
} from "./models-view"
import {
  Button,
  Card,
  EmptyState,
  Footnote,
  Inline,
  LinkButton,
  Mono,
  Notice,
  Row,
  Section,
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
import "./models.css"

/** What a review may cost when the field is left empty: the server's own default. */
const DEFAULT_REVIEW_LIMIT = MollyReview.DEFAULT_MAX_COST

const BILLING = {
  subscription: "dialog.provider.claudeAgent.subscription",
  api: "dialog.provider.claudeAgent.apiKey",
} as const

const note = (option: ModelOption, t: ReturnType<typeof useLanguage>["t"]) => (option.note ? t(BILLING[option.note]) : undefined)

/**
 * A button that opens a list of models: the kit's `Select` with a filter (the list is long), `value` marked in it and
 * `clear` as the first entry (it removes the setting), shown only while there is something to clear.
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
  const items = createMemo(() => props.options.map((item) => ({ value: item.value, label: item.label, note: note(item, t) })))
  const clear = () => (props.clear && props.value !== null ? { label: props.clear, onClear: () => props.onChange(null) } : undefined)

  return (
    <Select
      label={props.label}
      button={props.button}
      mono={props.mono}
      items={items()}
      value={props.value ?? ""}
      filter={{ label: t("quiet.models.filter"), empty: t("quiet.models.none") }}
      clear={clear()}
      disabled={props.disabled}
      onChange={(model) => props.onChange(model)}
      quiet={props.quiet}
    />
  )
}

/** The line under a block: where the choices are written, and the way to that file. */
function FileFootnote(props: { quiet: string; text: string; file: string; canOpen?: boolean; onOpen: () => void }) {
  const t = useLanguage().t

  return (
    <Inline gap={4} wrap align="baseline" justify="between" quiet={props.quiet}>
      <Footnote>
        {props.text} <Mono tone="muted">{props.file}</Mono>
      </Footnote>
      <LinkButton disabled={!props.canOpen} onClick={props.onOpen}>
        {t("quiet.models.openFile")}
      </LinkButton>
    </Inline>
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
  const accounts = createMemo(() => props.view.chatgpt?.map((item) => ({ value: item.id, label: item.label })) ?? [])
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
    <SettingsPage page="models" title={t("quiet.models.title")} description={t("quiet.models.description")}>
      <Show when={setupHint(props.view, props.models.length)}>
        {(hint) => (
          <Notice
            boxed
            quiet="modelsSetup"
            title={t("quiet.models.setup.title")}
            actions={
              <Button size="sm" variant="primary" quiet="modelsSetupAction" onClick={props.actions.connectOpenRouter}>
                {t("quiet.models.setup.action")}
              </Button>
            }
          >
            {t(`quiet.models.setup.${hint()}`)}
          </Notice>
        )}
      </Show>

      <Section
        quiet="rolesSection"
        title={t("quiet.models.roles.title")}
        description={t("quiet.models.roles.description")}
        aside={
          <Show when={hasProject()}>
            <Inline gap={2} wrap quiet="layerControls">
              <Segmented
                label={t("quiet.models.layer.label")}
                items={layerItems()}
                value={layer()}
                disabled={props.busy}
                onChange={setLayer}
                quiet="layerSegment"
              />
              <Show
                when={props.projects.length > 1}
                fallback={<Mono tone="muted">{projectName()}</Mono>}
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
            </Inline>
          </Show>
        }
      >
        <Table fill roomy quiet="rolesTable">
          <thead>
            <tr>
              <Th>{t("quiet.models.roles.role")}</Th>
              <Th>{t("quiet.models.roles.model")}</Th>
              <Th>{t("quiet.models.roles.from")}</Th>
              <Th end>
                <span data-sr="">{t("quiet.models.roles.change")}</span>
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
        </Table>
        <FileFootnote
          quiet="rolesFooter"
          text={t("quiet.models.roles.written")}
          file={path(target() === "project" ? props.view.files.projectConfig : props.view.files.globalConfig)}
          canOpen={props.canOpen}
          onOpen={() => open(target() === "project" ? "project" : "global")}
        />
        <Show when={accounts().length || roles().some((line) => line.chatgpt)}>
          <Footnote>{t("quiet.models.chatgpt.scope")}</Footnote>
          <Table fill roomy>
            <thead>
              <tr>
                <Th>{t("quiet.models.roles.role")}</Th>
                <Th end>{t("quiet.models.chatgpt.profile")}</Th>
              </tr>
            </thead>
            <tbody>
              <For each={roles()}>
                {(line) => (
                  <tr>
                    <Td><Mono tone="strong">{line.name}</Mono></Td>
                    <Td end>
                      <ModelPicker
                        label={t("quiet.models.chatgpt.pick", { role: line.name })}
                        button={accounts().find((item) => item.value === line.chatgpt)?.label ??
                          t(line.chatgpt ? "quiet.models.chatgpt.removed" : "quiet.models.chatgpt.default")}
                        options={accounts()}
                        value={line.chatgpt}
                        clear={t("quiet.models.chatgpt.default")}
                        disabled={props.busy}
                        onChange={(id) => props.actions.setChatGPT(line.id, id)}
                      />
                    </Td>
                  </tr>
                )}
              </For>
            </tbody>
          </Table>
        </Show>
      </Section>

      <Section quiet="slotsSection" title={t("quiet.models.slots.title")} description={t("quiet.models.slots.description")}>
        <For each={slots()}>
          {(line) => (
            <SlotRow
              line={line}
              disabled={props.busy}
              onChange={(model) => props.actions.setSlot(line.slot, model)}
            />
          )}
        </For>
        <FileFootnote
          quiet="slotsFooter"
          text={t("quiet.models.slots.written")}
          file={path(props.view.files.slots)}
          canOpen={props.canOpen}
          onOpen={() => open("slots")}
        />
      </Section>

      <Section quiet="routingSection" title={t("quiet.models.routing.title")} description={t("quiet.models.routing.description")}>
        <Row
          title={t("quiet.models.routing.cheap.title")}
          description={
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
          description={t("quiet.models.routing.escalation.hint", {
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
        <Row title={t("quiet.models.routing.auto.title")} description={t("quiet.models.routing.auto.hint")}>
          <Toggle
            label={t("quiet.models.routing.auto.title")}
            checked={props.view.routing.escalation.auto}
            disabled={props.busy}
            onChange={(auto) => props.actions.setRouting({ auto })}
            quiet="autoSwitch"
          />
        </Row>
        <FileFootnote
          quiet="routingFooter"
          text={t("quiet.models.routing.written")}
          file={path(props.view.files.routing)}
          canOpen={props.canOpen}
          onOpen={() => open("routing")}
        />
      </Section>

      <Section quiet="capsSection" title={t("quiet.models.caps.title")} description={t("quiet.models.caps.description")}>
        <Table fill roomy quiet="capsTable">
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
        </Table>
        <Footnote quiet="capsFooter">{t("quiet.models.caps.rule")}</Footnote>
      </Section>

      <Show when={props.review}>{(review) => <ReviewSection review={review()} models={props.models} busy={props.busy} />}</Show>

      <ProfilesSection {...props} />

      <Show when={props.error || props.view.warnings.length > 0}>
        <Stack gap={2}>
          <Show when={props.error}>{(message) => <Notice tone="danger">{message()}</Notice>}</Show>
          <For each={props.view.warnings}>
            {(warning) => (
              <Notice tone="warning" icon={<WarningIcon size={14} />}>
                {warning}
              </Notice>
            )}
          </For>
        </Stack>
      </Show>
    </SettingsPage>
  )
}

/** Whether the review can read with this model: not a subscription, not one that thinks (the server refuses those too). */
const reviewable = (value: string): boolean => {
  const split = MollyReview.splitModel(value)

  return split !== undefined && MollyReview.unusable(split.providerID, split.id) === undefined
}

/**
 * Settings, Models, pull request review: the model that reads, on or off, and what one review may cost. Off until the person picks
 * a model and turns it on: the review sends the diff to that model's provider, and nothing picks one for them. The picker lists only
 * models the review can use. The repository's own file can only switch it off, and the page says so when it does.
 */
function ReviewSection(props: { review: ReviewSettingsProps; models: readonly ModelOption[]; busy?: boolean }) {
  const t = useLanguage().t
  const settings = () => props.review.view.settings
  const options = () => props.models.filter((item) => reviewable(item.value))
  const picked = () => settings().model !== undefined

  return (
    <Section quiet="reviewSection" title={t("quiet.models.review.title")} description={t("quiet.models.review.description")}>
      <Show when={props.review.view.off}>
        {(off) => (
          <Notice tone="warning" icon={<WarningIcon size={14} />} quiet="reviewOff">
            {t(`quiet.models.review.off.${off()}`)}
          </Notice>
        )}
      </Show>
      <Row title={t("quiet.models.review.model.title")} description={t("quiet.models.review.model.hint")}>
        <ModelPicker
          label={t("quiet.models.review.model.title")}
          button={settings().model ?? t("quiet.models.review.model.none")}
          mono={picked()}
          value={settings().model ?? null}
          options={options()}
          clear={t("quiet.models.review.model.none")}
          disabled={props.busy}
          onChange={(model) => props.review.set({ model })}
          quiet="reviewPicker"
        />
      </Row>
      <Row
        title={t("quiet.models.review.enabled.title")}
        description={picked() ? t("quiet.models.review.enabled.hint", { limit: MollyReview.DAILY_LIMIT }) : t("quiet.models.review.enabled.needsModel")}
      >
        <Toggle
          label={t("quiet.models.review.enabled.title")}
          checked={settings().enabled}
          disabled={props.busy || !picked()}
          onChange={(enabled) => props.review.set({ enabled })}
          quiet="reviewSwitch"
        />
      </Row>
      <Row title={t("quiet.models.review.limit.title")} description={t("quiet.models.review.limit.hint")}>
        <CapCell
          label={t("quiet.models.review.limit.title")}
          layer="global"
          value={settings().maxCost}
          ceiling={null}
          disabled={props.busy}
          invalid={t("quiet.models.review.limit.invalid")}
          // An empty field goes back to the default.
          onSave={(amount) => props.review.set({ maxCost: amount ?? DEFAULT_REVIEW_LIMIT })}
        />
      </Row>
    </Section>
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
      <Td>
        <Mono tone="strong">{line().name}</Mono>
      </Td>
      <Td>
        <Show
          when={line().model}
          fallback={
            <Text size="small" tone={line().source === "none" ? "warn" : "muted"}>
              {line().source === "none" ? t("quiet.models.noModel") : t("quiet.models.sessionModel")}
            </Text>
          }
        >
          {(model) => <Mono>{model()}</Mono>}
        </Show>
      </Td>
      <Td tone={line().source === "none" ? "warn" : "muted"}>
        {from()}
        <Show when={line().overridden}>
          <Text as="div" size="caption" tone="muted">
            {t("quiet.models.from.agentFile")}
          </Text>
        </Show>
      </Td>
      <Td end>
        <ModelPicker
          label={t("quiet.models.roles.changeFor", { role: line().name })}
          button={t("quiet.models.roles.change")}
          value={current()}
          options={props.options}
          clear={t("quiet.models.roles.clear", { where: t(`quiet.models.where.${props.layer}`) })}
          disabled={props.disabled}
          onChange={props.onChange}
        />
      </Td>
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
    <Row title={t(`quiet.models.slot.${line().slot}`)} description={hint()}>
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
  /** What the field says when the text is not an amount; a cap's own sentence by default. */
  invalid?: string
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
        <Button variant="ghost" size="sm" aria-label={props.label} disabled={props.disabled} onClick={begin}>
          <Show when={props.value !== null} fallback={<Text size="small" tone="muted">{t("quiet.models.caps.none")}</Text>}>
            <Mono>{money(props.value!)}</Mono>
          </Show>
        </Button>
      }
    >
      <Inline
        gap={2}
        wrap
        quiet="capEdit"
        onKeyDown={(event) => event.key === "Escape" && (event.preventDefault(), event.stopPropagation(), setEditing(false))}
      >
        <TextField
          label={props.label}
          quiet="capInput"
          mono
          width="sm"
          inputmode="decimal"
          ref={(element) => {
            queueMicrotask(() => (element.focus(), element.select()))
            // The kit field marks itself invalid only with a message under a visible label, which a table cell has no room for.
            createEffect(() => (problem() ? element.setAttribute("aria-invalid", "true") : element.removeAttribute("aria-invalid")))
          }}
          value={text()}
          placeholder={t("quiet.models.caps.placeholder")}
          onInput={(value) => {
            setText(value)
            setProblem(undefined)
          }}
          onKeyDown={(event) => event.key === "Enter" && (event.preventDefault(), save())}
        />
        <Inline gap={2}>
          <Button variant="primary" size="sm" onClick={save}>
            {t("quiet.models.caps.save")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
            {t("quiet.safety.class.cancel")}
          </Button>
        </Inline>
        <Show when={problem()}>
          {(reason) => (
            <Text size="small" tone="warn" role="alert" quiet="capError">
              {reason() === "widen"
                ? t("quiet.models.caps.widen", { cap: money(props.ceiling ?? 0) })
                : (props.invalid ?? t("quiet.models.caps.invalid"))}
            </Text>
          )}
        </Show>
      </Inline>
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
      <Td>{window()}</Td>
      <Td flush>
        <CapCell
          label={t("quiet.models.caps.editYours", { window: window() })}
          layer="global"
          value={line().global}
          ceiling={null}
          disabled={props.disabled}
          onSave={(amount) => props.onSave("global", amount)}
        />
      </Td>
      <Td flush>
        <Show when={props.hasProject} fallback={<Text size="small" tone="muted">{t("quiet.models.caps.noProject")}</Text>}>
          <CapCell
            label={t("quiet.models.caps.editProject", { window: window() })}
            layer="project"
            value={line().project}
            ceiling={line().ceiling}
            disabled={props.disabled}
            onSave={(amount) => props.onSave("project", amount)}
          />
        </Show>
      </Td>
      <Td tone="strong">
        <Show when={line().effective !== null} fallback={<Text size="small" tone="muted">{t("quiet.models.caps.none")}</Text>}>
          <Inline gap={2} align="baseline">
            <Mono tone="strong">{money(line().effective!)}</Mono>
            <Show when={line().lowered}>
              <Text size="caption" tone="muted">
                {t("quiet.models.caps.lowered")}
              </Text>
            </Show>
          </Inline>
        </Show>
      </Td>
      <Td end tone="muted">
        <Show when={line().spent !== null} fallback={t("quiet.models.caps.perSession")}>
          <Mono tone="muted">{money(line().spent!)}</Mono>
        </Show>
      </Td>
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
    <Section quiet="profilesSection" title={t("quiet.models.profiles.title")} description={t("quiet.models.profiles.description")}>
      <Show when={!props.view.profiles.enabled}>
        <Notice tone="warning" icon={<WarningIcon size={14} />}>
          {t("quiet.models.profiles.off")}
        </Notice>
      </Show>
      <Table fill quiet="profilesTable">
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
                <Td>
                  <Mono tone="strong">{line.label}</Mono>
                </Td>
                <Td>
                  <Mono as="div" tone="muted" clip quiet="profileMatches">
                    {line.matches}
                  </Mono>
                </Td>
                <Td tone="muted">{t(`quiet.models.profiles.source.${line.source}`)}</Td>
                <Td>
                  <Text as="div" size="small" quiet="profileSets">
                    <For each={line.sets}>
                      {(set, index) => (
                        <span>
                          {index() > 0 ? ", " : ""}
                          {setLabel(set, t)}
                          <Show when={set.guess}>
                            {" "}
                            <Text size="caption" tone="muted">
                              {t("quiet.models.profiles.guess")}
                            </Text>
                          </Show>
                        </span>
                      )}
                    </For>
                  </Text>
                </Td>
              </tr>
            )}
          </For>
        </tbody>
      </Table>
      <Show when={lines().length === 0}>
        <EmptyState>{t("quiet.models.profiles.empty")}</EmptyState>
      </Show>
      <Row title={t("quiet.models.profiles.project.title")} description={t(`quiet.models.profiles.project.${trust().state}`)}>
        <Show when={props.project !== ""}>
          <LinkButton disabled={!props.canOpen} onClick={() => props.actions.openFile("projectProfiles")}>
            {t("quiet.models.openFile")}
          </LinkButton>
        </Show>
      </Row>
      <Show when={trust().command}>
        {(command) => (
          <Card quiet="trustCommand">
            <Inline gap={3} wrap>
              <Mono tone="strong">{command()}</Mono>
              <Text size="small" tone="muted">
                {t("quiet.models.profiles.project.instruction")}
              </Text>
            </Inline>
          </Card>
        )}
      </Show>
      <For each={props.view.profiles.warnings}>
        {(warning) => (
          <Notice tone="warning" icon={<WarningIcon size={14} />}>
            {warning}
          </Notice>
        )}
      </For>
      <FileFootnote
        quiet="profilesFooter"
        text={t("quiet.models.profiles.written")}
        file={tilde(props.view.files.profiles, props.view.files.home)}
        canOpen={props.canOpen}
        onOpen={() => props.actions.openFile("profiles")}
      />
    </Section>
  )
}

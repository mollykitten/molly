import type { Learn } from "@molly/plugin-learn/rpc"
import type { MemoryPlainKey, MemoryText } from "./strings"
import type { Badge, CardModel, Editor, FactModel, HistoryModel, Link, MemoryModel, SkillModel } from "./model"

/** What the screen itself remembers between reads: the open tab and editors, and the last refusal of each action. */
export type MemoryUi = {
  tab: "skills" | "facts"
  filter: "all" | "new" | "pinned"
  /** The waiting card whose text is being edited. */
  card?: { id: string; value: string }
  /** The skill whose text is open: `value` is absent while it loads. */
  skill?: { name: string; mode: "edit" | "open"; value?: string }
  fact?: { key: string; value: string }
  settings?: { model: string; cap: string; auto: boolean; enabled: boolean }
  /** The snapshot list is expanded. */
  snapshots: boolean
  /** The last refusal, by the place it is shown: `card:<id>`, `skill:<name>`, `fact:<key>`, `history:<entry>`, `snapshots`, `settings`. */
  errors: Readonly<Record<string, string>>
}

/** What a click does. The controller implements these; the tests pass recorders. */
export type MemoryActions = {
  tab: (tab: MemoryUi["tab"]) => void
  filter: (filter: MemoryUi["filter"]) => void
  decide: (id: string, decision: Learn.Decision) => void
  openCard: (id: string, content: string) => void
  inputCard: (value: string) => void
  saveCard: () => void
  closeCard: () => void
  openSkill: (name: string, mode: "edit" | "open") => void
  inputSkill: (value: string) => void
  saveSkill: () => void
  closeSkill: () => void
  flag: (name: string, flag: "pinned" | "locked", value: boolean) => void
  /** Rolls back a ledger entry, or restores what a rollback removed. `place` is where a refusal is shown. */
  undo: (entry: string, place: string) => void
  dismiss: (name: string) => void
  /** Brings an archived skill back. */
  unarchive: (name: string) => void
  openFact: (key: string, text: string) => void
  inputFact: (value: string) => void
  saveFact: (fact: Learn.FactRow) => void
  closeFact: () => void
  removeFact: (fact: Learn.FactRow) => void
  snapshots: () => void
  restore: (snapshot: string) => void
  openSettings: (settings: Learn.Settings) => void
  inputSettings: (patch: Partial<NonNullable<MemoryUi["settings"]>>) => void
  saveSettings: () => void
  closeSettings: () => void
}

export type MemoryInput = {
  /** Absent until the first read, and when the learner is not there. */
  overview?: Learn.Overview
  status: "loading" | "unavailable" | "ready"
  ui: MemoryUi
  actions: MemoryActions
  text: MemoryText
  now: number
}

const DAY = 86_400_000

const startOfDay = (ts: number) => {
  const day = new Date(ts)
  day.setHours(0, 0, 0, 0)

  return day.getTime()
}

/** "11:58" for today, "Tue" for the last week, "Dec 3" before that. */
export function formatWhen(ts: number, now: number, locale: string) {
  if (ts >= startOfDay(now)) {
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ts)
  }

  if (ts > startOfDay(now) - 6 * DAY) return new Intl.DateTimeFormat(locale, { weekday: "short" }).format(ts)

  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(ts)
}

/** "200k", "1.5M": a token count the way the mockup writes it. */
export function formatTokens(count: number, locale: string) {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(count).replace(/K$/, "k")
}

/** The identity of a fact row in the screen's state. */
export const memoryFactKey = (fact: Learn.FactRow) => `${fact.store}\n${fact.projectKey ?? ""}\n${fact.text}`

const titlesOf = (sessions: readonly Learn.Source[]) => sessions.flatMap((session) => (session.title ? [session.title] : []))

function fromLine(sessions: readonly Learn.Source[], text: MemoryText) {
  const [first, ...rest] = titlesOf(sessions)

  if (first === undefined) return undefined

  if (rest.length === 0) return text.t("quiet.memory.card.from", { title: first })

  return text.plural("quiet.memory.card.from.more", rest.length, { title: first })
}

function storeLabel(store: Learn.Store, project: string | undefined, text: MemoryText) {
  if (store === "user") return text.t("quiet.memory.store.user")

  if (store === "environment") return text.t("quiet.memory.store.environment")

  return project ?? store
}

/** What the screen's own state and actions name a skill by: a project skill shares its name with others. */
export const skillKey = (skill: Learn.SkillRow) => (skill.projectKey ? `${skill.projectKey}/${skill.name}` : skill.name)

function usageLine(skill: Learn.SkillRow, text: MemoryText) {
  if (skill.project && skill.uses > 0) {
    return text.plural("quiet.memory.usage.projectUses", skill.uses, { project: skill.project })
  }

  if (skill.uses > 0) return text.plural("quiet.memory.usage.uses", skill.uses)

  return skill.project
}

const CARD_HEADING: Record<Learn.Pending["kind"], MemoryPlainKey> = {
  create: "quiet.memory.card.skill.create",
  patch: "quiet.memory.card.skill.patch",
  file: "quiet.memory.card.skill.file",
  fact: "quiet.memory.card.fact",
}

function saveAndCancel(text: MemoryText, save: () => void, cancel: () => void): readonly Link[] {
  return [
    { label: text.t("quiet.memory.action.save"), onSelect: save },
    { label: text.t("quiet.memory.action.cancel"), muted: true, onSelect: cancel },
  ]
}

function card(pending: Learn.Pending, input: MemoryInput): CardModel {
  const { text, actions, ui } = input
  // A support file is told by its path; what it holds is read with Edit.
  const body = pending.file ? [pending.file, pending.why].filter(Boolean).join(": ") : pending.summary || pending.why
  const place = `card:${pending.id}`
  let editor: Editor | undefined

  if (ui.card?.id === pending.id) {
    editor = {
      label: text.t("quiet.memory.card.editor", { name: pending.name }),
      value: ui.card.value,
      onInput: actions.inputCard,
      actions: saveAndCancel(text, actions.saveCard, actions.closeCard),
    }
  }

  return {
    key: pending.id,
    heading: text.t(pending.remove ? "quiet.memory.card.skill.fileRemove" : CARD_HEADING[pending.kind]),
    origin: text.t("quiet.memory.card.origin"),
    name:
      pending.kind === "fact"
        ? storeLabel(pending.store ?? "user", pending.project, text)
        : pending.projectKey
          ? text.t("quiet.memory.card.projectSkill", { name: pending.name, project: pending.project ?? pending.projectKey })
          : pending.name,
    body,
    from: fromLine(pending.sessions, text) ?? (pending.why !== body ? pending.why || undefined : undefined),
    flags: pending.flags.length > 0 ? pending.flags.join(" · ") : undefined,
    remember: { label: text.t("quiet.memory.card.remember"), onSelect: () => actions.decide(pending.id, "approve") },
    edit: { label: text.t("quiet.memory.action.edit"), onSelect: () => actions.openCard(pending.id, pending.content) },
    forget: { label: text.t("quiet.memory.card.forget"), onSelect: () => actions.decide(pending.id, "reject") },
    editor,
    warning: ui.errors[place],
  }
}

function flagLink(skill: Learn.SkillRow, flag: "pinned" | "locked", input: MemoryInput): Link {
  const { text, actions } = input
  const on = flag === "pinned" ? skill.pinned : skill.locked

  const labels = {
    pinned: ["quiet.memory.action.pin", "quiet.memory.action.unpin"],
    locked: ["quiet.memory.action.lock", "quiet.memory.action.unlock"],
  } as const satisfies Record<typeof flag, readonly [MemoryPlainKey, MemoryPlainKey]>

  return { label: text.t(labels[flag][on ? 1 : 0]), muted: true, onSelect: () => actions.flag(skillKey(skill), flag, !on) }
}

function skillBadge(skill: Learn.SkillRow, text: MemoryText): Badge | undefined {
  if (skill.rolledBack) return { kind: "rolled-back", label: text.t("quiet.memory.badge.rolledBack") }

  if (skill.archived) return { kind: "archived", label: text.t("quiet.memory.badge.archived") }

  if (skill.locked) return { kind: "locked", label: text.t("quiet.memory.badge.locked") }

  if (skill.pinned) return { kind: "pinned", label: text.t("quiet.memory.badge.pinned") }

  if (skill.isNew) return { kind: "new", label: text.t("quiet.memory.badge.new") }

  if (skill.stale) return { kind: "stale", label: text.t("quiet.memory.badge.stale") }

  return undefined
}

function skillLinks(skill: Learn.SkillRow, input: MemoryInput): readonly Link[] {
  const { text, actions } = input
  const restore = skill.restore

  if (skill.rolledBack) {
    const links: Link[] = []

    if (restore !== undefined) {
      links.push({ label: text.t("quiet.memory.action.restore"), onSelect: () => actions.undo(restore, `skill:${skillKey(skill)}`) })
    }

    links.push({ label: text.t("quiet.memory.action.delete"), muted: true, onSelect: () => actions.dismiss(skillKey(skill)) })

    return links
  }

  if (skill.archived) {
    return [{ label: text.t("quiet.memory.action.restore"), onSelect: () => actions.unarchive(skillKey(skill)) }]
  }

  if (skill.locked) {
    return [
      { label: text.t("quiet.memory.action.open"), onSelect: () => actions.openSkill(skillKey(skill), "open") },
      flagLink(skill, "locked", input),
    ]
  }

  return [
    { label: text.t("quiet.memory.action.edit"), onSelect: () => actions.openSkill(skillKey(skill), "edit") },
    flagLink(skill, "pinned", input),
  ]
}

function skillPanel(skill: Learn.SkillRow, input: MemoryInput): Editor | undefined {
  const { text, actions, ui } = input
  const open = ui.skill?.name === skillKey(skill) ? ui.skill : undefined

  if (!open) return undefined

  const editing = open.mode === "edit"

  return {
    label: text.t("quiet.memory.skill.text", { name: skill.name }),
    value: open.value ?? "",
    readOnly: !editing,
    loading: open.value === undefined ? text.t("quiet.memory.skill.loading") : undefined,
    onInput: actions.inputSkill,
    actions: editing
      ? [
          ...saveAndCancel(text, actions.saveSkill, actions.closeSkill),
          flagLink(skill, "pinned", input),
          flagLink(skill, "locked", input),
        ]
      : [{ label: text.t("quiet.memory.action.close"), onSelect: actions.closeSkill }, flagLink(skill, "pinned", input)],
  }
}

function skillRow(skill: Learn.SkillRow, input: MemoryInput): SkillModel {
  const { text, ui } = input

  return {
    key: skillKey(skill),
    name: skill.name,
    badge: skillBadge(skill, text),
    scope: skill.projectKey ? text.t("quiet.memory.badge.project") : undefined,
    description: skill.description,
    dim: skill.rolledBack || skill.archived,
    usage: usageLine(skill, text),
    actions: skillLinks(skill, input),
    panel: skillPanel(skill, input),
    warning: ui.errors[`skill:${skillKey(skill)}`],
  }
}

function factRow(fact: Learn.FactRow, input: MemoryInput): FactModel {
  const { text, actions, ui } = input
  const key = memoryFactKey(fact)
  let editor: Editor | undefined

  if (ui.fact?.key === key) {
    editor = {
      label: text.t("quiet.memory.fact.text"),
      value: ui.fact.value,
      onInput: actions.inputFact,
      actions: saveAndCancel(text, () => actions.saveFact(fact), actions.closeFact),
    }
  }

  return {
    key,
    origin: storeLabel(fact.store, fact.project, text),
    text: fact.text,
    from: fromLine(fact.sessions, text),
    actions: [
      { label: text.t("quiet.memory.action.edit"), onSelect: () => actions.openFact(key, fact.text) },
      { label: text.t("quiet.memory.action.remove"), muted: true, onSelect: () => actions.removeFact(fact) },
    ],
    editor,
    warning: ui.errors[`fact:${key}`],
  }
}

const SKILL_HISTORY: Record<Learn.HistoryRow["action"], MemoryPlainKey> = {
  create: "quiet.memory.history.skill.create",
  patch: "quiet.memory.history.skill.patch",
  delete: "quiet.memory.history.skill.delete",
  rollback: "quiet.memory.history.skill.rollback",
  restore: "quiet.memory.history.skill.restore",
  archive: "quiet.memory.history.skill.archive",
  unarchive: "quiet.memory.history.skill.unarchive",
  pin: "quiet.memory.history.skill.pin",
  unpin: "quiet.memory.history.skill.unpin",
  lock: "quiet.memory.history.skill.lock",
  unlock: "quiet.memory.history.skill.unlock",
}

const FACT_HISTORY: Partial<Record<Learn.HistoryRow["action"], MemoryPlainKey>> = {
  create: "quiet.memory.history.fact.create",
  patch: "quiet.memory.history.fact.patch",
  delete: "quiet.memory.history.fact.delete",
  rollback: "quiet.memory.history.fact.rollback",
  restore: "quiet.memory.history.fact.restore",
}

function historyRow(row: Learn.HistoryRow, input: MemoryInput): HistoryModel | undefined {
  const { text, actions, ui, now } = input
  const key = row.subject === "skill" ? SKILL_HISTORY[row.action] : FACT_HISTORY[row.action]

  if (!key) return undefined

  const place = `history:${row.entry}`
  let action: Link | undefined

  if (row.mode !== "none") {
    const label: MemoryPlainKey = row.mode === "restore" ? "quiet.memory.action.restore" : "quiet.memory.action.rollBack"
    action = { label: text.t(label), onSelect: () => actions.undo(row.entry, place) }
  }

  return {
    key: row.entry,
    time: formatWhen(row.ts, now, text.locale),
    text: text.t(key, { name: row.name }),
    mark: row.auto ? text.t("quiet.memory.history.auto") : undefined,
    dim: row.action === "rollback",
    action,
    warning: ui.errors[place],
  }
}

function summary(overview: Learn.Overview | undefined, text: MemoryText): MemoryModel["summary"] {
  if (!overview) return { text: "" }

  const live = overview.skills.filter((skill) => !skill.rolledBack && !skill.archived)
  const fresh = live.filter((skill) => skill.isNew).length
  const parts = [text.plural("quiet.memory.summary.skills", live.length)]

  if (fresh > 0) parts.push(text.t("quiet.memory.summary.new", { count: fresh }))

  parts.push(text.plural("quiet.memory.summary.facts", overview.facts.length))

  // The language owns how a list of short phrases is joined.
  return {
    text: new Intl.ListFormat(text.locale, { type: "unit", style: "short" }).format(parts),
    accent: fresh > 0 ? text.t("quiet.memory.summary.new.accent", { count: fresh }) : undefined,
  }
}

function visibleSkills(overview: Learn.Overview | undefined, filter: MemoryUi["filter"]) {
  if (!overview) return []

  if (filter === "new") return overview.skills.filter((skill) => skill.isNew && !skill.rolledBack)

  if (filter === "pinned") return overview.skills.filter((skill) => skill.pinned)

  return overview.skills
}

function skillsSection(input: MemoryInput): NonNullable<MemoryModel["skills"]> {
  const { overview, ui, actions, text } = input
  const rows = visibleSkills(overview, ui.filter)

  const filters = [
    { key: "all", label: text.t("quiet.memory.filter.all") },
    { key: "new", label: text.t("quiet.memory.filter.new") },
    { key: "pinned", label: text.t("quiet.memory.filter.pinned") },
  ] as const

  let empty: string | undefined

  if (overview && rows.length === 0) {
    empty = text.t(overview.skills.length === 0 ? "quiet.memory.skills.empty" : "quiet.memory.skills.none")
  }

  return {
    title: text.t("quiet.memory.skills.title"),
    filters: filters.map((item) => ({ label: item.label, active: ui.filter === item.key, onSelect: () => actions.filter(item.key) })),
    empty,
    rows: rows.map((skill) => skillRow(skill, input)),
  }
}

function factsSection(input: MemoryInput): NonNullable<MemoryModel["facts"]> {
  const { overview, text } = input
  const facts = overview?.facts ?? []

  return {
    title: text.t("quiet.memory.facts.title"),
    empty: overview && facts.length === 0 ? text.t("quiet.memory.facts.empty") : undefined,
    rows: facts.map((fact) => factRow(fact, input)),
  }
}

function foldersLabel(count: number, text: MemoryText) {
  if (count === 0) return text.t("quiet.memory.settings.folders.none")

  return text.plural("quiet.memory.settings.folders", count)
}

function settingsSection(input: MemoryInput): MemoryModel["settings"] {
  const { overview, ui, actions, text } = input
  const settings = overview?.settings
  const draft = ui.settings
  let editor: MemoryModel["settings"]["editor"]

  if (draft) {
    editor = {
      model: { label: text.t("quiet.memory.settings.edit.model"), value: draft.model, onInput: (model) => actions.inputSettings({ model }) },
      cap: { label: text.t("quiet.memory.settings.edit.cap"), value: draft.cap, onInput: (cap) => actions.inputSettings({ cap }) },
      auto: { label: text.t("quiet.memory.settings.edit.auto"), value: draft.auto, onToggle: (auto) => actions.inputSettings({ auto }) },
      enabled: {
        label: text.t("quiet.memory.settings.edit.enabled"),
        value: draft.enabled,
        onToggle: (enabled) => actions.inputSettings({ enabled }),
      },
      actions: saveAndCancel(text, actions.saveSettings, actions.closeSettings),
    }
  }

  const items: { label: string; value: string; tabular?: boolean }[] = []

  if (settings) {
    items.push({ label: text.t("quiet.memory.settings.model"), value: settings.model ?? text.t("quiet.memory.settings.model.default") })
    items.push({
      label: text.t("quiet.memory.settings.cap"),
      value: text.t("quiet.memory.settings.cap.tokens", { amount: formatTokens(settings.dailyTokens, text.locale) }),
      tabular: true,
    })
    items.push({ label: text.t("quiet.memory.settings.folders"), value: foldersLabel(settings.folders, text) })
  }

  return {
    items,
    change: { label: text.t("quiet.memory.settings.change"), onSelect: settings ? () => actions.openSettings(settings) : undefined },
    editor,
    warning: ui.errors.settings,
  }
}

function snapshotsLine(overview: Learn.Overview | undefined, text: MemoryText) {
  const newest = overview?.snapshots[0]

  if (!overview || !newest) return text.t("quiet.memory.snapshots.none")

  if (newest.label) return text.plural("quiet.memory.snapshots.keptNewest", overview.snapshots.length, { label: newest.label })

  return text.plural("quiet.memory.snapshots.kept", overview.snapshots.length)
}

function historySection(input: MemoryInput): MemoryModel["history"] {
  const { overview, ui, actions, text, now } = input
  const snapshots = overview?.snapshots ?? []
  let restore: Link | undefined
  let list: MemoryModel["history"]["snapshots"]

  if (snapshots.length > 0) restore = { label: text.t("quiet.memory.snapshots.restore"), onSelect: actions.snapshots }

  if (ui.snapshots && snapshots.length > 0) {
    list = {
      label: text.t("quiet.memory.snapshots.list"),
      items: snapshots.map((snapshot) => ({
        key: snapshot.id,
        label: text.t("quiet.memory.snapshots.item", { time: formatWhen(snapshot.ts, now, text.locale), label: snapshot.label }),
        action: { label: text.t("quiet.memory.action.restore"), onSelect: () => actions.restore(snapshot.id) },
      })),
    }
  }

  return {
    title: text.t("quiet.memory.history.title"),
    hint: text.t("quiet.memory.history.hint"),
    empty: overview && overview.history.length === 0 ? text.t("quiet.memory.history.empty") : undefined,
    rows: (overview?.history ?? []).flatMap((row) => historyRow(row, input) ?? []),
    footer: { text: snapshotsLine(overview, text), restore },
    snapshots: list,
    warning: ui.errors.snapshots,
  }
}

function message(input: MemoryInput) {
  if (input.status === "loading") return input.text.t("quiet.memory.loading")

  if (input.status === "unavailable") return input.text.t("quiet.memory.unavailable")

  return undefined
}

/**
 * The Memory screen's view model from what the learner holds and what the screen remembers. Nothing is invented: a
 * part with no source (a token saving, a use count of zero, a session title) is left out.
 */
export function memoryModel(input: MemoryInput): MemoryModel {
  const { overview, ui, actions, text, now } = input
  const waiting = overview?.waiting ?? []

  const tabs = [
    { key: "skills", label: text.t("quiet.memory.tabs.skills") },
    { key: "facts", label: text.t("quiet.memory.tabs.facts") },
  ] as const

  return {
    topbar: {
      title: text.t("quiet.memory.topbar.title"),
      suffix: text.t("quiet.memory.topbar.suffix"),
      note: overview?.lastReview
        ? text.t("quiet.memory.topbar.review", { time: formatWhen(overview.lastReview, now, text.locale) })
        : undefined,
    },
    heading: text.t("quiet.memory.heading"),
    summary: summary(overview, text),
    tabs: {
      label: text.t("quiet.memory.tabs.label"),
      options: tabs.map((tab) => ({ key: tab.key, label: tab.label, active: ui.tab === tab.key, onSelect: () => actions.tab(tab.key) })),
    },
    message: message(input),
    waiting: {
      title: text.t("quiet.memory.waiting.title"),
      count: String(waiting.length),
      empty: overview && waiting.length === 0 ? text.t("quiet.memory.waiting.empty") : undefined,
      cards: waiting.map((pending) => card(pending, input)),
    },
    skills: ui.tab === "skills" ? skillsSection(input) : undefined,
    facts: ui.tab === "facts" ? factsSection(input) : undefined,
    settings: settingsSection(input),
    history: historySection(input),
  }
}

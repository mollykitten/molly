import { diffLines } from "diff"
import { Option, Schema } from "effect"
import { MollyExtensions } from "@opencode/schema/molly-extensions"
import type { QuietDiffLine, QuietPlanApprovalOutcome, QuietSettingsApproval } from "../session/model"

/** The action of the `molly_settings` tool's card (`packages/core/src/plugin/molly/molly-settings.ts`). */
export const SETTINGS_PROPOSE = "molly.settings"

const decodeCard = Schema.decodeUnknownOption(Schema.Struct({ settings: MollyExtensions.SettingsCard }))

/** The proposed change the request carries, or nothing when it is not a readable settings card. */
export function settingsCard(request: { action: string; metadata?: unknown }) {
  if (request.action !== SETTINGS_PROPOSE) return undefined

  return Option.getOrUndefined(Option.map(decodeCard(request.metadata), (value) => value.settings))
}

type Translate = (key: string, params?: Record<string, string | number>) => string

// Unchanged lines around a change; a longer unchanged run shows its edges only.
const CONTEXT = 3

/** The lines of a text change: all added for a new text, else the changed lines with a little of what is around them. */
export function settingsDiff(before: string, after: string): QuietDiffLine[] {
  const split = (value: string) => value.replace(/\n$/, "").split("\n")

  if (before === "") return split(after).map((text) => ({ kind: "add", text }))

  const lines: QuietDiffLine[] = []

  for (const part of diffLines(before, after)) {
    const kind: QuietDiffLine["kind"] = part.added ? "add" : part.removed ? "del" : "ctx"
    const texts = split(part.value)

    if (kind !== "ctx" || texts.length <= CONTEXT * 2 + 1) {
      lines.push(...texts.map((text) => ({ kind, text })))
      continue
    }

    const first = lines.length === 0
    const head = first ? [] : texts.slice(0, CONTEXT)
    const tail = texts.slice(-CONTEXT)
    lines.push(...head.map((text) => ({ kind, text })), { kind, text: "…" }, ...tail.map((text) => ({ kind, text })))
  }

  // An unchanged end needs only its start.
  const last = lines.findLastIndex((line) => line.kind !== "ctx")

  return last >= 0 && lines.length - last - 1 > CONTEXT ? [...lines.slice(0, last + 1 + CONTEXT), { kind: "ctx", text: "…" }] : lines
}

/** The file a text change writes, under Molly's own folder; nothing for a change that is not a text. */
const fileOf = (card: MollyExtensions.SettingsCard) => {
  switch (card.change) {
    case "skill_save":
      return `skills/${card.subject}/SKILL.md`
    case "agent_save":
      return `agents/${card.subject}.md`
    case "instructions_save":
      return "AGENTS.md"
    default:
      return undefined
  }
}

const summaryKey = (card: MollyExtensions.SettingsCard) => {
  const on = card.enabled !== false

  switch (card.change) {
    case "mcp_save":
      return card.creates ? "quiet.settingsApproval.mcpAdd" : "quiet.settingsApproval.mcpEdit"
    case "mcp_remove":
      return "quiet.settingsApproval.mcpRemove"
    case "mcp_enable":
      return on ? "quiet.settingsApproval.mcpOn" : "quiet.settingsApproval.mcpOff"
    case "skill_enable":
      return on ? "quiet.settingsApproval.skillOn" : "quiet.settingsApproval.skillOff"
    case "plugin_enable":
      return on ? "quiet.settingsApproval.pluginOn" : "quiet.settingsApproval.pluginOff"
    case "skill_save":
      return card.creates ? "quiet.settingsApproval.skillAdd" : "quiet.settingsApproval.skillEdit"
    case "agent_save":
      return card.creates ? "quiet.settingsApproval.roleAdd" : "quiet.settingsApproval.roleEdit"
    case "instructions_save":
      return card.creates ? "quiet.settingsApproval.instructionsAdd" : "quiet.settingsApproval.instructionsEdit"
  }
}

/** A server's lines on the card: what it runs or calls (old and new when that changes), then its values that are not secrets. */
export function serverLines(change: MollyExtensions.SettingsChange, server: MollyExtensions.SettingsServer): QuietDiffLine[] {
  const set = server.values.map((value): QuietDiffLine => ({ kind: change === "mcp_remove" ? "del" : "add", text: `${value.name}=${value.value}` }))
  // A stored value the change does not touch stays (its name, never its value); one it deletes is struck out by name.
  const kept = (server.kept ?? []).map((name): QuietDiffLine => ({ kind: "ctx", text: name }))
  const removed = (server.removed ?? []).map((name): QuietDiffLine => ({ kind: "del", text: name }))
  const values = [...set, ...kept, ...removed]

  if (change === "mcp_remove") return [{ kind: "del", text: server.target }, ...values]

  const previous = server.previousTarget

  if (previous === undefined) return [{ kind: "add", text: server.target }, ...values]

  return previous === server.target
    ? [{ kind: "ctx", text: server.target }, ...values]
    : [{ kind: "del", text: previous }, { kind: "add", text: server.target }, ...values]
}

const decodeFailure = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.NonEmptyString }))

/** What a refused write says: an RPC error or an Error carries `message`; anything else is shown as it is. */
const failure = (error: Parameters<typeof decodeFailure>[0]) =>
  Option.match(decodeFailure(error), { onNone: () => String(error), onSome: (value) => value.message })

/**
 * The card of a proposed change to Molly's settings. Apply sends the card's id and hash with the values the person typed to
 * the app's `settingsApply` call, which writes the change, and only then answers the request; a failed write keeps the card
 * and says why. There is no "Always": every change is the person's call. Without `apply` (the board, a card elsewhere) the
 * card can only be rejected.
 */
export function settingsApproval(input: {
  card: MollyExtensions.SettingsCard
  requestID: string
  t: Translate
  decide: (response: "once" | "reject") => void
  apply?: (card: { id: string; hash: string }, values: Record<string, string>) => Promise<void>
  responding: boolean
}): QuietSettingsApproval {
  const { card, t } = input
  const file = fileOf(card)
  const server = card.server
  const apply = input.apply

  return {
    id: input.requestID,
    summary: t(summaryKey(card), { name: card.subject }),
    diff: file && card.after !== undefined ? { file, lines: settingsDiff(card.before ?? "", card.after) } : undefined,
    server: server && {
      targetLabel: t(server.transport === "stdio" ? "quiet.settingsApproval.command" : "quiet.settingsApproval.address"),
      lines: serverLines(card.change, server),
      fieldsHint: t("quiet.settingsApproval.fieldsHint"),
      fields: server.fields.map((field) => ({
        name: field.name,
        placeholder: t(field.keep ? "quiet.settingsApproval.keep" : "quiet.settingsApproval.value"),
      })),
    },
    showLabel: t("server.menu.show"),
    hideLabel: t("server.menu.hide"),
    responding: input.responding,
    apply: {
      label: t("quiet.settingsApproval.apply"),
      onApply: apply
        ? async (values): Promise<QuietPlanApprovalOutcome> => {
            try {
              await apply({ id: card.id, hash: card.hash }, values)
            } catch (error) {
              return { ok: false, error: t("quiet.settingsApproval.failed", { reason: failure(error) }) }
            }

            input.decide("once")

            return { ok: true }
          }
        : undefined,
    },
    reject: { label: t("quiet.settingsApproval.reject"), onSelect: () => input.decide("reject") },
  }
}

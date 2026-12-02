export * as Lint from "./lint.js"

export const NAME_MAX = 64
export const DESCRIPTION_MAX = 100
export const DESCRIPTION_WARN = 60
export const BODY_MAX = 24_000
export const BODY_WARN_LINES = 200

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/

export type Parsed = {
  readonly data: Readonly<Record<string, string>>
  readonly body: string
}

export type Result = {
  readonly errors: string[]
  readonly warnings: string[]
}

/** Parses the flat `key: value` frontmatter of a SKILL.md; returns undefined when there is none. */
export function parse(content: string): Parsed | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(content)
  if (!match) return undefined
  const data = Object.fromEntries(
    (match[1] ?? "").split(/\r?\n/).flatMap((line) => {
      const field = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(line)
      if (!field) return []
      const value = (field[2] ?? "").trim()
      const quoted = /^(["'])(.*)\1$/.exec(value)
      return [[field[1]!, quoted ? quoted[2]! : value] as const]
    }),
  )
  return { data, body: (match[2] ?? "").trim() }
}

export function render(input: { name: string; description: string; version?: number; body: string }) {
  return `---\nname: ${input.name}\ndescription: ${input.description}\nversion: ${input.version ?? 1}\n---\n\n${input.body.trim()}\n`
}

/** Lints a whole SKILL.md. Errors block a write; warnings travel with the candidate for the reviewer to weigh. */
export function skill(directory: string, content: string): Result {
  const errors: string[] = []
  const warnings: string[] = []
  const parsed = parse(content)
  if (!parsed) return { errors: ["SKILL.md must start with a --- frontmatter block"], warnings }

  const { name, description } = parsed.data
  if (!name) errors.push("frontmatter is missing `name`")
  else if (name.length > NAME_MAX || !NAME.test(name))
    errors.push(`name must be lowercase-hyphen and at most ${NAME_MAX} characters`)
  else if (name !== directory) errors.push(`name \`${name}\` must equal the directory name \`${directory}\``)
  if (/\d{4,}/.test(directory) || /\b(fix|bug|today|tmp|temp)\b/.test(directory.replaceAll("-", " ")))
    warnings.push("name looks like a one-off; skill names should describe a class of task")

  if (!description) errors.push("frontmatter is missing `description`")
  else if (description.length > DESCRIPTION_MAX)
    errors.push(`description is ${description.length} characters; keep it at most ${DESCRIPTION_MAX}`)
  else if (description.length > DESCRIPTION_WARN)
    warnings.push(`description is ${description.length} characters; ${DESCRIPTION_WARN} or fewer routes best`)
  if (description && /[\r\n]/.test(description)) errors.push("description must be a single line")

  if (parsed.body.length === 0) errors.push("the body is empty")
  if (parsed.body.length > BODY_MAX) errors.push(`body is ${parsed.body.length} characters; the limit is ${BODY_MAX}`)
  if (parsed.body.split("\n").length > BODY_WARN_LINES)
    warnings.push(`body exceeds ${BODY_WARN_LINES} lines; move detail into a references file`)

  warnings.push(...incidentLog(parsed.body))
  return { errors, warnings }
}

/** Heuristics for a body that reads as a log of what happened instead of a lesson about how to work. */
export function incidentLog(body: string): string[] {
  const lines = body.split("\n")
  const dated = lines.filter((line) => /^\s*(?:[-*]\s*)?\[?\d{4}-\d{2}-\d{2}/.test(line)).length
  const updates = lines.filter((line) => /^\s*(?:[-*]\s*)?(UPDATE|Update|EDIT|Edit)\b[:\s]/.test(line)).length
  const tickets = (body.match(/(?:\bPR\s*#\d+|\B#\d{3,}\b|\b[A-Z]{2,}-\d{2,}\b)/g) ?? []).length
  const quotes = lines.filter((line) => /^\s*>/.test(line)).length
  return [
    ...(dated >= 2 ? [`${dated} dated lines: a skill states lessons, not a timeline`] : []),
    ...(updates >= 1 ? ["`UPDATE:` lines: fix the wrong sentence in place instead of appending"] : []),
    ...(tickets >= 2 ? [`${tickets} ticket or PR references: keep the rule, drop the incident`] : []),
    ...(quotes >= 3 ? ["quoted chat lines: restate the rule in your own words"] : []),
  ]
}

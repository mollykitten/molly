import type { MollyExtensions } from "@opencode/schema/molly-extensions"

// What Settings, Extensions shows, read from the `molly.extensions` answer and the server's plugin list. Presentational:
// no solid, no server calls, so the page and its tests run on plain objects.

export type McpLine = MollyExtensions.McpRow & {
  /** On: the server is running or starting. Off: switched off here, or off in its own config. */
  readonly enabled: boolean
  readonly canRestart: boolean
  /** The server needs an OAuth sign-in and has an integration to do it with. */
  readonly canSignIn: boolean
  readonly toolCount: number
}

/** The state shown on a line. Waiting is a project server nobody approved; it has no tools and cannot be switched on. */
export function mcpLines(rows: readonly MollyExtensions.McpRow[]): McpLine[] {
  return rows.map((row) => ({
    ...row,
    enabled: row.state !== "disabled" && row.state !== "waiting",
    canRestart: row.state === "connected" || row.state === "failed" || row.state === "pending",
    canSignIn: row.state === "needs_auth",
    toolCount: row.toolTotal,
  }))
}

export type PluginLine = {
  readonly id: string
  readonly source: MollyExtensions.PluginRow["source"] | "unknown"
  readonly target: string | undefined
  readonly state: MollyExtensions.PluginRow["state"]
  readonly error: string | undefined
  readonly locked: boolean
}

/** The server's own list of plugin info, as the page reads it. */
export type ServerPlugin = {
  readonly id?: string
  readonly source:
    | { readonly type: "builtin" }
    | { readonly type: "package"; readonly target: string }
    | { readonly type: "local"; readonly path: string }
    | { readonly type: "sdk" }
  readonly state: { readonly status: "active" } | { readonly status: "failed"; readonly error: string }
}

function sourceTarget(source: ServerPlugin["source"]) {
  if (source.type === "package") return source.target

  if (source.type === "local") return source.path

  return undefined
}

/**
 * Every plugin the server runs, then the ones switched off here (the server's list leaves them out). A plugin that
 * keeps safety rules in force is locked on.
 */
export function pluginLines(
  plugins: readonly ServerPlugin[],
  off: readonly string[],
  locked: readonly string[],
): PluginLine[] {
  const isLocked = new Set(locked)
  const turnedOff = new Set(off)

  const running = plugins.flatMap((plugin) =>
    plugin.id === undefined
      ? []
      : [
          {
            id: plugin.id,
            source: plugin.source.type,
            target: sourceTarget(plugin.source),
            state: plugin.state.status === "failed" ? ("failed" as const) : turnedOff.has(plugin.id) ? ("off" as const) : ("active" as const),
            error: plugin.state.status === "failed" ? plugin.state.error : undefined,
            locked: isLocked.has(plugin.id),
          },
        ],
  )

  const seen = new Set(running.map((line) => line.id))

  const rest = off.flatMap((id) =>
    seen.has(id) ? [] : [{ id, source: "unknown" as const, target: undefined, state: "off" as const, error: undefined, locked: false }],
  )

  return [...running, ...rest].sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * What the Plugins section lists at first: plugins that are not built in, and any built-in one that failed or was
 * switched off (so it can be seen and switched back). The rest of the built-ins, over a hundred, wait behind a link.
 */
export function pluginGroups(lines: readonly PluginLine[]) {
  const noteworthy = (line: PluginLine) => line.source !== "builtin" || line.state !== "active"

  return { shown: lines.filter(noteworthy), builtin: lines.filter((line) => !noteworthy(line)) }
}

export type SkillGroup = { readonly scope: MollyExtensions.SkillScope; readonly skills: readonly MollyExtensions.SkillRow[] }

const SCOPE_ORDER: readonly MollyExtensions.SkillScope[] = ["project", "global", "builtin", "remote"]

/** Project skills first (they win over a global skill of the same name), then the user's, then the ones that ship with Molly. */
export function skillGroups(rows: readonly MollyExtensions.SkillRow[], query = ""): SkillGroup[] {
  const needle = query.trim().toLowerCase()

  const shown = needle
    ? rows.filter((row) => [row.id, row.name, row.description ?? ""].some((text) => text.toLowerCase().includes(needle)))
    : rows

  return SCOPE_ORDER.flatMap((scope) => {
    const skills = shown.filter((row) => row.scope === scope)

    return skills.length ? [{ scope, skills }] : []
  })
}

/** Words of an argument line; a pair of quotes keeps an argument with spaces together. */
export function splitArgs(text: string): string[] {
  return Array.from(text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g), (match) => match[1] ?? match[2] ?? match[3] ?? "")
}

export type PairRow = { readonly key: string; readonly value: string }

export type ServerForm =
  | { readonly type: "stdio"; readonly name: string; readonly command: string; readonly args: string; readonly env: readonly PairRow[] }
  | { readonly type: "http"; readonly name: string; readonly url: string; readonly headers: readonly PairRow[] }

const pairs = (rows: readonly PairRow[]) =>
  Object.fromEntries(rows.flatMap((row) => (row.key.trim() === "" ? [] : [[row.key.trim(), row.value] as const])))

/** The call's input from what was typed; the secrets go to the server and nowhere else. */
export function serverInput(form: ServerForm): MollyExtensions.McpInput {
  return form.type === "stdio"
    ? { type: "stdio", command: form.command.trim(), args: splitArgs(form.args), env: pairs(form.env) }
    : { type: "http", url: form.url.trim(), headers: pairs(form.headers) }
}

/** Whether Save can be pressed: a name, and a command or an address. The server checks the rest and says what is wrong. */
export function formReady(form: ServerForm): boolean {
  if (form.name.trim() === "") return false

  return form.type === "stdio" ? form.command.trim() !== "" : form.url.trim() !== ""
}

// --- extensions that differ from what was approved ----------------------------------------------------------------------

const KIND_ORDER: readonly MollyExtensions.IntegrityKind[] = ["mcp", "skill", "agent"]

/** The extensions that are not loaded: changed since they were approved, or never approved. Servers first, then skills, then agents. */
export function heldRows(rows: readonly MollyExtensions.IntegrityRow[]): MollyExtensions.IntegrityRow[] {
  return rows
    .filter((row) => row.state !== "approved")
    .toSorted((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.id.localeCompare(b.id))
}

/** The row of one extension, for the digest a skill's or a server's details show. A skill kept as a file `<id>.md` is the unit `<id>.md`. */
export function integrityOf(rows: readonly MollyExtensions.IntegrityRow[], kind: MollyExtensions.IntegrityKind, id: string) {
  return rows.find((row) => row.kind === kind && row.id === id) ?? (kind === "skill" ? rows.find((row) => row.kind === kind && row.id === `${id}.md`) : undefined)
}

/** Whether there is anything to approve: a skill that cannot be pinned (a link out of its folder, clashing names) or a missing key has not. */
export function canApprove(reason: MollyExtensions.IntegrityReason | undefined): boolean {
  return reason !== "link" && reason !== "path" && reason !== "keyUnavailable"
}

/** How one part of a changed extension reads: a file by its path, or a server's part by a word (and the name of a variable or header). */
export type PartLabel =
  | { readonly file: string }
  | { readonly key: "command" | "cwd" | "url" | "options" | "oauth" }
  | { readonly key: "env" | "header"; readonly name: string }

const SERVER_PARTS = ["command", "cwd", "url", "options", "oauth"] as const

export function partLabel(kind: MollyExtensions.IntegrityKind, part: string): PartLabel {
  if (kind !== "mcp") return { file: part }

  const named = SERVER_PARTS.find((name) => name === part)

  if (named) return { key: named }

  if (part.startsWith("env:")) return { key: "env", name: part.slice("env:".length) }

  if (part.startsWith("header:")) return { key: "header", name: part.slice("header:".length) }

  return { file: part }
}

// The messages between the Design panel and the viewer page in its frame (see the host bridge in the viewer). The viewer
// sends what is on its stage; the panel sends commands. Both sides check who sent a message, and the panel parses what it
// receives before it trusts a field of it.

/** One control of the selected artboard, as the viewer reports it. */
export type StageControl = {
  readonly name: string
  readonly editor: string
  readonly value: string | number | boolean
  readonly label?: string
  readonly options?: readonly (string | number | boolean)[]
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly unit?: string
}

export type StageState = {
  readonly boards: readonly { readonly key: string; readonly title: string }[]
  readonly selected: string | null
  readonly controls: readonly StageControl[]
  readonly interactive: boolean
  readonly playing: boolean
  readonly commenting: boolean
}

export type StageCommand =
  | { type: "select"; key: string }
  | { type: "prop"; key: string; name: string; value: string | number | boolean }
  | { type: "reset"; key: string; name: string }
  | { type: "play" }
  | { type: "exit-play" }
  | { type: "comment-mode"; on: boolean }
  | { type: "theme"; mode: "dark" | "light" }
  | { type: "fit" }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null
const isPlain = (value: unknown): value is string | number | boolean =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean"

/** The viewer's state message, or undefined when it is anything else. Strings are cut, lists are bounded. */
export function parseState(data: unknown): StageState | undefined {
  if (!isRecord(data) || data.source !== "molly-design" || data.type !== "state" || !isRecord(data.state)) return undefined
  const raw = data.state
  const boards = Array.isArray(raw.boards)
    ? raw.boards
        .filter((item): item is { key: string; title: string } => isRecord(item) && typeof item.key === "string" && typeof item.title === "string")
        .slice(0, 200)
        .map((item) => ({ key: item.key.slice(0, 200), title: item.title.slice(0, 120) }))
    : []
  const controls = Array.isArray(raw.controls)
    ? raw.controls
        .filter((item): item is Record<string, unknown> => isRecord(item) && typeof item.name === "string" && typeof item.editor === "string" && isPlain(item.value))
        .slice(0, 40)
        .map((item): StageControl => {
          const number = (key: string) => (typeof item[key] === "number" && Number.isFinite(item[key]) ? (item[key] as number) : undefined)
          const options = Array.isArray(item.options) ? item.options.filter(isPlain).slice(0, 24) : undefined
          return {
            name: String(item.name).slice(0, 80),
            editor: String(item.editor).slice(0, 20),
            value: typeof item.value === "string" ? item.value.slice(0, 200) : (item.value as number | boolean),
            ...(typeof item.label === "string" ? { label: item.label.slice(0, 60) } : {}),
            ...(options ? { options } : {}),
            ...(number("min") !== undefined ? { min: number("min") } : {}),
            ...(number("max") !== undefined ? { max: number("max") } : {}),
            ...(number("step") !== undefined ? { step: number("step") } : {}),
            ...(typeof item.unit === "string" ? { unit: item.unit.slice(0, 8) } : {}),
          }
        })
    : []
  return {
    boards,
    selected: typeof raw.selected === "string" ? raw.selected : null,
    controls,
    interactive: raw.interactive === true,
    playing: raw.playing === true,
    commenting: raw.commenting === true,
  }
}

/** The envelope the viewer accepts. */
export const command = (message: StageCommand) => ({ source: "molly-design-host", ...message })

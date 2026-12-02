// The messages between the Design panel and the viewer page in its frame (see the host bridge in the viewer). The viewer
// sends what is on its stage; the panel sends commands. Both sides check who sent a message, and the panel parses what it
// receives before it trusts a field of it.

import { Option, Schema, type Types } from "effect"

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

const Plain = Schema.Union([Schema.String, Schema.Number, Schema.Boolean])

const Board = Schema.Struct({ key: Schema.String, title: Schema.String })

const Control = Schema.Struct({
  name: Schema.String,
  editor: Schema.String,
  value: Plain,
  label: Schema.optionalKey(Schema.String),
  options: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  min: Schema.optionalKey(Schema.Finite),
  max: Schema.optionalKey(Schema.Finite),
  step: Schema.optionalKey(Schema.Finite),
  unit: Schema.optionalKey(Schema.String),
})

// The lists are decoded item by item, so one odd board or control is dropped and the others stay.
const Message = Schema.Struct({
  source: Schema.Literal("molly-design"),
  type: Schema.Literal("state"),
  state: Schema.Struct({
    boards: Schema.Array(Schema.Unknown),
    selected: Schema.NullOr(Schema.String),
    controls: Schema.Array(Schema.Unknown),
    interactive: Schema.Boolean,
    playing: Schema.Boolean,
    commenting: Schema.Boolean,
  }),
})

const decodeMessage = Schema.decodeUnknownOption(Message)

const decodeBoard = Schema.decodeUnknownOption(Board)

const decodeControl = Schema.decodeUnknownOption(Control)

const isPlain = Schema.is(Plain)

const cut = (text: string, max: number) => text.slice(0, max)

/** A control with its strings cut and its options reduced to plain values. */
function tidy(control: Schema.Schema.Type<typeof Control>): StageControl {
  const result: Types.Mutable<StageControl> = {
    name: cut(control.name, 80),
    editor: cut(control.editor, 20),
    value: Schema.is(Schema.String)(control.value) ? cut(control.value, 200) : control.value,
  }

  if (control.label !== undefined) result.label = cut(control.label, 60)

  if (control.options !== undefined) result.options = control.options.filter(isPlain).slice(0, 24)

  if (control.min !== undefined) result.min = control.min

  if (control.max !== undefined) result.max = control.max

  if (control.step !== undefined) result.step = control.step

  if (control.unit !== undefined) result.unit = cut(control.unit, 8)

  return result
}

/** The viewer's state message, or undefined when it is anything else. Strings are cut, lists are bounded. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- this is the parser: a window message is unknown until it decodes
export function parseState(data: unknown): StageState | undefined {
  const message = Option.getOrUndefined(decodeMessage(data))

  if (!message) return undefined

  const raw = message.state

  return {
    boards: raw.boards
      .slice(0, 200)
      .flatMap((item) => Option.toArray(decodeBoard(item)))
      .map((board) => ({ key: cut(board.key, 200), title: cut(board.title, 120) })),
    selected: raw.selected,
    controls: raw.controls
      .slice(0, 40)
      .flatMap((item) => Option.toArray(decodeControl(item)))
      .map(tidy),
    interactive: raw.interactive,
    playing: raw.playing,
    commenting: raw.commenting,
  }
}

/** The envelope the viewer accepts. */
export const command = (message: StageCommand) => ({ source: "molly-design-host", ...message })

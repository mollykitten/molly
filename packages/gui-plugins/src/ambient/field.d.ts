/** What the field draws from, read again on every frame, so a change applies live. */
export interface FieldOptions {
  /** Who lives in the field. */
  readonly creature: "cats" | "whales" | "none"
  /** The characters are light on dark, or dark on light. */
  readonly theme: "dark" | "light"
  /** `#RRGGBB`, the first color of the creatures' color flow; darkened in the light theme. */
  readonly accent: string
  /** Brightness of the field, 0 to 0.6. */
  readonly field: number
  /** Density of the characters, 0 to 1. */
  readonly density: number
  /** Brightness of the creatures, 0 to 1. */
  readonly creatureOpacity: number
  /** CSS monospace font family for the characters. */
  readonly font: string
}

export interface FieldConfig {
  /** The canvas, read on every frame: a host may recreate it. */
  readonly canvas: () => HTMLCanvasElement | null
  readonly options: () => FieldOptions
  /** Whether to hold still, read when `start` runs. Without it the OS setting decides. */
  readonly reduce?: () => boolean
}

export interface Field {
  /** True when `start` found reduced motion: the field then draws still frames only. */
  readonly reduce: boolean
  /** Starts the loop, or draws one still frame under reduced motion. */
  start(): void
  /** Stops the loop and releases its listeners. */
  stop(): void
  /** Draws one still frame. */
  draw(): void
}

export const AsciiField: {
  create(config: FieldConfig): Field
  /** The accent as the engine draws it: unchanged on dark, darkened until it reads on the light background. */
  readableAccent(hex: string, theme: "dark" | "light"): string
}

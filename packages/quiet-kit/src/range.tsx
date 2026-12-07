import { splitProps, type JSX } from "solid-js"
import "./range.css"

// A level and a color: the two controls the browser draws itself (a range, a color picker), drawn in the kit's look. Both are
// the native element underneath, so the keyboard, the touch drag and the picker are the platform's; only the look is ours.
// Like every control they have a focus-visible ring (`--qk-focus`) and a disabled look; none of them animates.

type Quiet = { quiet?: string }

/**
 * A slider over a range. The accessible name is `label` (a visible label next to it may be a real `<label for={id}>`). The part
 * of the track up to the thumb is filled with the accent. `onInput` fires while the thumb moves.
 */
export function Slider(
  props: Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "onInput" | "value" | "min" | "max" | "step" | "type" | "ref"> &
    Quiet & {
      label: string
      value: number
      min?: number
      max: number
      step?: number
      /** What a screen reader says for the value (`45%`), when the bare number is not it. */
      valueText?: string
      onInput: (value: number) => void
    },
) {
  const [own, rest] = splitProps(props, ["label", "value", "min", "max", "step", "valueText", "onInput", "quiet", "class"])
  const min = () => own.min ?? 0

  const fill = () => {
    const span = own.max - min()

    return span > 0 ? Math.min(100, Math.max(0, ((own.value - min()) / span) * 100)) : 0
  }

  return (
    <input
      {...rest}
      type="range"
      class={own.class ? `qk-slider ${own.class}` : "qk-slider"}
      aria-label={own.label}
      aria-valuetext={own.valueText}
      min={min()}
      max={own.max}
      step={own.step}
      value={own.value}
      style={{ "--qk-fill": `${fill()}%` }}
      data-quiet={own.quiet}
      onInput={(event) => own.onInput(event.currentTarget.valueAsNumber)}
    />
  )
}

/**
 * A color: a round swatch that opens the platform's picker. `value` is `#rrggbb`. `selected` rings it (the color in use is this
 * one and not one of the presets next to it).
 */
export function ColorField(
  props: Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "onInput" | "value" | "type" | "ref"> &
    Quiet & {
      label: string
      value: string
      selected?: boolean
      onInput: (value: string) => void
    },
) {
  const [own, rest] = splitProps(props, ["label", "value", "selected", "onInput", "quiet", "class"])

  return (
    <input
      {...rest}
      type="color"
      class={own.class ? `qk-color ${own.class}` : "qk-color"}
      aria-label={own.label}
      value={own.value}
      data-selected={own.selected ? "" : undefined}
      data-quiet={own.quiet}
      onInput={(event) => own.onInput(event.currentTarget.value)}
    />
  )
}

/** A preset color to choose among others: a round dot on a button, pressed (ringed) when it is the one in use. */
export function Swatch(
  props: Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "color" | "style"> &
    Quiet & {
      /** The color shown; any CSS color. */
      color: string
      /** The accessible name (the color's name): the dot alone says nothing. */
      label: string
      pressed?: boolean
    },
) {
  const [own, rest] = splitProps(props, ["color", "label", "pressed", "quiet", "class", "type"])

  return (
    <button
      {...rest}
      type={own.type ?? "button"}
      class={own.class ? `qk-swatch ${own.class}` : "qk-swatch"}
      aria-label={own.label}
      aria-pressed={own.pressed ?? false}
      style={{ "--qk-swatch": own.color }}
      data-quiet={own.quiet}
    >
      <span aria-hidden="true" />
    </button>
  )
}

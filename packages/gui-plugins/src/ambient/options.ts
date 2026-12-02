import type { SetupContext } from "@opencode/plugin/gui"
import type { FieldOptions } from "./field.js"
import type definition from "./index"

/** What the engine draws from, as the stored look and the current color scheme say. Read on every frame. */
export function fieldOptions(ctx: SetupContext<typeof definition>): FieldOptions {
  const look = ctx.stores.look.value

  return {
    creature: look.creature,
    theme: ctx.appearance.mode(),
    accent: look.accent,
    field: look.field,
    density: look.density,
    creatureOpacity: look.creatureOpacity,
    font: ctx.appearance.font("mono"),
  }
}

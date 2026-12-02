// The look of the live background before the user changes it. The stage sits behind real content, so the values are
// the quiet ones of the session mockup: the field and the creatures stay faint.
export const defaults = {
  enabled: false,
  creature: "cats",
  field: 0.06,
  density: 0.35,
  creatureOpacity: 0.24,
  accent: "#9FE3C1",
} as const

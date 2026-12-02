// The look of the live background before the user changes it. The stage sits behind real content, so the values are
// the quiet ones of the session mockup: the field and the creatures stay faint. It is on, as on the mockups; the
// power cost is kept down by reduced motion (still frame) and by pausing when the window is hidden or unfocused.
export const defaults = {
  enabled: true,
  creature: "cats",
  field: 0.06,
  density: 0.35,
  creatureOpacity: 0.24,
  accent: "#9FE3C1",
} as const

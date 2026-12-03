import { withAlpha } from "@opencode/ui/theme/color"
import type { HexColor } from "@opencode/ui/theme/types"

/** What the emulator takes as its theme: the screen's colors and the sixteen of the ANSI palette. */
export type QuietTerminalTheme = {
  background: string
  foreground: string
  cursor: string
  cursorAccent: string
  selectionBackground: string
  black: string
  red: string
  green: string
  yellow: string
  blue: string
  magenta: string
  cyan: string
  white: string
  brightBlack: string
  brightRed: string
  brightGreen: string
  brightYellow: string
  brightBlue: string
  brightMagenta: string
  brightCyan: string
  brightWhite: string
}

/** The shell's tokens the terminal reads (`.q-root`, see app/src/quiet/shell/tokens.css). */
export type QuietTokens = {
  panel: string
  text: string
  text2: string
  muted: string
  ok: string
  del: string
  warn: string
}

/** The custom properties a token set is read from, each with the name of the field it fills. */
export const QUIET_TOKEN_PROPERTIES = {
  panel: "--panel-2",
  text: "--text",
  text2: "--text-2",
  muted: "--muted",
  ok: "--ok",
  del: "--del",
  warn: "--warn",
} as const satisfies Record<keyof QuietTokens, string>

// Hues the shell's tokens do not have: the palette's blue, magenta and cyan, picked to sit with the green, red and
// amber of the tokens at the same weight in each theme.
const HUES = {
  dark: { blue: "#8fb4e8", magenta: "#cba6e8", cyan: "#86d3d6", brightBlue: "#b4cdf2", brightMagenta: "#ddc3f2", brightCyan: "#aee6e8" },
  light: { blue: "#2f5f9e", magenta: "#7a4a9c", cyan: "#237a80", brightBlue: "#4a79b8", brightMagenta: "#9566b5", brightCyan: "#3b9399" },
} as const

/** A token as the emulator takes it: six hex digits. Stylesheets are minified, so `#ffffff` may arrive as `#fff`. */
export function normalizeHex(value: string) {
  const hex = value.trim().toLowerCase()

  if (/^#[0-9a-f]{6}$/.test(hex)) return hex

  return /^#[0-9a-f]{3}$/.test(hex) ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : undefined
}

/**
 * The terminal's colors in the Quiet look, in either theme: the screen is the panel's own surface, text is the shell's
 * text, and the ANSI colors are the shell's green, red and amber with a blue, magenta and cyan that sit with them.
 * Returns nothing when a token is not a hex color (the emulator takes no other form), so the caller keeps the colors it
 * had.
 */
export function quietTerminalTheme(tokens: QuietTokens, mode: "dark" | "light"): QuietTerminalTheme | undefined {
  const entries = Object.entries(tokens).map(([key, value]) => [key, normalizeHex(value)] as const)

  if (entries.some(([, value]) => value === undefined)) return undefined

  // SAFETY: every entry was checked above, and the keys are those of `QuietTokens`.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- see SAFETY above
  tokens = Object.fromEntries(entries) as unknown as QuietTokens
  const hues = HUES[mode]
  const dark = mode === "dark"

  return {
    background: tokens.panel,
    foreground: tokens.text2,
    cursor: tokens.text,
    cursorAccent: tokens.panel,
    // SAFETY: `normalizeHex` above made every token a six-digit hex color.
    // oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion -- see SAFETY above
    selectionBackground: withAlpha(tokens.text as HexColor, dark ? 0.24 : 0.18),
    black: dark ? "#2e2a26" : "#4a453d",
    red: tokens.del,
    green: tokens.ok,
    yellow: tokens.warn,
    blue: hues.blue,
    magenta: hues.magenta,
    cyan: hues.cyan,
    white: dark ? "#c9c2b6" : "#8a8277",
    brightBlack: tokens.muted,
    brightRed: dark ? "#f0c4ba" : "#c4533d",
    brightGreen: dark ? "#cdefdd" : "#2f9a64",
    brightYellow: dark ? "#f8dcb4" : "#b8730f",
    brightBlue: hues.brightBlue,
    brightMagenta: hues.brightMagenta,
    brightCyan: hues.brightCyan,
    brightWhite: tokens.text,
  }
}

/** Reads the token set from an element under the shell's root; undefined outside it or while a token is missing. */
export function readQuietTokens<Root>(
  element: { closest(selector: string): Root | null },
  style: (root: Root) => { getPropertyValue(name: string): string },
) {
  const root = element.closest(".q-root")

  if (!root) return undefined

  const computed = style(root)
  const read = (name: string) => computed.getPropertyValue(name).trim()

  // SAFETY: the keys are those of `QUIET_TOKEN_PROPERTIES`, which is checked to have exactly the keys of `QuietTokens`.
  // oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion -- see SAFETY above
  return Object.fromEntries(Object.entries(QUIET_TOKEN_PROPERTIES).map(([key, name]) => [key, read(name)])) as QuietTokens
}

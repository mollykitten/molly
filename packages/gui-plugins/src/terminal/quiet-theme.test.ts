import { describe, expect, test } from "bun:test"
import { normalizeHex, QUIET_TOKEN_PROPERTIES, quietTerminalTheme, readQuietTokens, type QuietTokens } from "./quiet-theme"

// The shell's tokens as tokens.css gives them.
const dark: QuietTokens = { panel: "#1a1816", text: "#eee9e2", text2: "#ddd7cd", muted: "#a8a196", ok: "#9fe3c1", del: "#e8a598", warn: "#f2c38b" }

const light: QuietTokens = { panel: "#ffffff", text: "#1e1c19", text2: "#37332c", muted: "#6e675d", ok: "#247c50", del: "#a63f2d", warn: "#9a5c0c" }

describe("quietTerminalTheme", () => {
  test("is the panel's own surface with the shell's text, in both themes", () => {
    expect(quietTerminalTheme(dark, "dark")).toMatchObject({ background: "#1a1816", foreground: "#ddd7cd", cursor: "#eee9e2" })
    expect(quietTerminalTheme(light, "light")).toMatchObject({ background: "#ffffff", foreground: "#37332c", cursor: "#1e1c19" })
  })

  test("takes the shell's green, red and amber for the ANSI colors", () => {
    expect(quietTerminalTheme(dark, "dark")).toMatchObject({ green: "#9fe3c1", red: "#e8a598", yellow: "#f2c38b" })
    expect(quietTerminalTheme(light, "light")).toMatchObject({ green: "#247c50", red: "#a63f2d", yellow: "#9a5c0c" })
  })

  test("fills all sixteen ANSI colors with hex colors", () => {
    for (const [tokens, mode] of [[dark, "dark"], [light, "light"]] as const) {
      const theme = quietTerminalTheme(tokens, mode)!
      const ansi = Object.entries(theme).filter(([key]) => !["background", "foreground", "cursor", "cursorAccent", "selectionBackground"].includes(key))

      expect(ansi).toHaveLength(16)

      for (const [, value] of ansi) expect(value).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  test("keeps text readable on its surface: dark text on light, light text on dark", () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255)

      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }

    const night = quietTerminalTheme(dark, "dark")!
    const day = quietTerminalTheme(light, "light")!

    expect(luminance(night.foreground)).toBeGreaterThan(luminance(night.background) + 0.5)
    expect(luminance(day.background)).toBeGreaterThan(luminance(day.foreground) + 0.5)
  })

  test("takes the short hex a minified stylesheet gives back", () => {
    expect(quietTerminalTheme({ ...light, panel: "#fff" }, "light")).toMatchObject({ background: "#ffffff", cursorAccent: "#ffffff" })
  })

  test("returns nothing while a token is missing or is not a hex color", () => {
    expect(quietTerminalTheme({ ...dark, ok: "" }, "dark")).toBeUndefined()
    expect(quietTerminalTheme({ ...dark, ok: "rgb(0, 0, 0)" }, "dark")).toBeUndefined()
  })
})

describe("normalizeHex", () => {
  test("expands three digits, lowers case, trims, and refuses anything else", () => {
    expect(normalizeHex(" #FFF ")).toBe("#ffffff")
    expect(normalizeHex("#1A1816")).toBe("#1a1816")
    expect(normalizeHex("white")).toBeUndefined()
    expect(normalizeHex("#12345")).toBeUndefined()
    expect(normalizeHex("")).toBeUndefined()
  })
})

describe("readQuietTokens", () => {
  type Root = { id: "q-root" }

  const style = (values: Record<string, string>) => () => ({ getPropertyValue: (name: string) => ` ${values[name] ?? ""} ` })

  test("reads the token set from the shell's root and trims it", () => {
    const root: Root = { id: "q-root" }
    const element = { closest: (selector: string) => (selector === ".q-root" ? root : null) }

    const values = {
      [QUIET_TOKEN_PROPERTIES.panel]: dark.panel,
      [QUIET_TOKEN_PROPERTIES.text]: dark.text,
      [QUIET_TOKEN_PROPERTIES.text2]: dark.text2,
      [QUIET_TOKEN_PROPERTIES.muted]: dark.muted,
      [QUIET_TOKEN_PROPERTIES.ok]: dark.ok,
      [QUIET_TOKEN_PROPERTIES.del]: dark.del,
      [QUIET_TOKEN_PROPERTIES.warn]: dark.warn,
    }

    expect(readQuietTokens(element, style(values))).toEqual(dark)
  })

  test("is undefined outside the shell", () => {
    const outside = { closest: (): Root | null => null }

    expect(readQuietTokens(outside, style({}))).toBeUndefined()
  })
})

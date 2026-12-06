/**
 * The language a stored record asks to start in, or `undefined` when the system's applies. `system: false` is a choice.
 * A record without the field predates the setting: a language other than the system's (`detected`) was a choice.
 */
export function storedLocaleValue(raw: string | null | undefined, detected?: string) {
  const locale = raw?.match(/"locale"\s*:\s*"([^"]+)"/)?.[1]

  if (!locale) return

  const system = raw?.match(/"system"\s*:\s*(true|false)/)?.[1]
  const follows = system === undefined ? locale === detected : system === "true"

  return follows ? undefined : locale
}

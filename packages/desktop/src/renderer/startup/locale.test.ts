import { describe, expect, test } from "bun:test"
import { storedLocaleValue } from "./locale-value"

describe("desktop stored locale", () => {
  test("extracts the current locale field and ignores missing locale data", () => {
    expect(storedLocaleValue('{"locale":"fr"}')).toBe("fr")
    expect(storedLocaleValue('{"other":true,"locale" : "zht"}')).toBe("zht")
    expect(storedLocaleValue(null)).toBeUndefined()
    expect(storedLocaleValue("{}")).toBeUndefined()
  })

  test("starts in the chosen language and in none while following the system", () => {
    expect(storedLocaleValue('{"locale":"ru","system":false}', "ru")).toBe("ru")
    expect(storedLocaleValue('{"locale":"ru","system":true}', "en")).toBeUndefined()
  })

  test("reads a record from before the setting as a choice when it differs from the system's language", () => {
    expect(storedLocaleValue('{"locale":"ru"}', "en")).toBe("ru")
    expect(storedLocaleValue('{"locale":"en"}', "en")).toBeUndefined()
  })
})

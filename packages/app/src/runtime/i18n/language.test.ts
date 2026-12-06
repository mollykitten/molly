import { describe, expect, test } from "bun:test"
import { DESKTOP_NATIVE_LOCALES } from "./desktop-native"
import { localizedListParts, richTemplateParts } from "./language"
import { chosenLocale, followsSystem } from "./stored-language"

describe("rich translations", () => {
  test("lets the translated phrase position a rich slot", () => {
    const names = { type: "names" }
    expect(richTemplateParts("Written by {{names}}", { names })).toEqual(["Written by ", names])
    expect(richTemplateParts("{{names}} tarafından yazıldı", { names })).toEqual([names, " tarafından yazıldı"])
  })

  test("keeps list elements intact while localizing punctuation", () => {
    const items = [{ id: 1 }, { id: 2 }, { id: 3 }]
    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- the check is that no element was stringified
    expect(localizedListParts("en", items).filter((part) => typeof part !== "string")).toEqual(items)
  })
})

describe("dictionaries", () => {
  test("are flat string maps in every locale", async () => {
    const modules = await Promise.all(
      DESKTOP_NATIVE_LOCALES.flatMap((locale) => [
        import(`./${locale}`),
        import(`../../../../ui/src/i18n/${locale}`),
      ]),
    )

    const nested = modules.flatMap((module) =>
      // oxlint-disable-next-line anti-slop/no-runtime-typeof -- the check is that no value is nested
      Object.entries<unknown>(module.dict).filter(([, value]) => typeof value !== "string"),
    )

    expect(nested).toEqual([])
  })
})

describe("stored language records", () => {
  test("a record from before the setting keeps a language that differs from the system's as a choice", () => {
    expect(followsSystem({ locale: "ru" }, "en")).toBe(false)
    expect(chosenLocale({ locale: "ru" }, "en")).toBe("ru")
  })

  test("a record from before the setting that equals the system's language follows the system", () => {
    expect(followsSystem({ locale: "en" }, "en")).toBe(true)
    expect(chosenLocale({ locale: "en" }, "en")).toBeUndefined()
  })

  test("an old English choice on a Russian system is still a choice", () => {
    expect(chosenLocale({ locale: "en" }, "ru")).toBe("en")
  })

  test("the system field decides when it is there", () => {
    expect(chosenLocale({ locale: "ru", system: false }, "ru")).toBe("ru")
    expect(chosenLocale({ locale: "ru", system: true }, "en")).toBeUndefined()
    expect(followsSystem({ locale: "en", system: false }, "en")).toBe(false)
  })
})

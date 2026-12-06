import { describe, expect, test } from "bun:test"
import { CHECKS, titleCased } from "./parity-checks"

describe("parity checks", () => {
  test("Title Case is caught after the first word", () => {
    expect(titleCased({ a: "Личный Кабинет", b: "Открыть Файл", c: "Настроить Molly" })).toEqual(["a", "b"])
  })

  test("a capital that starts a sentence, a name or an abbreviation is not Title Case", () => {
    expect(
      titleCased({
        a: "Личный кабинет",
        b: "Файл не найден. Повторите попытку",
        c: "Откройте Claude Code и войдите",
        d: "Открытое ПО",
        e: "Выберите {{name}} из списка",
        f: "Готово: Всё работает",
      }),
    ).toEqual([])
  })

  test("every check passes on a catalog that matches its English one", () => {
    const english = { "a.title": "Open", "a.count.one": "{{count}} file", "a.count.other": "{{count}} files" }
    const russian = {
      "a.title": "Открыть",
      "a.count.one": "{{count}} файл",
      "a.count.few": "{{count}} файла",
      "a.count.many": "{{count}} файлов",
      "a.count.other": "{{count}} файла",
    }

    expect(CHECKS.flatMap((check) => check.run(english, russian, []))).toEqual([])
  })

  test("a missing key, a lost placeholder and an untranslated text are reported", () => {
    const english = { a: "Open {{name}}", b: "Close", c: "Save" }
    const russian = { a: "Открыть", b: "Close" }
    const by = (name: string) => CHECKS.find((check) => check.name.startsWith(name))!.run(english, russian, [])

    expect(by("every English key")).toEqual(["c"])
    expect(by("{{placeholders}}")).toHaveLength(1)
    expect(by("a key that is not translated")).toEqual(["b"])
  })
})

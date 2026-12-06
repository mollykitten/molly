import { describe, expect, test } from "bun:test"

// The plugins Molly adds on top of upstream's keep their Russian catalog in step with the English one, key for key and
// {{placeholder}} for {{placeholder}} (the same rules as packages/app/src/runtime/i18n/parity.test.ts; docs/molly/i18n-ru.md).

const PLUGINS = ["ambient", "team", "goal", "btw", "pairing", "sources", "design", "inspector", "microsoft-office"] as const

type Catalog = Record<string, string>

const placeholders = (value: string) =>
  [...new Set([...value.matchAll(/{{\s*([^}\s]+)\s*}}/g)].map((match) => match[1]))].sort()

function expected(english: Catalog) {
  const keys = new Set<string>()

  for (const key of Object.keys(english)) {
    const match = key.match(/^(.*)\.(one|other)$/)

    if (match && `${match[1]}.one` in english && `${match[1]}.other` in english)
      for (const form of ["one", "few", "many", "other"]) keys.add(`${match[1]}.${form}`)
    else keys.add(key)
  }

  return keys
}

describe.each(PLUGINS)("%s: Russian catalog", (name) => {
  test("has every English key and nothing else", async () => {
    const english: Catalog = (await import(`./${name}/i18n/en`)).default
    const russian: Catalog = (await import(`./${name}/i18n/ru`)).default
    const want = expected(english)

    expect([...want].filter((key) => !(key in russian))).toEqual([])
    expect(Object.keys(russian).filter((key) => !want.has(key))).toEqual([])
  })

  test("keeps the {{placeholders}}", async () => {
    const english: Catalog = (await import(`./${name}/i18n/en`)).default
    const russian: Catalog = (await import(`./${name}/i18n/ru`)).default

    const bad = Object.keys(russian).flatMap((key) => {
      const base = key.replace(/\.(one|few|many|other)$/, "")
      const plural = base !== key && `${base}.one` in english && `${base}.other` in english
      const source = plural ? english[`${base}.${key.endsWith(".one") ? "one" : "other"}`] : english[key]
      const wanted = placeholders(source ?? "")
      const found = placeholders(russian[key])
      // A Russian "one" may say "один" for "{{count}}"; it never names a placeholder English lacks.
      const ok = key.endsWith(".one") && plural ? found.every((item) => wanted.includes(item)) : found.join() === wanted.join()

      return ok ? [] : [`${key}: ${wanted.join()} / ${found.join()}`]
    })

    expect(bad).toEqual([])
  })
})

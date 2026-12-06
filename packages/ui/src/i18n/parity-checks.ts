// The checks that keep a Russian catalog in step with its English one (docs/molly/i18n-ru.md). They are plain functions
// that return what is wrong, so a test in any package can run them: the app dictionary, the ui dictionary and every
// plugin catalog use the same rules.

export type Dictionary = Record<string, string>

/**
 * Keys whose Russian text is the English text on purpose: a name, a product term, a literal that is the same in both
 * languages. Anything else that is not translated fails. The reason is the point: write it. A `prefix` covers a family.
 */
export type Stays = { reason: string; keys?: readonly string[]; prefix?: string }

export const PLURAL_RU = ["one", "few", "many", "other"] as const

/** Proper names that put two capitals in a row, and so are not read as Title Case. */
export const NAMES = [
  "Claude Code",
  "Claude Agent",
  "Extra Usage",
  "Code Mode",
  "OpenCode Go",
  "OpenCode Zen",
  "OpenCode Console",
  "OpenCode Free",
  "Claude Desktop",
  "SIL Open Font License",
  // Windows' own name for File Explorer
  "Проводник",
]

/** What English has that Russian must have as well: a `.one`/`.other` pair becomes `.one`, `.few`, `.many`, `.other`. */
export function expectedKeys(english: Dictionary) {
  const keys = new Set<string>()

  for (const key of Object.keys(english)) {
    const match = key.match(/^(.*)\.(one|other)$/)

    if (match && `${match[1]}.one` in english && `${match[1]}.other` in english) {
      for (const form of PLURAL_RU) keys.add(`${match[1]}.${form}`)
      continue
    }

    keys.add(key)
  }

  return keys
}

export function placeholders(value: string) {
  return [...new Set([...value.matchAll(/{{\s*([^}\s]+)\s*}}/g)].map((match) => match[1]))].sort()
}

/** The English text a Russian key answers: a plural form is compared with the English form of the same kind. */
export function source(english: Dictionary, key: string) {
  const match = key.match(/^(.*)\.(one|few|many|other)$/)

  if (match && `${match[1]}.one` in english && `${match[1]}.other` in english)
    return { value: english[`${match[1]}.${match[2] === "one" ? "one" : "other"}`], plural: match[2] }

  return { value: english[key], plural: undefined }
}

export const covers = (entry: Stays, key: string) =>
  entry.keys?.includes(key) === true || (entry.prefix !== undefined && key.startsWith(entry.prefix))

/** A value with no Latin word of its own (a number, a symbol, a placeholder) is the same in every language. */
export function hasWords(value: string) {
  return /[A-Za-z]{2,}/.test(value.replace(/{{[^}]+}}/g, "").replace(/`[^`]*`/g, ""))
}

/**
 * Keys of a Russian text that capitalizes a word in the middle of a phrase ("Личный Кабинет"). The first word of a
 * sentence may be capitalized; so may a name on `NAMES`, a Latin word, and an abbreviation ("ПО").
 */
export function titleCased(russian: Dictionary) {
  const plain = (value: string) =>
    NAMES.reduce((text, name) => text.replaceAll(name, "1"), value.replace(/{{[^}]+}}/g, "1")).replace(
      /(^|[.!?…:]\s+)\p{Lu}(\p{Ll}*)/gu,
      "$1x$2",
    )

  return Object.keys(russian).filter((key) => /\p{L} [А-ЯЁ][а-яё]+/u.test(plain(russian[key])))
}

export type Check = { name: string; run: (english: Dictionary, russian: Dictionary, allow: readonly Stays[]) => string[] }

/** Every check a Russian catalog has to pass. `run` returns the problems; an empty list is a pass. */
export const CHECKS: readonly Check[] = [
  {
    name: "every English key has a Russian one",
    run: (english, russian) => [...expectedKeys(english)].filter((key) => !(key in russian)),
  },
  {
    name: "Russian has nothing English does not (a plural form is the only exception)",
    run: (english, russian) => {
      const want = expectedKeys(english)

      return Object.keys(russian).filter((key) => !want.has(key))
    },
  },
  {
    name: "{{placeholders}} are the same",
    run: (english, russian) => {
      const want = expectedKeys(english)

      return Object.keys(russian).flatMap((key) => {
        if (!want.has(key)) return []

        const { value, plural } = source(english, key)
        const found = placeholders(russian[key])
        const wanted = placeholders(value)

        // A Russian "one" may say "один навык" for "{{count}} skill"; it still never names a placeholder English lacks.
        const ok =
          plural === "one"
            ? found.every((name) => wanted.includes(name))
            : JSON.stringify(found) === JSON.stringify(wanted)

        return ok ? [] : [`${key}: English {{${wanted.join("}} {{")}}}, Russian {{${found.join("}} {{")}}}`]
      })
    },
  },
  {
    name: "a plural form that counts keeps {{count}}",
    run: (english, russian) =>
      Object.keys(english)
        .filter((key) => key.endsWith(".other") && english[key].includes("{{count}}"))
        .flatMap((key) => PLURAL_RU.map((form) => key.replace(/\.other$/, `.${form}`)))
        .filter((key) => key in russian && !key.endsWith(".one") && !russian[key].includes("{{count}}")),
  },
  {
    name: "a key that is not translated is on the allowlist",
    run: (english, russian, allow) =>
      sameAsEnglish(english, russian).filter((key) => !allow.some((entry) => covers(entry, key))),
  },
  {
    name: "the allowlist has no dead entries",
    // An entry that no longer matches anything was translated since: it comes off the list.
    run: (english, russian, allow) => {
      const same = sameAsEnglish(english, russian)

      return allow.flatMap((entry) => (same.some((key) => covers(entry, key)) ? [] : [entry.reason]))
    },
  },
  {
    name: "only the product's own name is Molly: OpenCode appears in Russian only where it does in English",
    run: (english, russian) =>
      Object.keys(russian).filter(
        (key) => /OpenCode/i.test(russian[key]) && !/OpenCode/i.test(source(english, key).value ?? ""),
      ),
  },
  {
    name: "a phrase starts with a capital and goes on in lower case (no Title Case)",
    run: (_english, russian) => titleCased(russian),
  },
]

function sameAsEnglish(english: Dictionary, russian: Dictionary) {
  return Object.keys(russian).filter((key) => {
    const { value } = source(english, key)

    return value !== undefined && russian[key] === value && hasWords(value)
  })
}

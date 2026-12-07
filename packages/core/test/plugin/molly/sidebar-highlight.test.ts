import { describe, expect, test } from "bun:test"
import { SidebarSearch } from "@opencode/core/plugin/molly/sidebar-search"

const marked = (text: string, query: string) => SidebarSearch.ranges(text, query).map(([from, to]) => text.slice(from, to))

describe("search expression", () => {
  test("a plain query asks for every word, only the last one by prefix as it is typed", () => {
    expect(SidebarSearch.expression("walrus mig")).toBe('"walrus" "mig"*')
    expect(SidebarSearch.expression("  Hóa  đơn ")).toBe('"hóa" "dơn"*')
  })

  test("a last word of one character is exact: its prefix would match half the index", () => {
    expect(SidebarSearch.expression("walrus a")).toBe('"walrus" "a"')
    expect(SidebarSearch.expression("a")).toBe('"a"')
    expect(SidebarSearch.expression("ab")).toBe('"ab"*')
  })

  test("leaves accents to the index's tokenizer: Cyrillic й keeps its letter", () => {
    expect(SidebarSearch.expression("сайд")).toBe('"сайд"*')
  })

  test("a query with quotes, a star or an operator is the person's own", () => {
    expect(SidebarSearch.expression('"exact phrase"')).toBe('"exact phrase"')
    expect(SidebarSearch.expression("migrat*")).toBe("migrat*")
    expect(SidebarSearch.expression("a OR b")).toBe("a OR b")
  })

  test("a query that is half typed is searched as its plain words, not handed to FTS5 broken", () => {
    expect(SidebarSearch.expression('"abc')).toBe('"abc"*')
    expect(SidebarSearch.expression("NOT")).toBeUndefined()
    expect(SidebarSearch.expression("a AND")).toBe('"a"')
    expect(SidebarSearch.expression("AND a")).toBe('"a"')
    expect(SidebarSearch.expression("a AND OR b")).toBe('"a" "b"')
    expect(SidebarSearch.expression("title:x")).toBe('"title" "x"')
    expect(SidebarSearch.expression("(a OR b")).toBe('"a" "b"')
    expect(SidebarSearch.expression("x^2")).toBe('"x" "2"')
  })

  test("a complete query with operators, quotes or a star is still the person's own", () => {
    expect(SidebarSearch.expression('"a b" OR c*')).toBe('"a b" OR c*')
    expect(SidebarSearch.expression("a NOT b")).toBe("a NOT b")
  })

  test("a query without a word asks for nothing", () => {
    expect(SidebarSearch.expression("   ")).toBeUndefined()
    expect(SidebarSearch.expression(" -- ")).toBeUndefined()
    expect(SidebarSearch.expression("and or not")).toBeUndefined()
  })
})

describe("highlight ranges", () => {
  test("marks each whole word that starts with a query word, ignoring case", () => {
    expect(marked("Walrus migration plan, the walrusses migrate", "walrus mig")).toEqual(["Walrus", "migration", "walrusses", "migrate"])
  })

  test("finds a word by its stem the way the index does", () => {
    expect(marked("She is running tests; the runner ran", "run")).toEqual(["running", "runner"])
    expect(marked("it runs every evening", "running")).toEqual(["runs"])
  })

  test("folds accents and extra letters but reports offsets in the original text", () => {
    const text = "Check Łódź Straße and hóa đơn: Résumé"
    expect(marked(text, "strasse")).toEqual(["Straße"])
    expect(marked(text, "hoa")).toEqual(["hóa"])
    expect(marked(text, "resume")).toEqual(["Résumé"])
    expect(marked(text, "lodz")).toEqual(["Łódź"])
  })

  test("works on Cyrillic and on characters outside the first plane", () => {
    expect(marked("Сайдбар для многих сессий", "сайд")).toEqual(["Сайдбар"])
    const text = "😀 emoji then walrus"
    const [range] = SidebarSearch.ranges(text, "walrus")
    expect(text.slice(range![0], range![1])).toBe("walrus")
  })

  test("returns nothing for operators, punctuation and short unrelated words", () => {
    expect(SidebarSearch.ranges("and or not", "and or not")).toEqual([])
    expect(SidebarSearch.ranges("whatever", "--")).toEqual([])
    expect(SidebarSearch.ranges("nothing here", "walrus")).toEqual([])
  })
})

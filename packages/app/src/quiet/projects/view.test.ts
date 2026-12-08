import { describe, expect, test } from "bun:test"
import { acmeKit, damagedList, docs, emptyList, known, list, models, presets } from "./fixture"
import {
  checkForm,
  formFromRow,
  importOutcome,
  importable,
  initialSelection,
  modelChoices,
  modelRef,
  presetSummary,
  projectRows,
  renamed,
  rowSummary,
  selectedKeys,
  settingsFromForm,
  toggled,
  withModel,
  type SummaryLabels,
} from "./view"

const labels: SummaryLabels = {
  folders: (count) => `+${count} ${count === 1 ? "folder" : "folders"}`,
  worktree: "Worktree",
  direct: "Local",
}

const row = (projectID: string) => projectRows(list, known).find((item) => item.projectID === projectID)!

describe("projectRows", () => {
  test("the projects with settings first in the server's order, then the others by name", () => {
    expect(projectRows(list, known).map((item) => [item.projectID, item.settings !== undefined])).toEqual([
      ["prj-acme-kit", true],
      ["prj-docs", true],
      ["prj-notes", false],
    ])
    expect(projectRows(emptyList, known).map((item) => item.projectID)).toEqual(["prj-acme-kit", "prj-docs", "prj-notes"])
    expect(projectRows(damagedList, [])).toEqual([])
  })

  test("a project with settings keeps the name the server knows it by", () => {
    expect(row("prj-acme-kit").name).toBe("Acme kit")
    expect(projectRows({ ...list, projects: [{ ...docs }] }, [{ projectID: "prj-docs", directory: "~/dev/molly-docs", name: "Docs" }])[0]?.name).toBe("Docs")
  })

  test("the summary line is folder, extra folders, worktree or local; a project without settings shows the defaults", () => {
    expect(rowSummary(row("prj-acme-kit"), list.defaults, labels)).toBe("~/dev/acme-kit · +2 folders · Worktree")
    expect(rowSummary(row("prj-docs"), list.defaults, labels)).toBe("~/dev/molly-docs · Worktree")
    expect(rowSummary(row("prj-notes"), list.defaults, labels)).toBe("~/Documents/Notes · Local")
    expect(rowSummary(row("prj-notes"), { worktree: true }, labels)).toBe("~/Documents/Notes · Worktree")
  })

  test("a preset reads the same way", () => {
    expect(presetSummary(presets.presets[0]!, labels)).toBe("~/dev/acme-kit · +1 folder · Worktree")
  })
})

describe("models", () => {
  test("a model id may hold slashes: the provider is what comes before the first", () => {
    expect(modelRef("openrouter/z-ai/glm-5.3")).toEqual({ providerID: "openrouter", id: "z-ai/glm-5.3" })
    expect(modelRef("anthropic/claude-opus-5-5")).toEqual({ providerID: "anthropic", id: "claude-opus-5-5" })
    expect(modelRef("nothing")).toBeUndefined()
    expect(modelRef("/x")).toBeUndefined()
    expect(modelRef("x/")).toBeUndefined()
  })

  test("the choices carry the names of the model's variants", () => {
    expect(modelChoices([{ provider: { id: "anthropic" }, id: "opus", variants: { low: {}, high: {} } }, { provider: { id: "z" }, id: "m" }])).toEqual([
      { value: "anthropic/opus", label: "anthropic/opus", variants: ["low", "high"] },
      { value: "z/m", label: "z/m", variants: [] },
    ])
  })

  test("another model keeps the effort only if it has it", () => {
    const form = formFromRow(row("prj-acme-kit"), list.defaults)

    expect(form.variant).toBe("high")
    expect(withModel(form, "anthropic/claude-sonnet-5-5", models).variant).toBe("high")
    expect(withModel(form, "claude-agent/sonnet", models).variant).toBeNull()
    expect(withModel(form, null, models)).toMatchObject({ model: null, variant: null })
  })
})

describe("the editor form", () => {
  test("a project's settings become a form and back as they were", () => {
    expect(settingsFromForm(formFromRow(row("prj-acme-kit"), list.defaults))).toEqual(acmeKit.settings)
    expect(settingsFromForm(formFromRow(row("prj-docs"), list.defaults))).toEqual(docs.settings)
  })

  test("the form shows the main folder's worktree and base, an extra folder's from its folder settings", () => {
    const form = formFromRow(row("prj-acme-kit"), list.defaults)

    expect(form).toMatchObject({ directory: "~/dev/acme-kit", name: "Acme kit", saved: true })
    expect(form.main).toEqual({ worktree: true, branch: "dev" })
    expect(form.extra).toEqual([
      { path: "~/dev/acme-core", worktree: true, branch: "main" },
      { path: "~/dev/acme-proxy", worktree: false, branch: "" },
    ])
    expect(form.model).toBe("anthropic/claude-opus-5-5")
  })

  test("a project without settings starts from the defaults", () => {
    const defaults = { worktree: true, model: { providerID: "anthropic", id: "claude-sonnet-5-5" }, variant: "low" }
    const form = formFromRow(row("prj-notes"), defaults)

    expect(form).toMatchObject({ saved: false, name: "", main: { worktree: true, branch: "" }, extra: [], model: "anthropic/claude-sonnet-5-5", variant: "low" })
  })

  test("the main folder's settings never go to the folder settings, and a branch without a worktree is not sent", () => {
    const form = {
      ...formFromRow(row("prj-notes"), list.defaults),
      main: { worktree: false, branch: "dev" },
      extra: [
        { path: "/b", worktree: true, branch: "main" },
        { path: "/c", worktree: true, branch: "  " },
        { path: "/d", worktree: false, branch: "x" },
      ],
    }

    expect(settingsFromForm(form)).toEqual({
      additionalFolders: ["/b", "/c", "/d"],
      folderSettings: { "/b": { worktree: true, branch: "main" }, "/c": { worktree: true } },
      worktree: false,
    })
  })

  test("only a changed, non-empty name is sent", () => {
    const form = formFromRow(row("prj-acme-kit"), list.defaults)

    expect(renamed(form)).toBeUndefined()
    expect(renamed({ ...form, name: " Acme " })).toBe("Acme")
    expect(renamed({ ...form, name: "  " })).toBeUndefined()
  })
})

describe("checkForm", () => {
  const good = formFromRow(row("prj-notes"), list.defaults)

  test("a good form has no problem", () => {
    expect(checkForm(good)).toBeUndefined()
    expect(checkForm(formFromRow(row("prj-acme-kit"), list.defaults))).toBeUndefined()
  })

  test("every extra folder needs a path", () => {
    expect(checkForm({ ...good, extra: [{ path: "", worktree: false, branch: "" }] })).toEqual({ kind: "folder" })
  })

  test("checks the branch the way git does, where a worktree uses it", () => {
    expect(checkForm({ ...good, main: { worktree: true, branch: "two words" } })).toEqual({ kind: "branch", folder: "main", branch: "two words", reason: "space" })
    expect(checkForm({ ...good, extra: [{ path: "/b", worktree: true, branch: "a..b" }] })).toEqual({ kind: "branch", folder: 0, branch: "a..b", reason: "dots" })
  })

  test("an empty branch is fine, and so is a bad one nobody uses", () => {
    expect(checkForm({ ...good, main: { worktree: true, branch: "" } })).toBeUndefined()
    expect(checkForm({ ...good, main: { worktree: false, branch: "two words" } })).toBeUndefined()
    expect(checkForm({ ...good, main: { worktree: true, branch: "fix/vpn-timeout" } })).toBeUndefined()
  })
})

describe("import selection", () => {
  const all = presets.presets

  test("nothing starts ticked, whatever could be imported: the folders become writable for the agent", () => {
    expect(all.map(importable)).toEqual([true, true, false])
    expect([...initialSelection(all)]).toEqual([])
    expect(selectedKeys(all, initialSelection(all))).toEqual([])
  })

  test("a click ticks and unticks, and one with a problem does nothing", () => {
    const start = new Set(["claude:work", "claude:docs"])
    const off = toggled(start, all[0]!)

    expect([...off]).toEqual(["claude:docs"])
    expect([...toggled(off, all[0]!)].sort()).toEqual(["claude:docs", "claude:work"])
    expect([...toggled(start, all[2]!)]).toEqual([...start])
    expect([...toggled(new Set(), all[0]!)]).toEqual(["claude:work"])
    expect(start.has("claude:work")).toBe(true)
  })

  test("the keys to import follow the list's order and leave a key with a problem out", () => {
    expect(selectedKeys(all, new Set(["claude:docs", "claude:work", "claude:old"]))).toEqual(["claude:work", "claude:docs"])
    expect(selectedKeys(all, new Set())).toEqual([])
  })

  test("the outcome counts the imported and names what was left out", () => {
    expect(
      importOutcome({
        imported: [acmeKit],
        skipped: [{ key: "claude:old", name: "Old prototype", reason: "The folder is gone." }],
      }),
    ).toEqual({ imported: 1, skipped: [{ name: "Old prototype", reason: "The folder is gone." }] })
  })
})

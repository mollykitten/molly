import { describe, expect, test } from "bun:test"
import { damagedList, docs, emptyList, environment, kittencore, list, models, presets, sotaClient } from "./fixture"
import {
  blankForm,
  checkForm,
  copyName,
  duplicateOf,
  environmentRows,
  formFromEnvironment,
  formFromLocal,
  importOutcome,
  importable,
  initialSelection,
  inputFromForm,
  modelChoices,
  modelRef,
  presetSummary,
  rowSummary,
  selectedKeys,
  settingsFromForm,
  toggled,
  withModel,
  type SummaryLabels,
} from "./view"

const labels: SummaryLabels = {
  projectFolder: "the project's folder",
  folders: (count) => `+${count} ${count === 1 ? "folder" : "folders"}`,
  worktree: "Worktree",
  direct: "Local",
}

describe("environmentRows", () => {
  test("Local first and built in, then the environments in the order the server gave", () => {
    const rows = environmentRows(list)

    expect(rows.map((row) => [row.id, row.builtin])).toEqual([
      ["local", true],
      ["env-sota", false],
      ["env-kitten", false],
      ["env-docs", false],
    ])
    expect(environmentRows(emptyList).map((row) => row.id)).toEqual(["local"])
    expect(environmentRows(damagedList)).toHaveLength(1)
  })

  test("the summary line is folder, extra folders, worktree or local", () => {
    const rows = environmentRows(list)

    expect(rowSummary(rows[0]!, labels)).toBe("the project's folder · Local")
    expect(rowSummary(rows[1]!, labels)).toBe("~/dev/sota-client · +2 folders · Worktree")
    expect(rowSummary(rows[2]!, labels)).toBe("~/dev/kittencore · +1 folder · Local")
    expect(rowSummary(rows[3]!, labels)).toBe("~/dev/molly-docs · Worktree")
    expect(rowSummary({ ...rows[0]!, worktree: true }, labels)).toBe("the project's folder · Worktree")
  })

  test("a preset reads the same way", () => {
    expect(presetSummary(presets.presets[0]!, labels)).toBe("~/dev/sota-client · +1 folder · Worktree")
  })
})

describe("copyName", () => {
  test("is the name and copy when that is free", () => {
    expect(copyName("Work", ["Work", "Docs"])).toBe("Work copy")
  })

  test("counts on when copies exist, without regard to case", () => {
    expect(copyName("Work", ["Work", "work copy"])).toBe("Work copy 2")
    expect(copyName("Work", ["Work", "Work copy", "WORK COPY 2"])).toBe("Work copy 3")
  })

  test("the built-in name counts as taken", () => {
    expect(copyName("Local", [])).toBe("Local copy")
    expect(copyName("Loc", ["Local copy"])).toBe("Loc copy")
  })
})

describe("duplicateOf", () => {
  const copy = duplicateOf(sotaClient, list)

  test("has no id, a free name, and the same folders and settings", () => {
    expect(copy.id).toBeUndefined()
    expect(copy.name).toBe("Sota client copy")
    expect(copy.target).toEqual(sotaClient.target)
    expect(copy.settings).toEqual(sotaClient.settings)
  })

  test("shares nothing with the original", () => {
    expect(copy.target.additionalFolders).not.toBe(sotaClient.target.additionalFolders)
    expect(copy.target.folderSettings).not.toBe(sotaClient.target.folderSettings)
    expect(copy.settings).not.toBe(sotaClient.settings)
  })

  test("a second copy takes the next free name", () => {
    const taken = { ...list, environments: [...list.environments, environment({ id: "c", name: "Sota client copy" })] }

    expect(duplicateOf(sotaClient, taken).name).toBe("Sota client copy 2")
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
    const form = formFromEnvironment(sotaClient)

    expect(form.variant).toBe("high")
    expect(withModel(form, "anthropic/claude-sonnet-5-5", models).variant).toBe("high")
    expect(withModel(form, "claude-agent/sonnet", models).variant).toBeNull()
    expect(withModel(form, null, models)).toMatchObject({ model: null, variant: null })
  })
})

describe("the editor form", () => {
  test("an environment becomes a form and back as it was", () => {
    expect(inputFromForm(formFromEnvironment(sotaClient))).toEqual({
      id: "env-sota",
      name: "Sota client",
      target: sotaClient.target,
      settings: sotaClient.settings,
    })
    expect(inputFromForm(formFromEnvironment(kittencore))).toEqual({
      id: "env-kitten",
      name: "KittenCore",
      target: kittencore.target,
      settings: kittencore.settings,
    })
  })

  test("the form shows the main folder's worktree and base from the settings, an extra folder's from its folder settings", () => {
    const form = formFromEnvironment(sotaClient)

    expect(form.main).toEqual({ path: "~/dev/sota-client", worktree: true, branch: "dev" })
    expect(form.extra).toEqual([
      { path: "~/dev/kittencore", worktree: true, branch: "main" },
      { path: "~/dev/sing-box", worktree: false, branch: "" },
    ])
    expect(form.model).toBe("anthropic/claude-opus-5-5")
    expect(form.variant).toBe("high")
  })

  test("a new environment has no id and nothing chosen", () => {
    const form = blankForm()

    expect(form.id).toBeUndefined()
    expect(inputFromForm({ ...form, name: " Work ", main: { ...form.main, path: " /dev/work " } })).toEqual({
      name: "Work",
      target: { kind: "local", cwd: "/dev/work", additionalFolders: [], folderSettings: {} },
      settings: { worktree: false },
    })
  })

  test("the main folder's settings never go to the folder settings, and an extra folder's never to the settings", () => {
    const form = {
      ...blankForm(),
      name: "x",
      main: { path: "/a", worktree: true, branch: "dev" },
      extra: [{ path: "/b", worktree: true, branch: "main" }],
    }

    const input = inputFromForm(form)

    expect(input.settings).toEqual({ worktree: true, branch: "dev" })
    expect(input.target.folderSettings).toEqual({ "/b": { worktree: true, branch: "main" } })
  })

  test("a branch without a worktree is not sent, and an empty branch is left out", () => {
    const form = {
      ...blankForm(),
      name: "x",
      main: { path: "/a", worktree: false, branch: "dev" },
      extra: [
        { path: "/b", worktree: false, branch: "main" },
        { path: "/c", worktree: true, branch: "  " },
      ],
    }

    const input = inputFromForm(form)

    expect(input.settings).toEqual({ worktree: false })
    expect(input.target.folderSettings).toEqual({ "/c": { worktree: true } })
    expect(input.target.additionalFolders).toEqual(["/b", "/c"])
  })

  test("the agent a file names survives an edit, and an unchanged form changes nothing", () => {
    const form = formFromEnvironment(sotaClient)

    expect(inputFromForm({ ...form, name: "Renamed" }).settings.agent).toBe("molly")
    expect(inputFromForm({ ...form, model: null, variant: null }).settings).toEqual({ agent: "molly", worktree: true, branch: "dev" })
  })

  test("Local is edited as settings only", () => {
    const local = { ...list.local, settings: { worktree: true, branch: "dev", agent: "scout", model: { providerID: "openrouter", id: "z-ai/glm-5.3" }, variant: "x" } }
    const form = formFromLocal(local)

    expect(form).toMatchObject({ local: true, id: "local", name: "Local", model: "openrouter/z-ai/glm-5.3" })
    expect(settingsFromForm(form)).toEqual(local.settings)
    expect(checkForm({ ...form, main: { ...form.main, path: "" } })).toBeUndefined()
  })
})

describe("checkForm", () => {
  const good = { ...blankForm(), name: "Work", main: { path: "/dev/work", worktree: false, branch: "" } }

  test("a good form has no problem", () => {
    expect(checkForm(good)).toBeUndefined()
    expect(checkForm(formFromEnvironment(sotaClient))).toBeUndefined()
    expect(checkForm(formFromEnvironment(docs))).toBeUndefined()
  })

  test("needs a name and a main folder", () => {
    expect(checkForm({ ...good, name: "  " })).toEqual({ kind: "name" })
    expect(checkForm({ ...good, main: { ...good.main, path: " " } })).toEqual({ kind: "folder" })
    expect(checkForm({ ...good, extra: [{ path: "", worktree: false, branch: "" }] })).toEqual({ kind: "folder" })
  })

  test("checks the branch the way git does, where a worktree uses it", () => {
    expect(checkForm({ ...good, main: { path: "/a", worktree: true, branch: "two words" } })).toEqual({
      kind: "branch",
      folder: "main",
      branch: "two words",
      reason: "space",
    })
    expect(checkForm({ ...good, extra: [{ path: "/b", worktree: true, branch: "a..b" }] })).toEqual({
      kind: "branch",
      folder: 0,
      branch: "a..b",
      reason: "dots",
    })
  })

  test("an empty branch is fine, and so is a bad one nobody uses", () => {
    expect(checkForm({ ...good, main: { path: "/a", worktree: true, branch: "" } })).toBeUndefined()
    expect(checkForm({ ...good, main: { path: "/a", worktree: false, branch: "two words" } })).toBeUndefined()
    expect(checkForm({ ...good, main: { path: "/a", worktree: true, branch: "fix/vpn-timeout" } })).toBeUndefined()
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
        imported: [sotaClient],
        skipped: [{ key: "claude:old", name: "Old prototype", reason: "The folder is gone." }],
      }),
    ).toEqual({ imported: 1, skipped: [{ name: "Old prototype", reason: "The folder is gone." }] })
  })
})

import { createSignal } from "solid-js"
import { Frame } from "./fixture/frame"
import type { Environment, EnvironmentInput, List } from "./environments/client"
import { QuietEnvironments, noEnvironmentsActions, type EnvironmentsActions, type Mode } from "./environments/page"
import { damagedList, emptyList, environment, environmentsNav, list, models, presets, acmeKit } from "./environments/fixture"
import { formFromEnvironment, formFromLocal } from "./environments/view"

// Settings → Environments on invented content: no server, the real components. `?globals=theme:dark|light` picks the scheme.
// The states without a click are what `quiet-fidelity/shots-worktrees.mjs` photographs (environments-list, -editor, -import).

export default {
  title: "Quiet/Settings Environments",
  id: "quiet-settings-environments",
  parameters: { layout: "fullscreen" },
}

const topbar = { type: "title", text: "Settings", suffix: "Environments" } as const

// The repositories the invented folders are in: acme-core lives in the acme-kit-core repository, the rest are their own.
const REPOS = new Map([
  ["~/dev/acme-core", "acme-kit-core"],
  ["~/dev/acme-kit", "acme-kit"],
  ["~/dev/acme-proxy", "acme-proxy"],
])

function Page(props: { list: List; initial?: Mode; actions?: EnvironmentsActions; canPick?: boolean }) {
  return (
    <Frame screen="settings" page="environments" topbar={topbar} nav={environmentsNav}>
      <QuietEnvironments
        list={props.list}
        models={models}
        canPick={props.canPick ?? true}
        initial={props.initial}
        actions={props.actions ?? noEnvironmentsActions}
        repo={(path) => REPOS.get(path)}
      />
    </Frame>
  )
}

// What the system's folder dialog would answer, one after the other.
const FOLDERS = ["~/dev/acme-proxy", "~/dev/molly-docs", "~/dev/kitten-infra", "~/dev/acme-kit-server"]

/** Local and three environments, the last used first. */
export const EnvironmentsList = {
  render: () => <Page list={list} />,
}

/** Nothing saved yet: Local alone, and what that means. */
export const EnvironmentsEmpty = {
  render: () => <Page list={emptyList} />,
}

/** The file cannot be read: its own message, and every button that writes is off. */
export const EnvironmentsDamaged = {
  render: () => <Page list={damagedList} />,
}

/** An environment with two extra folders (one in a worktree of its own base), a model and an effort. */
export const EnvironmentsEditor = {
  render: () => <Page list={list} initial={{ type: "edit", form: formFromEnvironment(acmeKit) }} />,
}

/** The built-in Local: worktree, model and effort only. */
export const EnvironmentsLocal = {
  render: () => (
    <Page
      list={list}
      initial={{ type: "edit", form: formFromLocal({ ...list.local, settings: { worktree: true, branch: "dev" } }) }}
    />
  ),
}

/** Claude Desktop's presets: two to tick, one that cannot be imported, one that is not offered. */
export const EnvironmentsImport = {
  render: () => (
    <Page
      list={list}
      initial={{ type: "import" }}
      actions={{ ...noEnvironmentsActions, presets: async () => presets }}
    />
  ),
}

/** The page on a memory instead of a server: create, edit, duplicate, delete and import change the list, as the server would answer. */
export const EnvironmentsInteractive = {
  render: () => {
    const [current, setCurrent] = createSignal<List>(list)
    let next = 0
    let picked = 0

    const store = (environments: readonly Environment[], local = current().local) => {
      setCurrent({
        ...current(),
        local,
        environments: [...environments].sort((a, b) => b.lastUsedAt - a.lastUsedAt || a.name.localeCompare(b.name)),
      })
    }

    const refuse = (message: string): never => {
      throw new Error(message)
    }

    const saved = (input: EnvironmentInput): Environment => {
      const clash = current().environments.find((item) => item.id !== input.id && item.name.toLowerCase() === input.name.toLowerCase())

      if (clash) refuse(`Another environment is already called "${clash.name}".`)

      const now = Date.now()
      const before = current().environments.find((item) => item.id === input.id)

      return { id: input.id ?? `env-${++next}`, createdAt: before?.createdAt ?? now, lastUsedAt: now, name: input.name, target: input.target, settings: input.settings }
    }

    const actions: EnvironmentsActions = {
      save: async (input) => {
        const item = saved(input)

        store([...current().environments.filter((other) => other.id !== item.id), item])
      },
      setLocal: async (settings) => store(current().environments, { ...current().local, settings }),
      remove: async (id) => store(current().environments.filter((item) => item.id !== id)),
      presets: async () => presets,
      importKeys: async (keys) => {
        const chosen = presets.presets.filter((preset) => keys.includes(preset.key))

        const imported = chosen.map((preset) =>
          environment({
            id: `env-import-${preset.key}`,
            name: preset.name,
            lastUsedAt: Date.now(),
            target: { kind: "local", cwd: preset.cwd, additionalFolders: [...preset.additionalFolders], folderSettings: {} },
            settings: { worktree: preset.worktree },
          }),
        )

        store([...current().environments, ...imported])

        return { imported, skipped: [] }
      },
      pickFolder: async () => FOLDERS[picked++ % FOLDERS.length],
    }

    return <Page list={current()} actions={actions} />
  },
}

/** Without the system's folder dialog (the web build) a path is typed. */
export const EnvironmentsTypedPaths = {
  render: () => <Page list={list} canPick={false} initial={{ type: "edit", form: formFromEnvironment(acmeKit) }} />,
}

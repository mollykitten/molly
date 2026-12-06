import { createMemo, createResource, createSignal, onCleanup, onMount } from "solid-js"
import { Option, Schema } from "effect"
import { isRpcError } from "@opencode/client/promise"
import { MollySettings } from "@opencode/schema/molly-settings"
import { displayName } from "@opencode/ui/project-avatar"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useGlobal } from "@/runtime/server/runtime"
import { useSettingsSurface } from "@/settings/surface"
import { whenAvailable } from "./retry"
import type { BenchProps, BenchRunRow, DecisionRow, DeveloperSandboxProps, SafetyActions, SafetyProps } from "./model"

/** The server the settings screen shows, its client, and the molly.settings RPC on it. */
export function useSettingsRpc() {
  const surface = useSettingsSurface()
  const global = useGlobal()

  const ctx = createMemo(() => {
    const entry = surface.server()

    return entry ? global.serverCtx(entry.key) : undefined
  })

  const rpc = createMemo(() => ctx()?.sdk.api.rpc(MollySettings.Definition))

  return { surface, ctx, rpc }
}

const decodeFailure = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }))

/** What a failed call says: an RPC error or an Error carries `message`; anything else is shown as it is. */
export const messageOf = (failure: Parameters<typeof decodeFailure>[0]) =>
  Option.match(decodeFailure(failure), { onNone: () => String(failure), onSome: (value) => value.message })

/**
 * Why a page could not be read, for its error line: the failure's own message, or, when the server gave none ("Unknown error",
 * nothing at all), that it did not answer.
 */
export const reasonOf = (t: (key: "quiet.settings.noAnswer") => string, failure: Parameters<typeof decodeFailure>[0]) => {
  const message = messageOf(failure).trim()

  return !message || /^(unknown error|error)$/i.test(message) ? t("quiet.settings.noAnswer") : message
}

/** A resource's value, or nothing while it loads or after it failed: reading a failed resource would throw. */
export const settled = <T>(resource: { readonly error: unknown; (): T | undefined }) => (resource.error ? undefined : resource())

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

/** The directory the verify profile belongs to: the one picked, else the project of the tab Settings opened from. */
export function useProjectDirectory() {
  const { surface, ctx } = useSettingsRpc()
  const [picked, setPicked] = createSignal<string>()

  const projects = createMemo(
    () => ctx()?.projects.list().map((project) => ({ key: project.worktree, name: displayName(project) })) ?? [],
  )

  const fromRoute = createMemo(() => {
    const route = surface.route()
    const entry = ctx()

    if (!entry) return undefined
    const directory = route.type === "session" ? entry.data.session.get(route.sessionId)?.location.directory : undefined

    return directory ? (entry.projects.forDirectory(directory)?.worktree ?? directory) : undefined
  })

  const directory = createMemo(() => picked() ?? fromRoute() ?? projects()[0]?.key)

  return { projects, directory, setPicked }
}

/** Everything the Safety page shows, read from and written to the server's molly.settings RPC. */
export function createSafetyData() {
  const t = useLanguage().t
  const platform = usePlatform()
  const { ctx, rpc } = useSettingsRpc()
  const { projects, directory, setPicked } = useProjectDirectory()
  const [filter, setFilter] = createSignal<MollySettings.DecisionFilter>("all")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()

  // Without a project the call has no location of its own, and the server answers for its default one.
  const location = () => {
    const where = directory()

    return where ? { location: { directory: where } } : {}
  }

  const [safety, { mutate, refetch: reload }] = createResource(
    () => {
      const client = rpc()

      return client ? { client, where: directory() } : undefined
    },
    (key) => whenAvailable(() => key.client.safety({}, key.where ? { location: { directory: key.where } } : {})),
  )

  const [decisions, { refetch: reloadDecisions }] = createResource(
    () => {
      const client = rpc()

      return client ? { client, filter: filter() } : undefined
    },
    async (key): Promise<DecisionRow[]> => {
      const answer = await whenAvailable(() => key.client.decisions({ filter: key.filter, limit: 50 }))

      return answer.items.map((item, index) => ({
        key: `${item.time}-${index}`,
        time: clock.format(item.time),
        verdict: item.verdict,
        rule: item.rule,
        command: item.command,
        agent: item.agent,
      }))
    },
  )

  // The log grows while agents work; look again when the window comes back to the foreground.
  onMount(() => {
    const refresh = () => document.visibilityState === "visible" && void reloadDecisions()

    document.addEventListener("visibilitychange", refresh)
    onCleanup(() => document.removeEventListener("visibilitychange", refresh))
  })

  const write = async (call: (client: NonNullable<ReturnType<typeof rpc>>) => Promise<MollySettings.Safety>) => {
    const client = rpc()

    if (!client || busy()) return
    setBusy(true)
    setError(undefined)

    try {
      mutate(await call(client))
      void reloadDecisions()
    } catch (failure) {
      const stale = isRpcError(failure) && failure.type === "stale"

      setError(stale ? t("quiet.safety.error.stale") : t("quiet.safety.error.write", { reason: messageOf(failure) }))

      if (stale) void reload()
    } finally {
      setBusy(false)
    }
  }

  const canOpen = () => !!platform.openPath && ctx()?.isLocal === true

  const actions: SafetyActions = {
    setDefaultMode: (defaultMode) => void write((client) => client.updateSandbox({ patch: { defaultMode } }, location())),
    setSandboxOff: (sandboxOff) => void write((client) => client.updateSandbox({ patch: { sandboxOff } }, location())),
    setNetwork: (network) => void write((client) => client.updateSandbox({ patch: { network } }, location())),
    setKeychain: (keychain) => void write((client) => client.updateSandbox({ patch: { keychain } }, location())),
    setGrayCases: (grayCases) => void write((client) => client.updateSandbox({ patch: { grayCases } }, location())),
    setClass: (name, mode) => void write((client) => client.updateSandbox({ patch: { class: { name, mode } } }, location())),
    setChecks: (mode) => void write((client) => client.updateJudge({ mode }, location())),
    setRounds: (maxRounds) => void write((client) => client.updateJudge({ maxRounds }, location())),
    trust: (hash) => void write((client) => client.trustProfile({ hash }, location())),
    setFilter,
    setProject: setPicked,
    openFile: (file) => {
      const current = settled(safety)
      const where = directory()

      if (!current || !platform.openPath) return

      const path = {
        sandbox: `${current.home}/sandbox/config.json`,
        decisions: `${current.home}/sandbox/decisions.jsonl`,
        judge: `${current.home}/judge/settings.json`,
        verify: where && `${where}/.molly/verify.json`,
      }[file]

      if (path) platform.openPath(path).catch((failure) => setError(t("quiet.safety.error.write", { reason: messageOf(failure) })))
    },
  }

  // Getters, so the page reads the latest answer when it spreads this: one object, no remounting.
  const props: SafetyProps = {
    get safety() {
      return settled(safety)!
    },
    get decisions() {
      return settled(decisions) ?? []
    },
    get filter() {
      return filter()
    },
    get projects() {
      return projects()
    },
    get project() {
      return directory() ?? ""
    },
    get busy() {
      return busy()
    },
    get canOpen() {
      return canOpen()
    },
    get error() {
      return error()
    },
    actions,
  }

  return {
    props,
    ready: () => !!settled(safety),
    loading: () => safety.loading && !settled(safety),
    failure: () => (safety.error ? reasonOf(t, safety.error) : undefined),
    retry: () => void reload(),
  }
}

/** The sandbox-off switch of the Developer page: read from the safety answer and written with the `sandboxOff` patch. */
export function createDeveloperSandboxData() {
  const t = useLanguage().t
  const { rpc } = useSettingsRpc()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()

  const [safety, { mutate }] = createResource(rpc, (client) => whenAvailable(() => client.safety({})))

  const props: DeveloperSandboxProps = {
    get off() {
      return settled(safety)?.sandbox.sandboxOff ?? false
    },
    get busy() {
      return busy()
    },
    get error() {
      return error()
    },
    onChange: (sandboxOff) => {
      const client = rpc()

      if (!client || busy()) return
      setBusy(true)
      setError(undefined)
      void client
        .updateSandbox({ patch: { sandboxOff } })
        .then(mutate)
        .catch((failure: Parameters<typeof messageOf>[0]) => setError(t("quiet.safety.error.write", { reason: messageOf(failure) })))
        .finally(() => setBusy(false))
    },
  }

  return { props, ready: () => !!settled(safety) }
}

/** "today 10:14", "yesterday", or the date, in the reader's language. */
function started(ms: number, language: ReturnType<typeof useLanguage>) {
  const t = language.t
  const date = new Date(ms)
  const midnight = new Date()

  midnight.setHours(0, 0, 0, 0)
  const days = Math.round((midnight.getTime() - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000)

  if (days <= 0)
    return t("quiet.bench.today", {
      time: new Intl.DateTimeFormat(language.intl(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date),
    })

  if (days === 1) return t("quiet.bench.yesterday")

  return date.toLocaleDateString(language.intl(), { month: "short", day: "numeric" })
}

/** The runs under `$MOLLY_HOME/bench/runs` and the comparison of the two picked. */
export function createBenchData() {
  const language = useLanguage()
  const t = language.t
  const { rpc } = useSettingsRpc()
  const [a, setA] = createSignal<string>()
  const [b, setB] = createSignal<string>()

  const [runs, { refetch }] = createResource(rpc, (client) => whenAvailable(() => client.benchRuns({})))

  // Until the reader picks, A is the run before the newest and B the newest: the comparison people open this page for.
  const pickedA = () => a() ?? settled(runs)?.runs[1]?.id
  const pickedB = () => b() ?? settled(runs)?.runs[0]?.id

  const [compare] = createResource(
    () => {
      const client = rpc()
      const left = pickedA()
      const right = pickedB()

      return client && left && right && left !== right ? { client, left, right } : undefined
    },
    async (key) => {
      try {
        return { value: await whenAvailable(() => key.client.benchCompare({ a: key.left, b: key.right })) }
      } catch (failure) {
        return { error: messageOf(failure) }
      }
    },
  )

  const rows = (): BenchRunRow[] =>
    (settled(runs)?.runs ?? []).map((run) => ({
      id: run.id,
      label: run.label,
      model: run.model,
      prompt: run.prompt,
      skills: run.skills,
      passed: run.passed,
      total: run.total,
      costUsd: run.costUsd,
      durationSec: run.durationSec,
      started: started(run.startedAt, language),
    }))

  const props: BenchProps = {
    get runs() {
      return rows()
    },
    get dir() {
      return settled(runs)?.dir ?? ""
    },
    get tasks() {
      return Math.max(0, ...(settled(runs)?.runs ?? []).map((run) => run.total))
    },
    get a() {
      return pickedA()
    },
    get b() {
      return pickedB()
    },
    get compare() {
      return compare()?.value
    },
    get compareError() {
      return compare()?.error
    },
    onPick: (slot, id) => (slot === "a" ? setA(id) : setB(id)),
  }

  return {
    props,
    ready: () => !!settled(runs),
    loading: () => runs.loading && !settled(runs),
    failure: () => (runs.error ? reasonOf(t, runs.error) : undefined),
    retry: () => void refetch(),
  }
}

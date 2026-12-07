import { createEffect, createMemo, createResource, createSignal, untrack } from "solid-js"
import { MollyGit } from "@opencode/schema/molly-git"
import { useLanguage } from "@/runtime/i18n/language"
import { refusalMessage } from "../environments/client"
import { reasonOf, settled, useSettingsRpc } from "./data"
import { allHosts, checkKey, forgeLines, forgetHost, type Check, type Forge } from "./forges-view"
import type { ForgesActions, ForgesProps } from "./forges"
import { whenAvailable } from "./retry"

/**
 * Everything the Forges page shows and does, on the server's `molly.git` RPC: the hosts the person added, and for every host
 * (the two public ones too) whether the forge's tool is signed in. Every host is checked when the page opens, all at once; a
 * check that fails marks its own host only.
 */
export function createForgesData() {
  const t = useLanguage().t
  const { ctx } = useSettingsRpc()
  const rpc = createMemo(() => ctx()?.sdk.api.rpc(MollyGit.Definition))
  const [hosts, { mutate, refetch }] = createResource(rpc, (client) => whenAvailable(() => client.hosts({})))
  const [checks, setChecks] = createSignal<Record<string, Check | undefined>>({})
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<{ where: "add" | "remove"; message: string }>()
  // Which look at a host is the latest: an answer that comes after a newer ask, or after the host was removed, is dropped.
  const runs = new Map<string, number>()

  // The server's refusal says what is wrong with the name; any other failure is the call's own.
  const reason = (failure: Parameters<typeof reasonOf>[1]) => refusalMessage(failure) ?? reasonOf(t, failure)

  const check = async (host: MollyGit.ForgeHost) => {
    const client = rpc()

    if (!client) return
    const key = checkKey(host)
    const run = (runs.get(key) ?? 0) + 1
    const latest = () => runs.get(key) === run

    runs.set(key, run)
    setChecks((current) => ({ ...current, [key]: { type: "checking" } }))

    try {
      const answer = await client.checkHost({ hostname: host.hostname, forge: host.forge })

      if (latest()) setChecks((current) => ({ ...current, [key]: { type: "done", auth: answer.auth } }))
    } catch (failure) {
      if (latest()) setChecks((current) => ({ ...current, [key]: { type: "failed", message: reason(failure) } }))
    }
  }

  // Every host that has not been looked at yet: the whole list when the page opens, a host that was just added, a host whose forge changed.
  createEffect(() => {
    const list = settled(hosts)

    if (!rpc() || !list) return
    const known = untrack(checks)

    for (const host of allHosts(list.hosts)) if (!known[checkKey(host)]) void check(host)
  })

  const actions: ForgesActions = {
    check: (line) => void check({ hostname: line.hostname, forge: line.forge }),
    add: async (hostname: string, forge: Forge) => {
      const client = rpc()

      if (!client || busy()) return false
      setBusy(true)
      setError(undefined)

      try {
        mutate(await client.addHost({ hostname, forge }))

        return true
      } catch (failure) {
        const refused = refusalMessage(failure)

        setError({ where: "add", message: refused ?? t("quiet.forges.error.add", { reason: reasonOf(t, failure) }) })

        return false
      } finally {
        setBusy(false)
      }
    },
    remove: async (hostname) => {
      const client = rpc()

      if (!client || busy()) return
      setBusy(true)
      setError(undefined)

      try {
        mutate(await client.removeHost({ hostname }))
        setChecks((current) => forgetHost(current, hostname))

        for (const key of runs.keys()) if (key.endsWith(`:${hostname.toLowerCase()}`)) runs.delete(key)
      } catch (failure) {
        setError({ where: "remove", message: t("quiet.forges.error.remove", { reason: reason(failure) }) })
      } finally {
        setBusy(false)
      }
    },
  }

  // Getters, so the page reads the latest answer when it spreads this: one object, no remounting.
  const props: ForgesProps = {
    get lines() {
      return forgeLines(settled(hosts)?.hosts ?? [], checks())
    },
    get busy() {
      return busy()
    },
    get addError() {
      return error()?.where === "add" ? error()?.message : undefined
    },
    get removeError() {
      return error()?.where === "remove" ? error()?.message : undefined
    },
    actions,
  }

  return {
    props,
    ready: () => !!settled(hosts),
    loading: () => hosts.loading && !settled(hosts),
    failure: () => (hosts.error ? reasonOf(t, hosts.error) : undefined),
    retry: () => void refetch(),
  }
}

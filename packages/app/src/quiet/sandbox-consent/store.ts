// The consent to run commands with no sandbox, per server. Every answer is kept under the server that gave it, so the notice
// in a session and the Servers page show the same thing and one server's yes can never stand in for another's.

import { createEffect, createMemo, on, untrack, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { messageOf, whenAvailable } from "@/quiet/settings/retry"
import { consentOf, type ConsentSandbox } from "./model"

type Call = { location?: { directory: string } }

/** The two methods of `molly.settings` this needs, on one server. */
export type ConsentClient = {
  safety: (input: Record<string, never>, call?: Call) => Promise<{ readonly sandbox: ConsentSandbox }>
  updateSandbox: (
    input: { patch: { runWithoutBackend: boolean } },
    call?: Call,
  ) => Promise<{ readonly sandbox: ConsentSandbox }>
}

export type ConsentTarget = {
  /** The server's key: what the answer is kept under. */
  server: string
  /** That server's own client, never the one of the server the window happens to have selected. */
  client: () => ConsentClient
  /** A folder whose plugins are already running there; the answer is the same from any of them. */
  directory?: string
}

type Entry = { sandbox?: ConsentSandbox; busy?: boolean; error?: string; hidden?: boolean }

const [servers, setServers] = createStore<Record<string, Entry>>({})

// Answers arrive in any order: one asked for before a later answer was applied is dropped.
const issued = new Map<string, number>()

const applied = new Map<string, number>()

function next(server: string) {
  const sequence = (issued.get(server) ?? 0) + 1
  issued.set(server, sequence)

  return sequence
}

function apply(server: string, sequence: number, sandbox: ConsentSandbox) {
  if (sequence < (applied.get(server) ?? 0)) return
  applied.set(server, sequence)
  setServers(server, { sandbox })
}

export function createSandboxConsent(target: Accessor<ConsentTarget | undefined>) {
  const server = createMemo(() => target()?.server)
  const directory = createMemo(() => target()?.directory)

  const entry = () => {
    const key = server()

    return key === undefined ? undefined : servers[key]
  }

  const call = () => {
    const where = untrack(directory)

    return where ? { location: { directory: where } } : undefined
  }

  // Asked again only for another server or folder, not whenever the target is rebuilt.
  createEffect(
    on([server, directory], ([key]) => {
      const current = target()

      if (key === undefined || !current) return
      const sequence = next(key)

      // A server that cannot be read is not asked about: there is nothing to show.
      void whenAvailable(() => current.client().safety({}, call())).then(
        (answer) => apply(key, sequence, answer.sandbox),
        () => undefined,
      )
    }),
  )

  const write = async (runWithoutBackend: boolean) => {
    const current = target()

    if (!current || servers[current.server]?.busy) return
    const key = current.server

    setServers(key, { busy: true, error: undefined })

    try {
      const answer = await current.client().updateSandbox({ patch: { runWithoutBackend } }, call())

      // Numbered now, not when it was sent: a read that started before the change was saved must not undo it.
      apply(key, next(key), answer.sandbox)
    } catch (failure) {
      setServers(key, { error: messageOf(failure) })

      // The server may have saved the change and only its answer was lost: ask what it holds now. Not waited for, so the
      // buttons are free again even over a connection that has stalled.
      const sequence = next(key)
      void current.client().safety({}, call()).then(
        (answer) => apply(key, sequence, answer.sandbox),
        () => undefined,
      )
    } finally {
      setServers(key, { busy: false })
    }
  }

  return {
    state: () => consentOf(entry()?.sandbox),
    busy: () => !!entry()?.busy,
    error: () => entry()?.error,
    /** "Not now" was said for this server in this window's run. Nothing is sent to the server. */
    dismissed: () => !!entry()?.hidden,
    dismiss: () => {
      const key = server()

      if (key !== undefined) setServers(key, { hidden: true })
    },
    allow: () => write(true),
    withdraw: () => write(false),
  }
}

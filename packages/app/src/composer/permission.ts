import { createEffect, createSignal, onCleanup, type Accessor } from "solid-js"
import { Sandbox } from "@opencode/plugin-molly-sandbox/rpc"
import { MollySettings } from "@opencode/schema/molly-settings"
import { announcePermissionMode, onPermissionMode } from "@opencode/gui-plugins/inspector/permission-event"
import type { ServerSDK } from "@/runtime/server/client"
import type { ComposerPermission } from "./adapter"
import { chooseBypass, hasChosenBypass, nextPermissionMode, permissionModeOf, type PermissionMode } from "./permission-mode"

type Api = ServerSDK["api"]

/** How many times, and how far apart, the first write of a new session's mode is tried. */
const APPLY_ATTEMPTS = 8
const APPLY_WAIT_MS = 500

/** How often a session's mode is read again, in case another window changed it. A change made here shows at once. */
const POLL_MS = 10_000

/**
 * The picker and the Shift+Tab walk over a source of the mode: `current` reads it and `set` writes it. The bypass flag lives
 * under `key` for as long as the window does. The first choice of Bypass permissions per key asks first (`askingBypass`),
 * and a cancel changes nothing, flag included.
 */
export function createPermissionControl(input: {
  key: Accessor<string>
  current: Accessor<PermissionMode | undefined>
  set: (mode: PermissionMode) => void
}): ComposerPermission {
  const [asking, setAsking] = createSignal(false)

  const allowBypass = () => {
    setAsking(false)
    chooseBypass(input.key())
    input.set("bypass")
  }

  return {
    current: input.current,
    select(mode) {
      // A session found in Bypass permissions is not changed by choosing it, so there is nothing to ask about.
      if (mode === "bypass" && input.current() !== "bypass" && !hasChosenBypass(input.key())) return setAsking(true)

      setAsking(false)

      if (mode === "bypass") return allowBypass()
      input.set(mode)
    },
    askingBypass: () => asking() && input.current() !== "bypass",
    allowBypass,
    cancelBypass: () => setAsking(false),
    cycle() {
      const now = input.current()

      setAsking(false)

      if (!now) return
      input.set(nextPermissionMode(now, hasChosenBypass(input.key())))
    },
  }
}

/**
 * The permission mode of a session, from the sandbox plugin's `status`, and the way to change it. The value is undefined until
 * the first answer and again after a failed read (the plugin is not loaded), which hides the picker. A change shows at
 * once, is sent, and is announced to the window so the header's badge follows; a refused change goes back.
 */
/** The two calls of the sandbox plugin's RPC that the picker makes. */
export type SandboxRpc = {
  status: (input: { sessionID: string }, options: { location: { directory: string } }) => Promise<{ permissionMode: PermissionMode }>
  setPermissionMode: (
    input: { sessionID: string; mode: PermissionMode },
    options: { location: { directory: string } },
  ) => Promise<{ permissionMode: PermissionMode }>
}

export function createSessionPermissionMode(input: {
  rpc: () => SandboxRpc
  sessionID: string
  directory: Accessor<string>
  onError?: (cause: unknown) => void
}) {
  const [mode, setMode] = createSignal<PermissionMode>()
  // What the server last said. A refused change goes back to it, not to a value another change set meanwhile.
  let confirmed: PermissionMode | undefined
  // The number of the newest change: only it shows its answer, so quick changes do not undo each other.
  let newest = 0
  // A read that began before a change must not undo it, so a read counts only when no change began or is in flight since.
  let pending = 0
  // Changes go to the server one at a time and in order.
  let queue: Promise<unknown> = Promise.resolve()

  const where = () => ({ location: { directory: input.directory() } })

  const read = () => {
    const seen = newest

    void input
      .rpc()
      .status({ sessionID: input.sessionID }, where())
      .then(
        (status) => {
          if (seen !== newest || pending > 0) return
          confirmed = permissionModeOf(status)
          setMode(confirmed)
        },
        () => {
          if (seen !== newest || pending > 0) return
          confirmed = undefined
          setMode(undefined)
        },
      )
  }

  createEffect(() => {
    input.directory()
    read()
    const timer = setInterval(read, POLL_MS)

    onCleanup(() => clearInterval(timer))
  })

  onCleanup(
    onPermissionMode((detail) => {
      if (detail.sessionID !== input.sessionID || pending > 0) return
      confirmed = detail.mode
      setMode(detail.mode)
    }),
  )

  const set = (next: PermissionMode) => {
    if (next === mode()) return
    newest += 1
    pending += 1
    const mine = newest

    setMode(next)

    queue = queue
      .then(() => input.rpc().setPermissionMode({ sessionID: input.sessionID, mode: next }, where()))
      .then(
        (result) => {
          confirmed = result.permissionMode

          if (mine !== newest) return
          setMode(confirmed)
          announcePermissionMode(input.sessionID, confirmed)
        },
        (cause: unknown) => {
          if (mine === newest) setMode(confirmed)
          input.onError?.(cause)
        },
      )
      .finally(() => (pending -= 1))
  }

  return { mode, set }
}

/**
 * The permission mode of a draft that has no session yet: the choice is held here, starting from the default mode in
 * Settings (the same `molly.settings` answer as the Safety page). Without that answer there is no mode to show and the
 * picker stays hidden. `apply` hands the choice to the session once it exists.
 */
export function createDraftPermissionMode(input: {
  api: Api
  directory: Accessor<string>
  /** Reads the default; a server without the settings plugin makes this fail and the picker stay out. */
  read?: () => Promise<PermissionMode | undefined>
  /** Milliseconds between the attempts to write the first mode; tests shorten it. */
  wait?: number
}) {
  const [fallback, setFallback] = createSignal<PermissionMode>()
  const [chosen, setChosen] = createSignal<PermissionMode>()

  createEffect(() => {
    const directory = input.directory()
    let live = true

    onCleanup(() => (live = false))
    void (input.read?.() ?? defaultModeOf(input.api, directory)).then(
      (value) => live && setFallback(value),
      () => live && setFallback(undefined),
    )
  })

  const current = () => (fallback() === undefined ? undefined : (chosen() ?? fallback()))

  /**
   * Sets the mode of the session the draft started; resolves whether it took. The plugins of a location load on its first
   * request, so a call right after the session was made may find the RPC not registered yet: it is tried again a few
   * times. A `false` means the session is in the mode the user's default says, not the one chosen, and the caller must not
   * go on to send the first prompt.
   */
  const apply = async (sessionID: string, directory: string) => {
    const mode = current()

    if (!mode) return false

    for (let attempt = 0; attempt < APPLY_ATTEMPTS; attempt++) {
      const done = await input.api
        .rpc(Sandbox.Definition)
        .setPermissionMode({ sessionID, mode }, { location: { directory } })
        .then(
          (result) => {
            announcePermissionMode(sessionID, result.permissionMode)

            return true
          },
          () => false,
        )

      if (done) return true
      await new Promise((resolve) => setTimeout(resolve, input.wait ?? APPLY_WAIT_MS))
    }

    return false
  }

  return { current, set: setChosen, apply }
}

/** The mode new sessions start in, from the Safety answer. */
export const defaultModeOf = (api: Api, directory: string) =>
  api
    .rpc(MollySettings.Definition)
    .safety({}, { location: { directory } })
    .then((safety) => safety.sandbox.defaultMode)

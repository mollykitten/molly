import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { createSignal } from "solid-js"
import {
  registerToastHost,
  showToast,
  toaster,
  type ToastHost,
  type ToastHostRegistration,
  type ToastHostToast,
} from "@opencode/ui/toast"

// The seam between the toast engine and a host that draws toasts instead of solid-sonner (the Quiet kit's `ToastHost`). The host
// here is a recorder: it keeps what it was given, and reports closes the way a drawn toast would.
function recorder() {
  const open = new Map<number, ToastHostToast>()
  const calls: string[] = []

  const host: ToastHost = {
    show: (toast) => (calls.push(`show ${toast.id}`), void open.set(toast.id, toast)),
    dismiss: (id) => {
      calls.push(`dismiss ${id ?? "all"}`)

      if (id === undefined) open.clear()
      else open.delete(id)
    },
    pulse: (id) => void calls.push(`pulse ${id}`),
    live: () => ({ ids: new Set(open.keys()), topmost: [...open.keys()].at(-1) }),
    clear: () => (calls.push("clear"), void open.clear()),
  }

  return { host, open, calls }
}

describe("a registered toast host", () => {
  let registration: ToastHostRegistration | undefined

  beforeEach(() => {
    toaster.dismiss()
  })

  afterEach(() => {
    registration?.unregister()
    registration = undefined
  })

  test("is given the toasts showToast publishes, with defaults filled in", () => {
    const { host, open } = recorder()

    registration = registerToastHost(host)
    const id = showToast({ title: "Saved", description: "Stored." })
    const toast = open.get(id)

    expect(toast?.kind).toBe("message")
    expect(toast?.kind === "message" && toast.variant).toBe("default")
    expect(toast?.kind === "message" && toast.persistent).toBe(false)
    expect(toast?.kind === "message" && toast.title).toBe("Saved")
  })

  test("is given the toasts that opened before it registered, oldest first", () => {
    const first = showToast("Before the host")
    const second = showToast("Also before")
    const { host, calls } = recorder()

    registration = registerToastHost(host)

    expect(calls).toEqual([`show ${first}`, `show ${second}`])
  })

  test("coalesces a repeat in front into one toast and pulses it", () => {
    const { host, open, calls } = recorder()

    registration = registerToastHost(host)
    const first = showToast("Same")
    const second = showToast("Same")

    expect(second).toBe(first)
    expect(open.size).toBe(1)
    expect(calls).toContain(`pulse ${first}`)
  })

  test("a closed toast of the same content can open again", () => {
    const { host } = recorder()

    registration = registerToastHost(host)
    const first = showToast("Dismiss and retry")

    toaster.dismiss(first)

    expect(showToast("Dismiss and retry")).not.toBe(first)
  })

  test("toaster.dismiss goes to the host without running onDismiss", () => {
    const { host, calls } = recorder()
    let dismissed = 0

    registration = registerToastHost(host)
    const id = showToast({ title: "Quiet", onDismiss: () => void dismissed++ })

    toaster.dismiss(id)

    expect(calls).toContain(`dismiss ${id}`)
    expect(dismissed).toBe(0)
  })

  test("a close by the person runs onDismiss once; a timeout only lets the toast go", () => {
    const { host } = recorder()
    let dismissed = 0

    registration = registerToastHost(host)
    const closedByPerson = showToast({ title: "Closed", onDismiss: () => void dismissed++ })
    const timedOut = showToast({ title: "Timed out", onDismiss: () => void dismissed++ })

    registration.closed(closedByPerson, "dismissed")
    registration.closed(closedByPerson, "dismissed")
    registration.closed(timedOut, "timeout")

    expect(dismissed).toBe(1)
    // Both are gone from the engine: the same content shows again as a new toast.
    expect(showToast({ title: "Closed", onDismiss: () => void dismissed++ })).not.toBe(closedByPerson)
  })

  test("an action runs its callback and closes the toast; a second press does nothing", () => {
    const { host, open } = recorder()
    let ran = 0

    registration = registerToastHost(host)
    const id = showToast({ title: "Update", actions: [{ label: "Restart", onClick: () => void ran++ }] })
    const toast = open.get(id)

    if (toast?.kind !== "message") throw new Error("expected a message")
    toast.actions[0]?.run()
    toast.actions[0]?.run()

    expect(ran).toBe(1)
    expect(open.has(id)).toBe(false)
  })

  test("an action that only dismisses closes the toast", () => {
    const { host, open } = recorder()

    registration = registerToastHost(host)
    const id = showToast({ title: "Later", actions: [{ label: "Later", onClick: "dismiss" }] })
    const toast = open.get(id)

    if (toast?.kind !== "message") throw new Error("expected a message")
    toast.actions[0]?.run()

    expect(open.has(id)).toBe(false)
  })

  test("a custom toast is given its render function, which the host calls", () => {
    const { host, open } = recorder()

    registration = registerToastHost(host)
    const content = document.createElement("span")
    const id = toaster.show(() => content, { persistent: true })
    const toast = open.get(id)

    expect(toast?.kind).toBe("custom")
    expect(toast?.kind === "custom" && toast.persistent).toBe(true)
    expect(toast?.kind === "custom" && toast.render({ toastId: id })).toBe(content)
  })

  test("a custom toast that opened before the host registered moves over to it", () => {
    const id = toaster.show(() => undefined, { persistent: true })
    const { host, open } = recorder()

    registration = registerToastHost(host)

    expect(open.get(id)?.kind).toBe("custom")
  })

  test("creates no reactive computations at call time", () => {
    const { host } = recorder()
    const [tick, setTick] = createSignal(0)
    let reads = 0

    const icon = () => {
      reads++
      tick()

      return undefined
    }

    registration = registerToastHost(host)
    showToast({ description: "test", icon })
    setTick(1)

    expect(reads).toBe(0)
  })

  test("unregistering clears the host and forgets what was open", () => {
    const { host, calls, open } = recorder()

    registration = registerToastHost(host)
    showToast("Gone with the host")
    registration.unregister()
    registration = undefined

    expect(calls).toContain("clear")
    expect(open.size).toBe(0)
  })

  test("a host that was replaced cannot unregister the one that replaced it", () => {
    const first = recorder()
    const second = recorder()
    const firstRegistration = registerToastHost(first.host)

    registration = registerToastHost(second.host)
    expect(first.calls).toContain("clear")

    firstRegistration.unregister()
    const id = showToast("Still drawn by the second")

    expect(second.open.has(id)).toBe(true)
  })
})

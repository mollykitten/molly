import { Predicate } from "effect"
import { createEffect, createMemo, createSignal, onCleanup, type Accessor } from "solid-js"
import type { SessionMessageInfo, ShellOutputInput, ShellOutputOutput } from "@opencode/client/promise"
import { createShellFollower } from "@opencode/session-ui/tools/shell-output"

const SHELL_TOOLS = new Set(["bash", "shell"])

/** The commands of the last turn that run now, with the shell the server runs each in. */
function runningShells(messages: readonly SessionMessageInfo[]) {
  const start = messages.findLastIndex((message) => message.type === "user")

  return messages.slice(start + 1).flatMap((message) =>
    message.type !== "assistant"
      ? []
      : message.content.flatMap((part) => {
          if (part.type !== "tool" || !SHELL_TOOLS.has(part.name) || part.state.status !== "running") return []
          const shellID = part.state.metadata.shellID

          return Predicate.isString(shellID) ? [{ toolID: part.id, shellID }] : []
        }),
  )
}

/**
 * What the running commands of the session have printed so far, by tool call id. The server sends a command's output only
 * when it ends, so this follows each running shell the way the shell rows of the session UI do (a read every second, from
 * where the last one stopped), and lets it go once the command is done: its own output then says the rest.
 */
export function createShellOutputs(input: {
  messages: Accessor<readonly SessionMessageInfo[]>
  working: Accessor<boolean>
  directory: Accessor<string>
  load: (input: ShellOutputInput) => Promise<ShellOutputOutput>
}): Accessor<ReadonlyMap<string, string>> {
  const [outputs, setOutputs] = createSignal<ReadonlyMap<string, string>>(new Map())
  const followers = new Map<string, () => void>()

  // Keyed by the ids, so a streamed delta that leaves the same commands running starts and stops nothing.
  const running = createMemo(() => (input.working() ? runningShells(input.messages()) : []), [], {
    equals: (a, b) => a.length === b.length && a.every((item, index) => item.toolID === b[index].toolID),
  })

  createEffect(() => {
    const now = running()
    const ids = new Set(now.map((item) => item.toolID))

    for (const [toolID, dispose] of followers) {
      if (ids.has(toolID)) continue
      dispose()
      followers.delete(toolID)
    }

    for (const item of now) {
      if (followers.has(item.toolID)) continue

      const follower = createShellFollower({
        id: item.shellID,
        directory: input.directory(),
        running: true,
        load: input.load,
        onOutput: (output) => setOutputs((current) => new Map(current).set(item.toolID, output)),
      })

      followers.set(item.toolID, follower.dispose)
    }

    // A finished command's output is in its own result: the followed copy is dropped with its follower.
    setOutputs((current) => {
      const kept = new Map([...current].filter(([toolID]) => ids.has(toolID)))

      return kept.size === current.size ? current : kept
    })
  })

  onCleanup(() => {
    followers.forEach((dispose) => dispose())
    followers.clear()
  })

  return outputs
}

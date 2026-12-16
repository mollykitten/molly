import {
  createMemoryController,
  QuietMemory,
  QuietMemoryHistory,
  quietMemoryStyles,
  type MemoryClient,
  type MemoryRpc,
} from "@opencode/gui-plugins/memory/quiet"
import { NOW, sampleOverview } from "@opencode/gui-plugins/memory/quiet/testing"
import { DialogLabRuntime } from "@/lab/dialog-runtime"
import { useMemoryText } from "./memory/screen"
import { memoryFixture } from "./fixture/memory"
import { Frame } from "./fixture/frame"
import { sessionNav } from "./fixture/mockup"

// The Memory screen on the mockup's sample content: no server, the real components. The fidelity suite measures this
// state (quiet-fidelity/), and `?globals=theme:dark|light` picks the scheme.

export default {
  title: "Quiet/Memory",
  id: "quiet-memory",
  parameters: { layout: "fullscreen" },
}

export const Memory = {
  render: () => (
    <DialogLabRuntime>
      <Frame
        screen="memory"
        topbar={{ type: "page", ...memoryFixture.topbar }}
        nav={sessionNav}
        places={{ active: "memory", waiting: 0 }}
        aside={<QuietMemoryHistory model={memoryFixture} />}
      >
        <style>{quietMemoryStyles}</style>
        <QuietMemory model={memoryFixture} />
      </Frame>
    </DialogLabRuntime>
  ),
}

// The same screen on a learner that lives in the page: the controller, the actions and the refusals run for real. The
// calls it received are on `window.__memoryCalls` for the behavior suite (quiet-fidelity/behavior.mjs).
function fakeLearner(): MemoryClient {
  let data = sampleOverview()
  const calls: [string, object][] = []
  const listeners = new Set<() => void>()
  const changed = () => listeners.forEach((listener) => listener())
  Object.assign(window, { __memoryCalls: calls, __memoryEmit: () => changed() })

  const ok = <Input extends object>(name: string, apply?: (input: Input) => void) => (input: Input) => {
    calls.push([name, input])
    apply?.(input)
    changed()

    return Promise.resolve({})
  }

  const rpc: MemoryRpc = {
    overview: () => Promise.resolve(structuredClone(data)),
    decide: (input) => {
      calls.push(["decide", input])

      if (input.id === "cand_2") return Promise.reject({ type: "refused", message: "The candidate changed since it was staged." })

      data = { ...data, waiting: data.waiting.filter((item) => item.id !== input.id) }
      changed()

      return Promise.resolve({})
    },
    undo: ok("undo"),
    edit: ok("edit", (input) => {
      data = { ...data, waiting: data.waiting.map((item) => (item.id === input.id ? { ...item, content: input.content } : item)) }
    }),
    skill: (input) => Promise.resolve({ content: `---\nname: ${input.name}\n---\nSample text of ${input.name}.` }),
    saveSkill: ok("saveSkill"),
    flag: ok("flag", (input) => {
      data = { ...data, skills: data.skills.map((skill) => (skill.name === input.name ? { ...skill, [input.flag]: input.value } : skill)) }
    }),
    dismiss: ok("dismiss"),
    unarchive: ok("unarchive"),
    saveFact: ok("saveFact"),
    removeFact: ok("removeFact"),
    restore: ok("restore"),
    configure: ok("configure"),
    events: {
      on: (_, handler) => {
        listeners.add(handler)

        return () => void listeners.delete(handler)
      },
    },
  }

  return { rpc: () => rpc }
}

function LiveMemory() {
  const text = useMemoryText()
  const memory = createMemoryController({ client: fakeLearner(), text, now: () => NOW })

  return (
    <Frame
      screen="memory"
      topbar={{ type: "page", ...memory.model().topbar }}
      nav={sessionNav}
      places={{ active: "memory", waiting: 0 }}
      aside={<QuietMemoryHistory model={memory.model()} />}
    >
      <style>{quietMemoryStyles}</style>
      <QuietMemory model={memory.model()} />
    </Frame>
  )
}

export const Live = {
  render: () => (
    <DialogLabRuntime>
      <LiveMemory />
    </DialogLabRuntime>
  ),
}

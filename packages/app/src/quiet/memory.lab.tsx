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
function fakeLearner(seed = sampleOverview()): MemoryClient {
  let data = seed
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
    unarchive: ok("unarchive", (input) => {
      data = {
        ...data,
        skills: data.skills.map((skill) => (skill.name === input.name ? { ...skill, archived: false } : skill)),
      }
    }),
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

// What the curator, automatic changes, support files and project skills add to the screen. The curator's dry run and what
// an archived skill was absorbed into are not on this screen: the first is in the `/learn` reply, the second in the ledger.
function learningOverview() {
  const sample = sampleOverview()
  const card = sample.waiting[0]
  const skill = sample.skills[0]

  return {
    ...sample,
    waiting: [
      {
        ...card,
        id: "cand_file",
        kind: "file" as const,
        name: "release-notes",
        file: "references/style.md",
        why: "The notes were rewritten twice to match the house style.",
      },
      {
        ...card,
        id: "cand_remove",
        kind: "file" as const,
        name: "release-notes",
        file: "scripts/old-tag.sh",
        remove: true,
        why: "The script was replaced by the release workflow.",
      },
      {
        ...card,
        id: "cand_project",
        name: "acme-kit-codegen",
        projectKey: "k1",
        summary: "Run the code generator before the analyzer.",
      },
    ],
    skills: [
      {
        ...skill,
        name: "acme-kit-codegen",
        description: "Run the code generator before the analyzer.",
        projectKey: "k1",
        pinned: false,
        isNew: true,
        uses: 3,
      },
      {
        ...skill,
        name: "old-release-steps",
        description: "Tag and publish a release by hand.",
        pinned: false,
        stale: true,
        uses: 1,
      },
      {
        ...skill,
        name: "release-changelog",
        description: "Write the changelog from the merged pull requests.",
        pinned: false,
        archived: true,
        uses: 4,
      },
      ...sample.skills,
    ],
    history: [
      {
        entry: "led_20",
        ts: NOW - 60_000,
        action: "create" as const,
        subject: "skill" as const,
        name: "acme-kit-codegen",
        actor: "review" as const,
        auto: true,
        mode: "roll-back" as const,
      },
      {
        entry: "led_19",
        ts: NOW - 120_000,
        action: "create" as const,
        subject: "fact" as const,
        name: "user",
        actor: "review" as const,
        auto: true,
        mode: "roll-back" as const,
      },
      {
        entry: "led_18",
        ts: NOW - 180_000,
        action: "archive" as const,
        subject: "skill" as const,
        name: "release-changelog",
        actor: "system" as const,
        mode: "roll-back" as const,
      },
      {
        entry: "led_17",
        ts: NOW - 240_000,
        action: "unarchive" as const,
        subject: "skill" as const,
        name: "flutter-test-first",
        actor: "user" as const,
        mode: "none" as const,
      },
      ...sample.history,
    ],
  }
}

function LiveMemory(props: { seed?: ReturnType<typeof sampleOverview> }) {
  const text = useMemoryText()
  const memory = createMemoryController({ client: fakeLearner(props.seed), text, now: () => NOW })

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

export const Learning = {
  render: () => (
    <DialogLabRuntime>
      <LiveMemory seed={learningOverview()} />
    </DialogLabRuntime>
  ),
}

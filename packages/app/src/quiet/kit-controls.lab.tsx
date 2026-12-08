import { createSignal, For } from "solid-js"
import { Frame } from "./fixture/frame"
import { safetyNav } from "./fixture/settings"
import { Button, ChoiceList, Field, Inline, LinkButton, Mono, Row, Section, SettingsPage, Stack, Text, TextArea, TextField, Toggle } from "@molly/quiet-kit"

// The controls and layout primitives of the Quiet kit in their newer variants: button rounding, sizes, icon and clip; the text
// tones; the text field's underline and bare forms; the small toggle; the text area; the choice list's extras. `?globals=theme:dark|light`.

export default {
  title: "Quiet/Kit/Controls",
  id: "quiet-kit-controls",
  parameters: { layout: "fullscreen" },
}

const Plus = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
    <path d="M7 2.5v9M2.5 7h9" />
  </svg>
)

function Everything() {
  const [name, setName] = createSignal("Release notes")
  const [quick, setQuick] = createSignal("")
  const [added, setAdded] = createSignal<string[]>([])
  const [commits, setCommits] = createSignal<string[]>([])
  const [rename, setRename] = createSignal("session-recovery")
  const [rule, setRule] = createSignal("not a slug!")
  const [note, setNote] = createSignal("")
  const [feedback, setFeedback] = createSignal("Looks right, but keep the old name.")
  const [small, setSmall] = createSignal(true)
  const [mode, setMode] = createSignal("accept")
  const [dense, setDense] = createSignal("two")
  const [env, setEnv] = createSignal("local")
  const [other, setOther] = createSignal("")

  return (
    <SettingsPage page="kit-controls" title="Kit controls" description="Button rounding and sizes, text tones, the field variants, the small toggle, the text area and the choice list's extras.">
      <Section title="Button" description="Variants, rounding and sizes. The press, the focus ring and the disabled look are the same everywhere.">
        <Stack gap={3}>
          <Inline gap={2} wrap>
            <Button>Secondary</Button>
            <Button variant="primary">Primary</Button>
            <Button variant="inverse">Inverse</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
            <Button disabled>Disabled</Button>
            <Button variant="primary" loading>
              Saving
            </Button>
          </Inline>
          <Inline gap={2} wrap>
            <Button size="sm">Small</Button>
            <Button size="md">Medium</Button>
            <Button size="lg">Large</Button>
            <Button size="xl">Extra large</Button>
            <Button size="xl" variant="inverse">
              Extra large inverse
            </Button>
          </Inline>
          <Inline gap={2} wrap>
            <Button rounding="pill" size="lg">
              Pill
            </Button>
            <Button rounding="pill" size="lg" variant="inverse">
              Pill inverse
            </Button>
            <Button rounding="pill" size="lg" variant="ghost">
              Pill ghost
            </Button>
            <Button rounding="pill" size="lg" disabled>
              Pill disabled
            </Button>
          </Inline>
          <Inline gap={2} wrap>
            <Button icon={<Plus />}>With icon</Button>
            <Button icon={<Plus />} variant="primary" size="sm">
              Small icon
            </Button>
            <Button icon={<Plus />} size="xl" variant="inverse">
              New session
            </Button>
            <Button icon={<Plus />} loading>
              Icon, loading
            </Button>
          </Inline>
          <div style={{ width: "180px" }}>
            <Button clip icon={<Plus />}>
              A label much longer than its parent allows
            </Button>
          </div>
        </Stack>
      </Section>

      <Section title="Text and links" description="Tones and the mono size.">
        <Stack gap={2}>
          <Inline gap={4} wrap>
            <Text>Body</Text>
            <Text tone="strong">Strong</Text>
            <Text tone="muted">Muted</Text>
            <Text tone="faint">Faint</Text>
            <Text tone="accent">Accent</Text>
            <Text tone="ok">Ok</Text>
            <Text tone="warn">Warn</Text>
            <Text tone="danger">Danger</Text>
            <Text tone="del">Del</Text>
          </Inline>
          <Inline gap={4} wrap>
            <Text size="caption">Caption</Text>
            <Text size="small">Small</Text>
            <Text size="heading">Heading</Text>
            <Text size="mono">~/dev/molly/packages/app</Text>
            <Mono>mono boolean</Mono>
          </Inline>
          <Inline gap={4}>
            <LinkButton>A link button</LinkButton>
            <LinkButton tone="muted">A muted one</LinkButton>
            <Text size="small">
              Could not load. <LinkButton inline>Retry</LinkButton>
            </Text>
            <LinkButton disabled>Disabled</LinkButton>
          </Inline>
        </Stack>
      </Section>

      <Section title="Field" description="The label above, to the left (row), and the error in the danger or the warning tone.">
        <Stack gap={4}>
          <TextField label="Name" labelled value={name()} onInput={setName} help="Shown in the sidebar." />
          <TextField label="Name" labelled layout="row" value={name()} onInput={setName} help="Label to the left, help under the field." />
          <TextField label="Branch" labelled layout="row" value={rule()} onInput={setRule} error="Use lowercase letters, digits and dashes." />
          <TextField label="Branch" labelled layout="row" value={rule()} onInput={setRule} error="Use lowercase letters, digits and dashes." invalidTone="warn" />
          <TextField label="Name" labelled value="" onInput={() => {}} disabled placeholder="Disabled" />
          <TextField label="Repository address" labelled size="xl" width="fill" mono value="https://github.com/mollykitten/molly.git" onInput={() => {}} help="size xl: the 44px field of a notice's form." />
          <Field label="Any control" layout="row" help="Field wraps whatever it is given.">
            <Toggle label="Any control" checked={small()} onChange={setSmall} size="sm" />
          </Field>
        </Stack>
      </Section>

      <Section title="Text field variants" description="Underline: a quick add. Bare: a rename in place. Enter does not submit while an IME composes.">
        <Stack gap={4}>
          <Stack gap={1}>
            <TextField
              label="Add a task"
              variant="underline"
              width="fill"
              placeholder="Add a task"
              value={quick()}
              onInput={setQuick}
              onSubmit={(value) => {
                if (!value.trim()) return

                setAdded([...added(), value.trim()])
                setQuick("")
              }}
            />
            <Text size="caption" tone="muted" quiet="added">
              Submitted: {added().join(", ") || "nothing yet"}
            </Text>
          </Stack>
          <Stack gap={1}>
            <Text size="heading" as="div">
              <TextField label="Rename" variant="bare" value={rename()} onInput={setRename} onCommit={(value, how) => setCommits([...commits(), `${value} (${how})`])} onCancel={() => setRename("session-recovery")} />
            </Text>
            <Text size="caption" tone="muted" quiet="commits">
              Committed: {commits().join(", ") || "nothing yet"} · Escape restores
            </Text>
          </Stack>
        </Stack>
      </Section>

      <Section title="Toggle" description="The default switch and the small one of a popover.">
        <Row title="Default" description="38 by 22.">
          <Toggle label="Default" checked={small()} onChange={setSmall} />
        </Row>
        <Row title="Small" description="34 by 20.">
          <Toggle label="Small" checked={small()} onChange={setSmall} size="sm" />
        </Row>
        <Row title="Small, off, disabled" description="Half opacity, no events.">
          <Toggle label="Small off" checked={false} onChange={() => {}} size="sm" disabled />
        </Row>
      </Section>

      <Section title="Text area" description="Rows, a least height, the same ring and invalid state as a text field.">
        <Stack gap={4}>
          <TextArea label="Feedback" labelled value={feedback()} onInput={setFeedback} help="Tell the agent what to change." />
          <TextArea label="Note" value={note()} onInput={setNote} placeholder="Placeholder" minHeight="sm" resize="none" rows={2} />
          <TextArea label="Feedback" labelled value="" onInput={() => {}} error="Write at least a few words." />
          <TextArea label="Feedback" labelled value="" onInput={() => {}} error="Write at least a few words." invalidTone="warn" />
          <TextArea label="Disabled" value="Locked" onInput={() => {}} disabled minHeight="sm" />
        </Stack>
      </Section>

      <Section title="Choice list" description="Arrows and Home and End skip disabled rows. With click activation the arrows only move the focus.">
        <Stack gap={5}>
          <ChoiceList
            label="Permission mode"
            value={mode()}
            onChange={setMode}
            items={[
              { value: "manual", title: "Manual", description: "Ask before every change." },
              { value: "accept", title: "Accept edits", description: "Edits are applied, commands still ask." },
              { value: "bypass", title: "Bypass", description: "Nothing asks.", disabled: true },
            ]}
          />
          <ChoiceList
            label="Dense, with hints"
            dense
            value={dense()}
            onChange={setDense}
            items={[
              { value: "one", title: "One", hint: "⌘1", data: { action: "pick-one" } },
              { value: "two", title: "Two", description: "With a line under it.", hint: "⌘2" },
              { value: "three", title: "Three", hint: "⌘3" },
            ]}
          />
          <ChoiceList
            label="Environment (click activation)"
            activation="click"
            value={env()}
            onChange={setEnv}
            items={[
              { value: "local", title: "Local", description: "Work in the folder as it is." },
              {
                value: "worktree",
                title: "Worktree",
                description: "A separate copy on its own branch.",
                children: <TextField label="Branch name" labelled value={other()} onInput={setOther} placeholder="my-branch" />,
              },
              { value: "cloud", title: "Cloud", description: "Not on this machine." },
            ]}
          />
        </Stack>
      </Section>

      <Section title="Kit rhythm" description="Every control above in one row for a quick alignment check.">
        <Inline gap={2}>
          <Button size="sm">Sm</Button>
          <Button>Md</Button>
          <Button size="lg">Lg</Button>
          <Button size="xl">Xl</Button>
          <For each={["a", "b"]}>{(key) => <Toggle label={key} checked={key === "a"} onChange={() => {}} size="sm" />}</For>
        </Inline>
      </Section>
    </SettingsPage>
  )
}

export const Controls = {
  render: () => (
    <Frame screen="settings" page="appearance" topbar={{ type: "title", text: "Settings", suffix: "Controls" }} nav={safetyNav}>
      <Everything />
    </Frame>
  ),
}

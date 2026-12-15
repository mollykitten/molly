import { createSignal, For } from "solid-js"
import { Frame } from "./fixture/frame"
import { safetyNav } from "./fixture/settings"
import {
  Badge,
  ConnectionBadge,
  Button,
  Card,
  Checkbox,
  Chip,
  ChoiceList,
  Confirm,
  createListRoving,
  Dialog,
  EmptyState,
  Footnote,
  Inline,
  LinkButton,
  List,
  ListItem,
  Mascot,
  Menu,
  Mono,
  Notice,
  Popover,
  Row,
  RowGroup,
  SecretField,
  Section,
  Segmented,
  Select,
  SettingsPage,
  Stack,
  Stepper,
  Table,
  Tabs,
  Td,
  Text,
  TextField,
  Th,
  Toggle,
  Verbatim,
} from "@molly/quiet-kit"
import { LockIcon } from "@molly/quiet-kit/icons"

// Every component of the Quiet kit in every state, on one page. `?globals=theme:dark|light` picks the scheme. The same page
// is what `quiet-fidelity/real-settings-grid.mjs` measures against the real Settings pages: if a row here and a row there
// differ, one of them is not built from the kit.

export default {
  title: "Quiet/Kit",
  id: "quiet-kit",
  parameters: { layout: "fullscreen" },
}

const STEP_STATES = ["visited", "current", "ahead"] as const

function Everything() {
  const [toggle, setToggle] = createSignal(true)
  const [segment, setSegment] = createSignal("system")
  const [select, setSelect] = createSignal("two")
  const [model, setModel] = createSignal<string | null>("claude-sonnet-4-5")
  const [text, setText] = createSignal("")
  const [secret, setSecret] = createSignal("sk-live-1234")
  const [checked, setChecked] = createSignal(true)
  const [tab, setTab] = createSignal("skills")
  const [choice, setChoice] = createSignal("manual")
  const [chip, setChip] = createSignal(true)
  const [dialog, setDialog] = createSignal(false)
  const [confirm, setConfirm] = createSignal(false)
  const [pop, setPop] = createSignal(false)

  const steps = ["welcome", "models", "folders", "permissions"].map((key, index) => ({
    key,
    label: `Step ${index + 1}`,
    state: STEP_STATES[Math.min(index, STEP_STATES.length - 1)],
  }))

  return (
    <SettingsPage
      page="kit"
      title="Kit"
      description="Every component of the Quiet kit in its states. Settings pages and the setup are built from these and from nothing else."
      actions={
        <>
          <Button>Secondary</Button>
          <Button variant="primary">Primary</Button>
        </>
      }
    >
      <Section title="Rows" description="A label and a description at the left, the control at the right edge of the column.">
        <Row title="Toggle" description="On and off, announced as a switch.">
          <Toggle label="Toggle" checked={toggle()} onChange={setToggle} />
        </Row>
        <Row title="Segmented" description="A few exclusive choices that fit in a line.">
          <Segmented
            label="Segmented"
            value={segment()}
            onChange={setSegment}
            items={[
              { value: "system", label: "System" },
              { value: "on", label: "On" },
              { value: "off", label: "Off" },
            ]}
          />
        </Row>
        <Row title="Select" description="A longer list of choices in a popover.">
          <Select
            label="Select"
            value={select()}
            onChange={setSelect}
            items={[
              { value: "one", label: "One" },
              { value: "two", label: "Two" },
              { value: "three", label: "Three" },
            ]}
          />
        </Row>
        <Row title="Select with a filter" description="A long list keeps the keyboard in the filter; arrows move, Enter picks.">
          <Select
            label="Model"
            mono
            button={model() ?? "Default"}
            value={model() ?? ""}
            onChange={setModel}
            filter={{ label: "Filter models", empty: "No model matches" }}
            clear={model() === null ? undefined : { label: "Use the default", onClear: () => setModel(null) }}
            items={Array.from({ length: 14 }, (_, index) => ({
              value: index === 0 ? "claude-sonnet-4-5" : `provider/model-${index}`,
              label: index === 0 ? "claude-sonnet-4-5" : `provider/model-${index}`,
              note: index === 0 ? "Subscription" : undefined,
            }))}
          />
        </Row>
        <Row title="Text field" description="A single line, in the UI face.">
          <TextField label="Text field" value={text()} onInput={setText} placeholder="Placeholder" />
        </Row>
        <Row title="Disabled" description="Half opacity, no events.">
          <Toggle label="Disabled" checked={false} disabled onChange={() => {}} />
        </Row>
      </Section>

      <Section title="Buttons" description="Variants by size, with the states a button has.">
        <Stack gap={3}>
          <Inline gap={2} wrap>
            <Button size="sm">Small</Button>
            <Button>Medium</Button>
            <Button size="lg">Large</Button>
            <Button variant="primary" size="lg">
              Primary
            </Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
          </Inline>
          <Inline gap={2} wrap>
            <Button disabled>Disabled</Button>
            <Button loading>Loading</Button>
            <Button variant="primary" loading>
              Saving
            </Button>
            <LinkButton>A link-like action</LinkButton>
          </Inline>
        </Stack>
      </Section>

      <Section title="Fields" description="Label, help and error line; a secret is hidden until asked." gap={3}>
        <Inline gap={5} wrap align="start">
          <TextField label="Name" labelled value="Quiet" onInput={() => {}} help="Shown in the sidebar." />
          <TextField label="Path" labelled value="/nope" onInput={() => {}} error="That folder does not exist." mono />
          <SecretField label="API key" labelled value={secret()} onInput={setSecret} showLabel="Show" hideLabel="Hide" />
        </Inline>
        <Inline gap={5} wrap>
          <Checkbox checked={checked()} onChange={setChecked} label="A checkbox" description="With a line under it." />
          <Chip pressed={chip()} onChange={setChip}>
            A chip
          </Chip>
        </Inline>
      </Section>

      <Section title="Choices" description="Exclusive options with a name and a line each.">
        <ChoiceList
          label="Mode"
          value={choice()}
          onChange={setChoice}
          items={[
            { value: "manual", title: "Manual", description: "Asks before every action." },
            { value: "accept", title: "Accept edits", description: "Edits go through, commands still ask." },
          ]}
        />
      </Section>

      <Section title="Notices and badges">
        <Notice>Information, in the muted tone.</Notice>
        <Notice tone="warning">A warning that deserves a look.</Notice>
        <Notice tone="danger" title="Something failed" actions={<LinkButton>Retry</LinkButton>}>
          An error announces itself to a screen reader.
        </Notice>
        <Notice boxed title="In a box">
          For a message that stands apart from the rows.
        </Notice>
        <Inline gap={2} wrap>
          <Badge>Neutral</Badge>
          <Badge tone="ok">Ok</Badge>
          <Badge tone="warn">Warning</Badge>
          <Badge tone="danger">Danger</Badge>
          <Badge tone="accent">Accent</Badge>
        </Inline>
        <Inline gap={2} wrap>
          <ConnectionBadge state="connected" label="Connected · 0.4.0" />
          <ConnectionBadge state="connecting" label="Connecting…" />
          <ConnectionBadge state="signIn" label="Sign-in needed" />
          <ConnectionBadge state="disconnected" label="Not connected" />
          <ConnectionBadge state="failed" label="Connection failed" />
          <ConnectionBadge state="incompatible" label="Incompatible version" />
        </Inline>
      </Section>

      <Section title="Cards and lists">
        <Card width="form">
          <Text tone="strong">A card</Text>
          <Text size="small" tone="muted">
            The one boxed surface; it holds a form or a group of fields.
          </Text>
          <Inline gap={2}>
            <Button variant="primary">Save</Button>
            <Button variant="ghost">Cancel</Button>
          </Inline>
        </Card>
        <List divided label="Items">
          <ListItem title="A list item" description="With a description and a badge." meta={<Badge tone="ok">Ready</Badge>} actions={<Button size="sm">Open</Button>} />
          <ListItem title="Selectable" description="The whole row is a button." onSelect={() => {}} selected />
          <ListItem title="Disabled" description="Half opacity." disabled />
        </List>
        <RovingRows />
        <EmptyState title="Nothing here yet">Add one to see it listed.</EmptyState>
        <EmptyState tone="error" action={<LinkButton>Retry</LinkButton>}>
          Could not load.
        </EmptyState>
        <div style={{ height: "260px" }}>
          <EmptyState fill icon={<LockIcon />} title="In place of a screen" action={<Button>Reconnect</Button>}>
            <Text size="small" tone="muted">
              Centred in the panel, with an icon over it.
            </Text>
          </EmptyState>
        </div>
        <Verbatim>{"Another program's words, kept as they came:\nED25519 key fingerprint is SHA256:EXAMPLE-FINGERPRINT-FOR-LAB-ONLY.\nAre you sure you want to continue connecting?"}</Verbatim>
      </Section>

      <Section title="Table">
        <Table fill label="Agents">
          <thead>
            <tr>
              <Th>Agent</Th>
              <Th>Mode</Th>
              <Th end>Runs</Th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <Td tone="strong">scout</Td>
              <Td tone="muted">read only</Td>
              <Td end>
                <Mono>24</Mono>
              </Td>
            </tr>
            <tr>
              <Td tone="strong">implementer</Td>
              <Td tone="warn">edits</Td>
              <Td end>
                <Mono>7</Mono>
              </Td>
            </tr>
          </tbody>
        </Table>
        <Footnote>Two agents.</Footnote>
        {/* A `flush` cell: its small ghost button keeps its text on the column's edge, under the header. */}
        <Table fill label="Agents and their modes">
          <thead>
            <tr>
              <Th>Agent</Th>
              <Th>Mode</Th>
              <Th>Network</Th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <Td tone="strong">build</Td>
              <Td flush>
                <Button size="sm" variant="ghost">
                  Ask
                </Button>
              </Td>
              <Td>on</Td>
            </tr>
          </tbody>
        </Table>
      </Section>

      <Section title="Mascot">
        <Inline gap={5} wrap>
          <Mascot />
          <Mascot still />
        </Inline>
      </Section>

      <Section title="Tabs and stepper">
        <Tabs
          label="Kinds"
          value={tab()}
          onChange={setTab}
          items={[
            { value: "agents", label: "Agents", count: 3 },
            { value: "skills", label: "Skills", count: 1 },
            { value: "servers", label: "Servers", count: 0 },
          ]}
        />
        <Stepper text="Step 2 of 4" steps={steps} onGo={() => {}} />
      </Section>

      <Section title="Floating" description="A popover, a menu, a dialog and a confirmation.">
        <Inline gap={2} wrap>
          <Popover
            open={pop()}
            onClose={() => setPop(false)}
            align="start"
            trigger={
              <Button onClick={() => setPop(!pop())} aria-expanded={pop()}>
                Popover
              </Button>
            }
          >
            <Stack gap={2}>
              <Text>Anything can sit in a popover.</Text>
              <Button size="sm" onClick={() => setPop(false)}>
                Close
              </Button>
            </Stack>
          </Popover>
          <Menu
            label="Actions"
            align="start"
            trigger={(state) => (
              <Button onClick={state.toggle} aria-haspopup="menu" aria-expanded={state.open}>
                Menu
              </Button>
            )}
            items={[{ label: "Rename", onSelect() {} }, { label: "Duplicate", onSelect() {} }, "divider", { label: "Delete", tone: "danger", onSelect() {} }]}
          />
          <Button onClick={() => setDialog(true)}>Dialog</Button>
          <Button variant="danger" onClick={() => setConfirm(true)}>
            Confirm
          </Button>
        </Inline>
        <Dialog
          open={dialog()}
          title="A dialog"
          onClose={() => setDialog(false)}
          actions={
            <Button variant="primary" onClick={() => setDialog(false)}>
              Done
            </Button>
          }
        >
          It traps the keyboard, closes on Escape and the scrim, and gives focus back.
        </Dialog>
        <Confirm
          open={confirm()}
          title="Turn the sandbox off?"
          confirmLabel="Turn off"
          cancelLabel="Keep it on"
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={() => setConfirm(false)}
        >
          Agents will run commands with your permissions.
        </Confirm>
      </Section>

      <RowGroup divided>
        <Row title="Divided group" description="Rows that belong together get a hairline between them.">
          <Toggle label="One" checked onChange={() => {}} />
        </Row>
        <Row title="Second row" description="Same grid, same left edge, same right edge.">
          <Toggle label="Two" checked={false} onChange={() => {}} />
        </Row>
      </RowGroup>
    </SettingsPage>
  )
}

/** Rows the keyboard moves between: one Tab stop, the arrows or J and K, Enter opens; Dismiss keeps its own click. */
function RovingRows() {
  let root: HTMLDivElement | undefined
  const [rows, setRows] = createSignal(["Fix the flaky login test", "Bump the parser", "Write the release notes"])
  const [opened, setOpened] = createSignal("")

  createListRoving(() => root)

  return (
    <div ref={root} data-quiet="rovingRows">
      <List divided label="Rows">
        <For each={rows()}>
          {(row) => (
          <ListItem
            roving
            title={row}
            description="Enter opens it."
            onSelect={() => setOpened(row)}
            actions={
              <LinkButton tone="muted" onClick={() => setRows(rows().filter((item) => item !== row))}>
                Dismiss
              </LinkButton>
            }
          />
          )}
        </For>
      </List>
      <Footnote quiet="rovingOpened">{opened() ? `Opened: ${opened()}` : "Nothing opened"}</Footnote>
    </div>
  )
}

export const Components = {
  render: () => (
    <Frame screen="settings" page="appearance" topbar={{ type: "title", text: "Settings", suffix: "Kit" }} nav={safetyNav}>
      <Everything />
    </Frame>
  ),
}

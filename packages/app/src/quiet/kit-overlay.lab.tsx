import { createSignal } from "solid-js"
import { useDialog } from "@opencode/ui/context/dialog"
import { Frame } from "./fixture/frame"
import { QuietWorktreeCleanup, type CleanupApi } from "./location/cleanup"
import { safetyNav } from "./fixture/settings"
import {
  Button,
  ChipTrigger,
  Confirm,
  Inline,
  LinkButton,
  Menu,
  Panel,
  Popover,
  Row,
  Section,
  Select,
  SettingsPage,
  Stack,
  Text,
  showConfirm,
} from "@opencode/quiet-kit"

// The floating things of the kit: a popover above and below, hung from coordinates and clamped into the window, as a panel;
// the Select as a field and as a chip, with a line under an option and a warning tone; the confirmation as a dialog, with a
// guard, as a single notice and inline; and the confirmation in the app's dialog stack. One thing is open per story, because
// an open popover closes when another is pressed. `?globals=theme:dark|light` picks the scheme.

export default {
  title: "Quiet/Kit/Overlay",
  id: "quiet-kit-overlay",
  parameters: { layout: "fullscreen" },
}

const shell = (page: string, title: string, children: () => import("solid-js").JSX.Element) => (
  <Frame screen="settings" page="appearance" topbar={{ type: "title", text: "Settings", suffix: "Overlay" }} nav={safetyNav}>
    <SettingsPage page={page} title={title}>
      {children()}
    </SettingsPage>
  </Frame>
)

const MODES = [
  { value: "manual", label: "Manual", description: "Asks before every change" },
  { value: "edits", label: "Accept edits", description: "Edits files without asking, asks for commands" },
  { value: "auto", label: "Auto", description: "Decides what is safe on its own" },
  { value: "bypass", label: "Bypass", description: "Never asks. Use in a sandbox.", tone: "warn" as const },
]

function Selects(props: { open?: boolean; placement?: "top" | "bottom"; value?: string }) {
  const [mode, setMode] = createSignal(props.value ?? "edits")
  const [branch, setBranch] = createSignal("main")

  return (
    <Stack gap={5}>
      <Row title="Field" description="The grey button of a form row, a short list.">
        <Select
          label="Field"
          value={branch()}
          onChange={setBranch}
          items={[
            { value: "main", label: "main" },
            { value: "dev", label: "dev" },
          ]}
        />
      </Row>
      <Row title="Chip" description="Outlined, with an icon, a mono tail and a caret; options with a line under them.">
        <Select
          label="Permission mode"
          trigger="chip"
          icon={<span>◇</span>}
          tail="⇧Tab"
          tone={mode() === "bypass" ? "warn" : undefined}
          placement={props.placement}
          sheet
          defaultOpen={props.open}
          value={mode()}
          onChange={setMode}
          items={MODES}
        />
      </Row>
    </Stack>
  )
}

export const Overview = {
  render: () =>
    shell("overlay", "Overlay", () => (
      <>
        <Section title="Select" description="Opens on ArrowDown and ArrowUp from the button; Home and End jump; Escape closes.">
          <Selects />
        </Section>
        <Section title="Menu">
          <Inline gap={2} wrap>
            <Menu
              label="Actions"
              trigger={(state) => <ChipTrigger label="Actions" tail="3" expanded={state.open} onClick={state.toggle} />}
              items={[{ label: "Rename", onSelect() {} }, { label: "Fork", onSelect() {}, tone: "warn" }, "divider", { label: "Delete", tone: "danger", onSelect() {} }]}
            />
            <Menu
              label="Actions above"
              placement="top"
              trigger={(state) => (
                <Button onClick={state.toggle} aria-expanded={state.open}>
                  Opens above
                </Button>
              )}
              items={[{ label: "One", onSelect() {} }, { label: "Two", onSelect() {} }]}
            />
          </Inline>
        </Section>
        <Section title="Panel" description="The surface of a popover, as a block in the page: the inbox aside, the inspector.">
          <Panel as="aside" label="Inbox">
            <Stack gap={2}>
              <Text tone="strong">A panel</Text>
              <Text size="small" tone="muted">
                panel-2, a hairline, the large radius, no shadow.
              </Text>
            </Stack>
          </Panel>
        </Section>
      </>
    )),
}

export const SelectChipOpen = {
  render: () => shell("overlay", "Select, open", () => <Selects open />),
}

/** Opens upwards: the trigger sits low in the page. */
export const SelectTop = {
  render: () =>
    shell("overlay", "Select, above", () => (
      <>
        <div style={{ height: "420px" }} />
        <Selects open placement="top" value="bypass" />
      </>
    )),
}

function PanelBody(props: { onClose: () => void; confirm?: boolean }) {
  const [confirming, setConfirming] = createSignal(props.confirm ?? false)
  const [method, setMethod] = createSignal("squash")

  return (
    <Stack gap={3}>
      <Text tone="strong">Pull request #51</Text>
      <Text size="small" tone="muted">
        Checks passed. Ready to merge into dev.
      </Text>
      <Select
        label="Merge method"
        value={method()}
        onChange={setMethod}
        items={[
          { value: "squash", label: "Squash and merge" },
          { value: "merge", label: "Create a merge commit" },
          { value: "rebase", label: "Rebase and merge" },
        ]}
      />
      {confirming() ? (
        <Confirm
          inline
          open
          title="Merge into dev?"
          description="This cannot be undone from here."
          confirmLabel="Merge"
          cancelLabel="Cancel"
          quiet="gitMergeConfirm"
          confirmQuiet="gitMergeConfirmButton"
          onCancel={() => setConfirming(false)}
          onConfirm={() => (setConfirming(false), props.onClose())}
        />
      ) : (
        <Inline gap={2}>
          <Button variant="primary" onClick={() => setConfirming(true)}>
            Merge
          </Button>
          <LinkButton onClick={props.onClose}>Close</LinkButton>
        </Inline>
      )}
    </Stack>
  )
}

/** A panel above its trigger, hung with `anchor="trigger"` so a card that clips its overflow cannot cut it. */
export const PanelAbove = {
  render: () => {
    const [open, setOpen] = createSignal(true)

    return shell("overlay", "Panel above", () => (
      <>
        <div style={{ height: "380px" }} />
        <Popover
          open={open()}
          onClose={() => setOpen(false)}
          anchor="trigger"
          placement="top"
          align="start"
          surface="panel"
          closeOnBlur
          width={340}
          role="dialog"
          label="Where to run"
          quiet="place-popover"
          trigger={
            <Button aria-expanded={open()} onClick={() => setOpen(!open())}>
              Where to run
            </Button>
          }
        >
          <Stack gap={3}>
            <Text tone="strong">Where to run</Text>
            <Text size="small" tone="muted">
              A click inside the panel does not close it; a press outside, Escape and a focus that leaves it (when asked) do.
            </Text>
            <Button variant="primary" onClick={() => setOpen(false)}>
              Done
            </Button>
          </Stack>
        </Popover>
      </>
    ))
  },
}

/** Anchored at the right edge of the window: the panel is pulled back in with the margin to spare. */
export const PanelClamped = {
  render: () => {
    const [open, setOpen] = createSignal(true)

    return shell("overlay", "Panel at the edge", () => (
      <Popover
        open={open()}
        onClose={() => setOpen(false)}
        anchor={() => ({ left: window.innerWidth - 60, right: window.innerWidth - 20, top: 220, bottom: 252 })}
        align="start"
        surface="panel"
        width={380}
        role="dialog"
        label="Pull request"
        trigger={<Button onClick={() => setOpen(!open())}>Pull request</Button>}
      >
        <PanelBody onClose={() => setOpen(false)} />
      </Popover>
    ))
  },
}

/** A panel with a select and an inline confirmation inside: Escape closes the confirmation, then the panel. */
export const NestedEscape = {
  render: () => {
    const [open, setOpen] = createSignal(true)

    return shell("overlay", "Nested Escape", () => (
      <Popover
        open={open()}
        onClose={() => setOpen(false)}
        anchor="trigger"
        align="start"
        surface="panel"
        width={380}
        role="dialog"
        label="Pull request"
        quiet="gitPopover"
        trigger={
          <Button aria-expanded={open()} onClick={() => setOpen(!open())}>
            Pull request
          </Button>
        }
      >
        <PanelBody onClose={() => setOpen(false)} confirm />
      </Popover>
    ))
  },
}

/** A guarded confirmation: the red button is dead for a moment, the focus is on the safe one. */
export const ConfirmGuarded = {
  render: () => {
    const [open, setOpen] = createSignal(true)

    return shell("overlay", "Confirm", () => (
      <>
        <Button variant="danger" onClick={() => setOpen(true)}>
          Remove worktree
        </Button>
        <Confirm
          open={open()}
          title="Remove this session's worktree?"
          description="Uncommitted work in it would be lost."
          confirmLabel="Remove"
          cancelLabel="Keep"
          danger
          armed
          armMs={60_000}
          quiet="worktree-dialog"
          confirmQuiet="worktree-remove"
          cancelQuiet="worktree-keep"
          onCancel={() => setOpen(false)}
          onConfirm={() => setOpen(false)}
        >
          <Text size="small" tone="muted">
            two-folders, three-folders
          </Text>
        </Confirm>
      </>
    ))
  },
}

/** The same button asks again with a different meaning: it is guarded anew, and the focus goes back to Keep. */
export const ConfirmRearm = {
  render: () => {
    const [second, setSecond] = createSignal(false)
    const [open, setOpen] = createSignal(true)

    return shell("overlay", "Confirm, asked again", () => (
      <Confirm
        open={open()}
        title={second() ? "It holds uncommitted work. Remove anyway?" : "Remove the worktree?"}
        confirmLabel={second() ? "Remove anyway" : "Remove"}
        cancelLabel="Keep"
        danger
        armed={second()}
        armMs={500}
        confirmQuiet="rearm-confirm"
        cancelQuiet="rearm-keep"
        onCancel={() => setOpen(false)}
        onConfirm={() => (second() ? setOpen(false) : setSecond(true))}
      />
    ))
  },
}

/** Something is running: Cancel is dead, and neither Escape nor a click outside the panel closes it. */
export const ConfirmBusy = {
  render: () => {
    const [open, setOpen] = createSignal(true)
    const [said, setSaid] = createSignal("nothing yet")

    return shell("overlay", "Confirm, busy", () => (
      <>
        <Confirm
          open={open()}
          title="Removing the worktree"
          description="This takes a moment."
          confirmLabel="Done"
          cancelLabel="Cancel"
          cancelDisabled
          confirmQuiet="busy-done"
          cancelQuiet="busy-cancel"
          onCancel={() => setSaid("cancelled")}
          onConfirm={() => setOpen(false)}
        />
        <Text tone="muted" quiet="busy-said">
          {said()}
        </Text>
      </>
    ))
  },
}

/** One button: a notice to acknowledge. */
export const ConfirmSingle = {
  render: () => {
    const [open, setOpen] = createSignal(true)

    return shell("overlay", "Confirm, one button", () => (
      <Confirm open={open()} title="Nothing to remove" description="Every worktree of this session is in use." cancelLabel="OK" single onCancel={() => setOpen(false)} onConfirm={() => {}} />
    ))
  },
}

/** Not a modal: a block in the page, `role="alertdialog"`, focus on Cancel, Escape cancels. */
export const ConfirmInline = {
  render: () =>
    shell("overlay", "Confirm, inline", () => (
      <Confirm inline open title="Allow Bypass?" description="It will not ask before running commands." confirmLabel="Allow" cancelLabel="Cancel" danger onCancel={() => {}} onConfirm={() => {}} />
    )),
}

function Bridge() {
  const dialog = useDialog()
  const [said, setSaid] = createSignal("nothing yet")

  return (
    <Stack gap={3}>
      <Button
        variant="danger"
        quiet="bridge-open"
        onClick={() =>
          showConfirm(dialog, {
            title: "Remove the worktree?",
            description: "Asked through the app's dialog stack.",
            confirmLabel: "Remove",
            cancelLabel: "Keep",
            danger: true,
            confirmQuiet: "bridge-confirm",
            cancelQuiet: "bridge-cancel",
            onConfirm: () => void setSaid("confirmed"),
            onCancel: () => void setSaid("cancelled"),
          })
        }
      >
        Ask
      </Button>
      <Button
        variant="danger"
        quiet="bridge-busy-open"
        onClick={() =>
          showConfirm(dialog, {
            title: "Removing the worktree",
            confirmLabel: "Done",
            cancelLabel: "Cancel",
            cancelDisabled: true,
            confirmQuiet: "bridge-busy-done",
            onConfirm: () => void setSaid("done"),
            onCancel: () => void setSaid("cancelled while busy"),
          })
        }
      >
        Ask while busy
      </Button>
      <Text tone="muted" quiet="bridge-said">
        {said()}
      </Text>
    </Stack>
  )
}

/** The kit panel in the app's dialog stack: its backdrop, Escape and focus return, the kit's look. */
export const ConfirmBridge = {
  render: () => shell("overlay", "Confirm in the dialog stack", () => <Bridge />),
}

function Cleanup() {
  const dialog = useDialog()

  // The server's answers: a clean tree, and a removal that is refused without force because it holds uncommitted work.
  const api: CleanupApi = {
    rpc: () => ({ inspect: async () => ({ branch: "fix/vpn", ignored: [], ignoredCount: 0, unmerged: 0 }) }),
    worktree: {
      remove: async (input: { force?: boolean }) => {
        if (!input.force) throw { data: { message: "1 file changed", forceRequired: true } }
      },
    },
  }

  const plan = { offers: [{ projectID: "p", directory: "/tmp/molly-fix-vpn", name: "molly-fix-vpn", branch: "fix/vpn" }], kept: [] }

  return (
    <Button
      quiet="cleanup-open"
      onClick={() => dialog.show(() => <QuietWorktreeCleanup plan={plan} api={api} close={() => dialog.close()} />)}
    >
      Archive the session
    </Button>
  )
}

/** The real "remove this session's worktree?" dialog, on the kit's Confirm, in the app's dialog stack, against a fake server. */
export const CleanupFlow = {
  render: () => shell("overlay", "Worktree cleanup", () => <Cleanup />),
}

import { createSignal, onCleanup, onMount } from "solid-js"
import { Toast, toaster } from "@opencode/ui/toast"
import { Button, Confirm, Inline, Popover, Row, Section, SettingsPage, Stack as Column } from "@molly/quiet-kit"
import { Frame } from "./fixture/frame"
import { safetyNav } from "./fixture/settings"
import { ToastRegion, showToast } from "@/shell/notifications/toast"

// The toast pile of the kit, behind `showToast` (`@/shell/notifications/toast`) as the app calls it: the tones, an action, a long
// text and a pile of several (folded in the corner; the pointer opens it), each as its own story so the pictures and the checks
// take one state at a time; `playground` has the buttons a person (and `quiet-fidelity/toast-behavior.mjs`) presses: a toast that
// goes by itself, one that stays, one with an action, a custom one that only its caller ends, four more on top of what is there,
// and a dialog and a popover to check that Escape stays with them. `?globals=theme:dark|light` picks the scheme.

export default {
  title: "Quiet/Kit/Toast",
  id: "quiet-kit-toast",
  parameters: { layout: "fullscreen" },
}

const long =
  "The server answered with a long message that does not fit on one line, so the toast has to wrap it: ECONNRESET while reading the response body from the provider, the request was retried twice and failed both times."

function Page(props: { fire?: () => void; children?: import("solid-js").JSX.Element }) {
  onMount(() => {
    if (!props.fire) return
    // The host registers as the page mounts; the toasts follow in the next frame.
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => props.fire?.()))

    onCleanup(() => cancelAnimationFrame(frame))
  })
  onCleanup(() => toaster.dismiss())

  return (
    <>
      <Frame screen="settings" page="appearance" topbar={{ type: "title", text: "Settings", suffix: "Toasts" }} nav={safetyNav}>
        <SettingsPage page="appearance" title="Toasts">
          {props.children}
        </SettingsPage>
      </Frame>
      <ToastRegion />
    </>
  )
}

export const Tones = {
  render: () => (
    <Page
      fire={() => {
        showToast({ variant: "success", title: "Changes saved", description: "Your settings are stored.", persistent: true })
        showToast({ variant: "error", title: "Could not save", description: "The server is not reachable.", persistent: true })
        showToast({ variant: "loading", title: "Checking for updates", persistent: true })
      }}
    />
  ),
}

export const Action = {
  render: () => (
    <Page
      fire={() =>
        showToast({
          title: "Update ready",
          description: "Restart Molly to finish the update.",
          persistent: true,
          actions: [
            { label: "Restart", onClick: () => {} },
            { label: "Later", onClick: "dismiss" },
          ],
        })
      }
    />
  ),
}

export const Long = {
  render: () => <Page fire={() => showToast({ variant: "error", title: "Request failed", description: long, persistent: true })} />,
}

export const Stack = {
  render: () => (
    <Page
      fire={() => {
        for (const title of ["Download started", "Changes saved", "Upload complete", "Ready to sync"]) showToast({ title, persistent: true })
      }}
    />
  ),
}

export const Playground = {
  render: () => {
    const [dialog, setDialog] = createSignal(false)
    const [popover, setPopover] = createSignal(false)
    const [log, setLog] = createSignal("")

    return (
      <Page>
        <Section title="Show a toast">
          <Column gap={4}>
            <Row title="Goes by itself" description="Closes after 1.5 seconds.">
              <Button quiet="toastTimed" onClick={() => showToast({ title: "Saved", description: "It closes by itself.", duration: 1500 })}>
                Show
              </Button>
            </Row>
            <Row title="Stays" description="Until it is closed.">
              <Button quiet="toastPersistent" onClick={() => showToast({ variant: "success", title: "Pinned", persistent: true })}>
                Show
              </Button>
            </Row>
            <Row title="With an action" description="The action runs once and closes the toast.">
              <Button
                quiet="toastAction"
                onClick={() =>
                  showToast({
                    title: "Update ready",
                    persistent: true,
                    actions: [
                      { label: "Restart", onClick: () => setLog("restart") },
                      { label: "Later", onClick: "dismiss" },
                    ],
                  })
                }
              >
                Show
              </Button>
            </Row>
            <Row title="Custom" description="Its caller draws it and ends it; Escape does not close it.">
              <Button
                quiet="toastCustom"
                onClick={() =>
                  toaster.show(
                    ({ toastId }) => (
                      <Toast toastId={toastId}>
                        <div data-slot="toast-v2-header">
                          <Toast.Content>
                            <Toast.Title>Moving your data</Toast.Title>
                          </Toast.Content>
                        </div>
                      </Toast>
                    ),
                    { persistent: true },
                  )
                }
              >
                Show
              </Button>
            </Row>
            <Row title="Four more" description="On top of what is already there: the oldest wait behind the shown three.">
              <Button
                quiet="toastMore"
                onClick={() => {
                  for (const title of ["Download started", "Changes saved", "Upload complete", "Ready to sync"]) showToast({ title, duration: 3000 })
                }}
              >
                Show
              </Button>
            </Row>
            <Row title="With a popover open" description="Escape belongs to the popover, not to a toast.">
              <Popover
                open={popover()}
                onClose={() => setPopover(false)}
                trigger={
                  <Button
                    quiet="toastPopover"
                    onClick={() => {
                      showToast({ title: "Beside the popover", persistent: true })
                      setPopover(true)
                    }}
                  >
                    Open
                  </Button>
                }
              >
                <div data-quiet="toastPopoverPanel">A popover</div>
              </Popover>
            </Row>
            <Row title="With a dialog open" description="Escape belongs to the dialog, not to a toast.">
              <Inline gap={3}>
                <Button
                  quiet="toastDialog"
                  onClick={() => {
                    showToast({ title: "Under the dialog", persistent: true })
                    setDialog(true)
                  }}
                >
                  Open
                </Button>
                <span data-quiet="toastLog">{log()}</span>
              </Inline>
            </Row>
          </Column>
        </Section>
        <Confirm
          open={dialog()}
          title="Delete the draft?"
          confirmLabel="Delete"
          cancelLabel="Cancel"
          danger
          onConfirm={() => setDialog(false)}
          onCancel={() => setDialog(false)}
        />
      </Page>
    )
  },
}

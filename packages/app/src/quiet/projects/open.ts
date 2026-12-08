import { createSignal } from "solid-js"

/**
 * The project whose settings the Projects page opens on ("Project settings…" in the place popover). A signal of the window:
 * the popover asks, the page takes it once when it mounts, so opening Settings later shows the list again.
 */
const [requested, setRequested] = createSignal<string>()

export const requestProjectSettings = (projectID: string) => setRequested(projectID)

export const takeRequestedProject = () => {
  const projectID = requested()

  setRequested(undefined)

  return projectID
}

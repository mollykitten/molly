import { createSignal } from "solid-js"

/**
 * The project whose settings the Projects page opens on ("Project settings…" in the place popover or in a project group's
 * menu in the sidebar). A signal of the window: the page follows it, also when it is already open, and clears it once it
 * has opened the editor, so opening Settings later shows the list again.
 */
const [requested, setRequested] = createSignal<string>()

export const requestProjectSettings = (projectID: string) => setRequested(projectID)

export const requestedProject = requested

export const clearRequestedProject = () => setRequested(undefined)

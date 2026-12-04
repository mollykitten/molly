import { createSignal } from "solid-js"

/**
 * Whether Settings shows the Claude Code import in place of the page it is on. A signal of the window, not of a page: the
 * Extensions and About pages open it, the screen shows it. The screen closes it when the page changes and when Settings
 * goes away, so the next time Settings opens nothing is on screen and nothing is read.
 */
const [open, setOpen] = createSignal(false)

export const isClaudeImportOpen = open

export const openClaudeImport = () => setOpen(true)

export const closeClaudeImport = () => setOpen(false)

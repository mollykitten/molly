import { createSignal } from "solid-js"
import type { Tab } from "./view"

/**
 * Whether Settings shows the Claude Code import in place of the page it is on, and the tab it opens on. A signal of the
 * window, not of a page: the Extensions, About and Projects pages open it, the screen shows it. The screen closes it when
 * the page changes and when Settings goes away, so the next time Settings opens nothing is on screen and nothing is read.
 */
const [open, setOpen] = createSignal<{ tab?: Tab } | undefined>()

export const isClaudeImportOpen = () => open() !== undefined

/** The tab the import was asked to open on; absent for its first. */
export const claudeImportTab = () => open()?.tab

export const openClaudeImport = () => setOpen({})

/** Opens the import on one tab (Settings → Projects opens it on Claude Desktop's presets). */
export const openClaudeImportAt = (tab: Tab) => setOpen({ tab })

export const closeClaudeImport = () => setOpen(undefined)

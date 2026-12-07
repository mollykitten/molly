// View model of the Quiet Design panel (screen 11, QuietDesign.dc.html). The component renders this; the plugin builds it
// from the canvas (the viewer's tweaks and the server's comment threads), and the Lab from the mockup's sample content.

export type QuietDesignControl =
  /** A color picked from a few swatches. */
  | { type: "swatches"; id: string; label: string; value: string; options: readonly string[]; onChange(value: string): void }
  | { type: "range"; id: string; label: string; value: number; min: number; max: number; step: number; unit?: string; onChange(value: number): void }
  | { type: "choice"; id: string; label: string; value: string; options: readonly string[]; onChange(value: string): void }
  | { type: "toggle"; id: string; label: string; value: boolean; onChange(value: boolean): void }
  | { type: "text"; id: string; label: string; value: string; onChange(value: string): void }

export type QuietDesignComment = {
  id: string
  /** The number of the pin on the artboard. */
  pin: number
  /** "You, 12:04". */
  meta: string
  status: "open" | "sent" | "resolved"
  /** The status in words: "Not sent", "Sent", "Resolved". */
  statusLabel: string
  text: string
  /** The agent's answer, once it resolved the comment: "Agent: raised the contrast to 4.6:1." */
  reply?: string
  onSend?: () => void
  onDelete?: () => void
}

export type QuietDesignAction = { label: string; disabled?: boolean; title?: string; onSelect?: () => void }

/** A choice of a few values, shown as segments. */
export type QuietDesignChoice<T extends string> = {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange(value: T): void
}

/** The export popover under Share: what to save, and the button that asks where. */
export type QuietDesignExport = {
  /** The popover's heading, "Export". */
  title: string
  format: QuietDesignChoice<"png" | "pdf" | "html" | "zip">
  /** This artboard or all of them; absent for HTML and ZIP, which always hold every artboard. */
  scope?: QuietDesignChoice<"current" | "all">
  /** PNG only. */
  scale?: QuietDesignChoice<"1" | "2">
  /** PNG only. */
  transparent?: { label: string; value: boolean; onChange(value: boolean): void }
  /** What the chosen format holds, in a sentence. */
  note: string
  /** "Export…"; busy while it renders and saves. */
  action: { label: string; busy: boolean; disabled?: boolean; onSelect(): void }
}

export type QuietDesignModel = {
  /** The accessible name of the panel, "Design panel". */
  label: string
  /** "Design". */
  title: string
  boards: {
    /** The current board's name, shown on the button: "Hero". */
    label: string
    value: string
    options: readonly { value: string; label: string }[]
    /** The accessible name of the picker. */
    description: string
    onSelect(value: string): void
  }
  /** The versions button; absent until versions exist. */
  version?: { label: string }
  play: QuietDesignAction
  share: QuietDesignAction
  /** The export popover that Share opens; absent where export is unavailable (the web), and Share stays disabled. */
  exporting?: QuietDesignExport
  tweaks: { title: string; controls: readonly QuietDesignControl[]; empty: string }
  comments: {
    title: string
    /** "1 open". */
    summary: string
    empty: string
    items: readonly QuietDesignComment[]
    sendLabel: string
    deleteLabel: string
  }
}

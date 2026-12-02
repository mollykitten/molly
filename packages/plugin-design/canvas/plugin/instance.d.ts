export interface CanvasInfo {
  readonly canvasId: string
  readonly url: string
  readonly sessionID?: string
}

export interface Viewer {
  readonly root: string
  readonly url: string
}

export interface Handlers {
  init(input: Record<string, unknown>, context?: { readonly sessionID?: string }): Promise<string>
  check(input: Record<string, unknown>): Promise<string>
  comments(input: Record<string, unknown>): Promise<string>
  resolve(input: Record<string, unknown>): Promise<string>
  view(input: Record<string, unknown>): Promise<string>
}

export interface Instance {
  dispose(): Promise<void>
  /** The check summary to append to a finished write or edit, or null when it touched no canvas file. */
  afterTool(tool: string, input: unknown): string | null
  /** The canvas the panel shows (the agent's, else the project's default), or null when there is none. */
  viewerTarget(): Promise<Viewer | null>
  /** The packaged demo board, copied where the viewer may write next to it. */
  demoViewer(): Promise<Viewer>
  /** The absolute canvas folder a tool call names (its `root`, else the default); throws the sentence the tool would answer. */
  rootPath(input: Record<string, unknown> | undefined): string
  readonly handlers: Handlers
  /** The chat notes for comments a viewer sends: the chip label, the model's subject and the sanitised comment text. */
  notes(comments: readonly unknown[], info: { readonly title: string; readonly root: string }): readonly ComposerNote[]
  /** The panel canvas's comments, oldest first, for the native column. */
  threads(): { readonly root: string | null; readonly items: readonly Thread[] }
  /** Chat notes for the user's own unresolved comments with these ids in the panel canvas. */
  notesFor(ids: readonly string[]): readonly ComposerNote[]
  /** Deletes a comment of the panel canvas. */
  removeComment(id: string): boolean
  /** The comments named in a sent prompt's text now count as sent; returns how many changed. */
  markSentFromPrompt(text: string): number
}

export interface Thread {
  readonly id: string
  readonly pin: number
  readonly source: "local" | "imported"
  readonly status: "open" | "sent" | "resolved"
  readonly createdAt: string
  readonly text: string
  readonly reply?: string
  readonly replyAuthor?: string
}

export interface ComposerNote {
  readonly id: string
  readonly label: string
  readonly subject: string
  readonly comment: string
}

/** The viewer's own files as texts; see `buildLiveViewerHtml`. */
export interface ViewerAssets {
  readonly template: string
  readonly css: string
  readonly support: string
  readonly frame: string
  readonly modules: Readonly<Record<string, string>>
}

/** Files a host that cannot read this package's folders supplies instead. */
export interface Assets {
  readonly viewer?: ViewerAssets
  /** The demo board by file name: a text, or `{ base64 }` for a binary file. */
  readonly demo?: Readonly<Record<string, string | { readonly base64: string }>>
}

export function createInstance(input: {
  directory: string
  stateDir?: string
  assets?: Assets
  onCanvas?: (root: string, info: CanvasInfo) => void
  deliver?: (comments: unknown[], info: { canvasId: string; root: string; title: string }) => unknown | Promise<unknown>
  log?: (text: string) => void
}): Instance

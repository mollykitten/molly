import styles from "./view.css?inline"

export { quietShellActive } from "./active"

export { quietInspectorModel, type QuietInspectorInput } from "./map"

export { QuietInspector } from "./view"

export type { Action, QuietInspectorModel } from "./model"

/** The stylesheet of the Quiet inspector view, as text: the plugin contributes it with `Style`, a host that renders the view on its own adds it itself. */
export const quietInspectorStyles = styles

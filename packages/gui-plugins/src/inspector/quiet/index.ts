import repos from "./repos.css?inline"
import styles from "./view.css?inline"

export { quietInspectorModel, quietReposModel, type QuietInspectorInput, type QuietLinksInput } from "./map"

export { commandError, linkCommand, unlinkCommand, type LinkCommand } from "./links"

export { quietLinkedSection } from "./linked"

export { QuietReposChip } from "./repos"

export { QuietInspector } from "./view"

export type {
  Action,
  QuietInspectorModel,
  QuietLinkedRow,
  QuietLinkedStatus,
  QuietRepo,
  QuietRepoControls,
  QuietReposModel,
} from "./model"

/** The stylesheet of the Quiet inspector view, as text: the plugin contributes it with `Style`, a host that renders the view on its own adds it itself. */
export const quietInspectorStyles = `${styles}\n${repos}`

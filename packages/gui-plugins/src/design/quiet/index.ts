import styles from "./view.css?inline"

export { QuietDesignPanel } from "./view"

export type { QuietDesignAction, QuietDesignComment, QuietDesignControl, QuietDesignModel } from "./model"

/** The stylesheet of the Quiet Design panel, as text: the plugin contributes it with `Style`, a host that renders the view on its own adds it itself. */
export const quietDesignStyles = styles

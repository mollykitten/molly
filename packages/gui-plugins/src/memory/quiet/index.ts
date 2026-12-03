import styles from "./view.css?inline"

export { createMemoryController, parseTokens, type MemoryClient, type MemoryRpc } from "./controller"

export { formatTokens, formatWhen, memoryFactKey, memoryModel, type MemoryActions, type MemoryInput, type MemoryUi } from "./map"

export { QuietMemory, QuietMemoryHistory } from "./view"

export { memoryText, type MemoryKey, type MemoryPlainKey, type MemoryPluralKey, type MemoryText } from "./strings"

export type {
  Badge,
  CardModel,
  Editor,
  FactModel,
  HistoryModel,
  Link,
  MemoryModel,
  SettingsEditorModel,
  SkillModel,
} from "./model"

/** The stylesheet of the Memory screen, as text: a host that renders the view on its own adds it itself. */
export const quietMemoryStyles = styles

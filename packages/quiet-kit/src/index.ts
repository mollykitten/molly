// The Quiet kit: tokens (`tokens.css`), looks (`kit.css`) and the components every Quiet screen is built from. Settings and the
// setup import from here and from nowhere else for controls, rows and pages (`discipline.test.ts` holds them to it).
import "./tokens.css"
import "./kit.css"

export { Button, Checkbox, ChoiceList, Field, SecretField, Segmented, TextArea, TextField, Toggle } from "./controls"

export type { ButtonProps, ChoiceItem, TextAreaProps, TextFieldProps } from "./controls"

export { Mascot } from "./mascot"

export { ColorField, Slider, Swatch } from "./range"

export { Inline, LinkButton, LinkedText, Mono, Stack, Text, VisuallyHidden } from "./layout"
export { linkRuns } from "./links"
export type { LinkRun } from "./links"

export type { Gap, TextProps } from "./layout"

export { PageTitle, Row, RowGroup, Section, SettingsHeadControl, SettingsPage } from "./page"

export type { RowProps, SectionProps, SettingsPageProps } from "./page"

export { Badge, Card, Chip, ConnectionBadge, createListRoving, EmptyState, Footnote, List, ListItem, Notice, Table, Td, Th, Tr, Verbatim } from "./surfaces"
export type { ConnectionState } from "./surfaces"

export { ToastHost } from "./toast"

export type { ToastHostProps } from "./toast"

export { ChipTrigger, Confirm, Dialog, Menu, Panel, Popover, QuietScope, Select, SelectionToolbar, showConfirm } from "./overlay"

export type { AnchorRect, ConfirmProps, DialogHost, PopoverProps, SelectItem } from "./overlay"

export { OptionList } from "./optionlist"

export type { OptionItem } from "./optionlist"

export { Stepper, Tabs } from "./nav"

export type { StepState } from "./nav"

export * from "./shell"

export * from "./transcript"

export { FindBar } from "./find"

// --- the live turn ---
export { Disclosure } from "./disclosure"
export {
  ComposerFrame,
  Elapsed,
  LiveLine,
  ProgressHairline,
  Shimmer,
  Spinner,
  StepRow,
  Steps,
  TailBox,
  TurnAnnounce,
  watchIconSwap,
} from "./live"
export { createSwapTracker, elapsedSeconds, thousands } from "./live-logic"
export type { StepStatus, TailLine } from "./live"
export { createSmoothText, motionReduced } from "./stream"
export { REVEAL, revealEnd, revealIdle, startReveal, stepReveal } from "./stream-logic"
export type { Reveal } from "./stream-logic"

// --- the sidebar of many sessions ---
export {
  Highlight,
  NavMore,
  NavNote,
  NavResults,
  NavScroll,
  NavSearch,
  NavSection,
  SearchResult,
  SelectionBar,
  SessionItem,
} from "./sidebar"
export type { Range } from "./sidebar"

// Additions for the plugin screens (inspector, memory, design, changes), one block each; a block holds only that screen's exports.
// --- inspector ---
export { InspectorPanel, Meter, RowButton } from "./inspector"

// --- memory ---
export { AsidePanel, CardGrid, FootLine, RecordRow, TimelineRow } from "./record"

// --- design ---
export { CommentItem, Pin, Workbench } from "./design"

// --- changes ---
export {
  ChangeAsk,
  ChangeBlock,
  ChangeBlocks,
  ChangeBody,
  ChangeCard,
  ChangeNote,
  ChangePath,
  ChangesBar,
  ChangesBody,
  ChangesPane,
  ChangesState,
  DiffCounts,
  FileRow,
  OpenIcon,
  RevertIcon,
  SplitIcon,
  StatusLetter,
  UnchangedIcon,
  UnifiedIcon,
} from "./diff"

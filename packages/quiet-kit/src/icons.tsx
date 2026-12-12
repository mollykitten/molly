import type { JSX } from "solid-js"

// The stroke icons of the mockups, path for path (24 grid). Each is decorative unless the caller labels the button.
type Props = { size?: number; width?: number }

const svg = (props: Props, fallbackWidth: number, children: JSX.Element, extra?: { fill?: boolean }) => (
  <svg
    aria-hidden="true"
    width={props.size ?? 16}
    height={props.size ?? 16}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width={props.width ?? fallbackWidth}
    stroke-linecap="round"
    stroke-linejoin={extra?.fill ? undefined : "round"}
  >
    {children}
  </svg>
)

export const MenuIcon = (props: Props) => svg(props, 1.8, <path d="M4 7h16M4 12h16M4 17h16" />)

export const PlusIcon = (props: Props) => svg(props, 1.8, <path d="M12 5v14M5 12h14" />)

export const AttachIcon = (props: Props) =>
  svg(props, 1.8, <path d="M21 11l-8.5 8.5a5 5 0 01-7-7L14 4a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L15 7" />)

export const ArrowUpIcon = (props: Props) =>
  svg(
    props,
    2.2,
    <>
      <path d="M12 19V5" />
      <path d="M5 12l7-7 7 7" />
    </>,
  )

export const ShieldIcon = (props: Props) => svg(props, 1.8, <path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z" />)

export const CircleIcon = (props: Props) => svg(props, 1.8, <circle cx="12" cy="12" r="9" />)

export const CircleCheckIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12l3 3 5-6" />
    </>,
  )

export const CircleMinusIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 12h7" />
    </>,
  )

export const CircleDotIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
    </>,
  )

export const ChevronDownIcon = (props: Props) => svg(props, 2, <path d="M6 9l6 6 6-6" />)

export const ChevronUpIcon = (props: Props) => svg(props, 2, <path d="M6 15l6-6 6 6" />)

export const ChevronRightIcon = (props: Props) => svg(props, 2, <path d="M9 6l6 6-6 6" />)

/** Two commits and a branch off the first: the sign of the sub-sessions a session started. */
export const BranchIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <circle cx="6" cy="5.5" r="2.5" />
      <circle cx="6" cy="18.5" r="2.5" />
      <circle cx="18" cy="9.5" r="2.5" />
      <path d="M6 8v8" />
      <path d="M18 12c0 3.8-2.8 5.6-7 5.9l-2.5.1" />
    </>,
  )

export const InspectorIcon = (props: Props) =>
  svg(
    props,
    1.7,
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M15 4v16" />
    </>,
  )

/** The sidebar's own panel, on the left: the button that folds it to its strip and opens it again. */
export const SidebarIcon = (props: Props) =>
  svg(
    props,
    1.7,
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M9 4v16" />
    </>,
  )

export const ChatIcon = (props: Props) => svg(props, 1.7, <path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z" />)

export const MemoryIcon = (props: Props) =>
  svg(
    props,
    1.7,
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
    </>,
  )

export const PlanIcon = (props: Props) => svg(props, 1.8, <path d="M5 7h14M5 12h14M5 17h9" />)

export const TerminalIcon = (props: Props) => svg(props, 1.8, <path d="M5 8l4 4-4 4M12 17h7" />)

/** A gauge: an arc and its needle, for a limit that spending is measured against. */
export const MeterIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <path d="M4 17a8 8 0 1116 0" />
      <path d="M12 17l3.5-4.5" />
    </>,
  )

export const InboxIcon = (props: Props) =>
  svg(
    props,
    1.7,
    <>
      <path d="M4 13l2.5-7h11L20 13v5a2 2 0 01-2 2H6a2 2 0 01-2-2z" />
      <path d="M4 13h4.5a3.5 3.5 0 007 0H20" />
    </>,
  )

/** The board: three columns of cards, of different heights, in a rounded frame. */
export const KanbanIcon = (props: Props) =>
  svg(
    props,
    1.7,
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M9 8v8M12 8v4M15 8v6" />
    </>,
  )

export const CalendarIcon = (props: Props) =>
  svg(
    props,
    1.7,
    <>
      <rect x="4" y="5" width="16" height="15" rx="3" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>,
  )

/** The state circle that runs: a full ring at 30% with an arc on top. */
export const CircleRunIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <circle cx="12" cy="12" r="9" opacity="0.3" />
      <path d="M12 3a9 9 0 019 9" />
    </>,
  )

export const CircleCrossIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9l6 6M15 9l-6 6" />
    </>,
  )

export const CloseIcon = (props: Props) => svg(props, 1.8, <path d="M6 6l12 12M18 6L6 18" />)

export const CirclePauseIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 9v6M14 9v6" />
    </>,
  )

export const WarningIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4M12 17.4v.2" />
    </>,
  )

export const GearIcon = (props: Props) =>
  svg(
    props,
    1.7,
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-2 2 2 2 0 01-2-2v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83 0 2 2 0 010-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 01-2-2 2 2 0 012-2h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 010-2.83 2 2 0 012.83 0l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 012-2 2 2 0 012 2v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 0 2 2 0 010 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 012 2 2 2 0 01-2 2h-.09a1.65 1.65 0 00-1.51 1z" />
    </>,
  )

export const LockIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <rect x="5" y="11" width="14" height="9" rx="2.5" />
      <path d="M8 11V8a4 4 0 018 0v3" />
    </>,
  )

// The Design panel's header: the board (layers), the preview (play) and the share (upload).
export const LayersIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <path d="M12 3l9 5-9 5-9-5z" />
      <path d="M3 13l9 5 9-5" />
    </>,
  )

export const PlayIcon = (props: Props) => svg(props, 1.8, <path d="M8 5l11 7-11 7z" />)

export const UploadIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <path d="M12 15V4M8 8l4-4 4 4" />
      <path d="M5 13v5a2 2 0 002 2h10a2 2 0 002-2v-5" />
    </>,
  )

/** The two marks of the forge a change lives on: `pull-request` (two nodes and a line, GitHub's) and `fox` (GitLab's head). The caller passes the literal; the kit knows no forge. */
export type ForgeIconKind = "pull-request" | "fox"

export const ForgeIcon = (props: Props & { icon: ForgeIconKind }) =>
  svg(
    props,
    1.8,
    <>
      {props.icon === "fox" ? (
        <path d="M12 21.2 3.2 14.6 2 10.6 5 3.4 8 10.4h8l3-7 3 7.2-1.2 4z" />
      ) : (
        <>
          <circle cx="6.5" cy="5.5" r="2.2" />
          <circle cx="6.5" cy="18.5" r="2.2" />
          <circle cx="17.5" cy="18.5" r="2.2" />
          <path d="M6.5 7.7v8.6" />
          <path d="M17.5 16.3V10a3 3 0 0 0-3-3H11" />
          <path d="m13 4-2.5 3L13 10" />
        </>
      )}
    </>,
  )

// The sidebar's: search, a check (a selected row), pin, archive and the three dots of a row's menu.
export const SearchIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>,
  )

export const CheckIcon = (props: Props) => svg(props, 2.2, <path d="M5 12.5l4.5 4.5L19 7.5" />)

/** Two stacked sheets: copy a message. */
export const CopyIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <rect x="9" y="9" width="11" height="11" rx="2.5" />
      <path d="M15 9V6.5A2.5 2.5 0 0012.5 4h-6A2.5 2.5 0 004 6.5v6A2.5 2.5 0 006.5 15H9" />
    </>,
  )

/** An opening quotation mark over a line: quote the selected text. */
export const QuoteIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <path d="M5 6h4v4.5c0 2.2-1.3 3.7-3.5 4.5" />
      <path d="M13 6h4v4.5c0 2.2-1.3 3.7-3.5 4.5" />
      <path d="M5 19h14" />
    </>,
  )

export const PinIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <path d="M9 4h6l-1 5 3 3v1.5H7V12l3-3z" />
      <path d="M12 13.5V20" />
    </>,
  )

export const ArchiveIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <rect x="3.5" y="4.5" width="17" height="4" rx="1.2" />
      <path d="M5 8.5V18a1.5 1.5 0 001.5 1.5h11A1.5 1.5 0 0019 18V8.5" />
      <path d="M10 12.5h4" />
    </>,
  )

export const MoreIcon = (props: Props) =>
  svg(
    props,
    1.8,
    <>
      <circle cx="6" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1.3" fill="currentColor" stroke="none" />
    </>,
  )

import { createSignal } from "solid-js"
import type { InboxEntry } from "./automations/model"
import { Frame } from "./fixture/frame"
import { automationsNav } from "./fixture/automations"
import { noticeItem, resultItems, waitingRows, workingRows } from "./fixture/inbox"
import type { InboxScreenModel, InboxSessionRow } from "./inbox/model"
import { QuietInboxPage } from "./inbox/screen"

// The Inbox screen on sample content: nothing at all, only sessions that wait, only results (one of them with nothing to open),
// and every section at once. The rows are live: Open says which row it opened (`data-quiet="inboxOpened"`), and Dismiss takes
// a result off the list.

export default {
  title: "Quiet/Inbox",
}

function InboxStory(props: { waiting?: InboxSessionRow[]; working?: InboxSessionRow[]; results?: InboxEntry[]; loading?: boolean }) {
  const [opened, setOpened] = createSignal("")
  const [results, setResults] = createSignal(props.results ?? [])

  const opening = (rows: InboxSessionRow[] = []) => rows.map((row) => ({ ...row, open: () => setOpened(row.key) }))

  const model = (): InboxScreenModel => ({
    loading: !!props.loading,
    waiting: opening(props.waiting),
    working: opening(props.working),
    results: {
      unread: results().filter((item) => item.unread).length,
      items: results().map((item) => ({
        ...item,
        open: item.open ? () => setOpened(item.key) : undefined,
        dismiss: () => setResults(results().filter((other) => other.key !== item.key)),
      })),
      onDismissAll: () => setResults([]),
    },
  })

  return (
    <Frame
      screen="inbox"
      topbar={{ type: "title", text: "Inbox" }}
      nav={automationsNav}
      places={{ active: "inbox", waiting: props.waiting?.length ?? 0, running: props.working?.length ?? 0 }}
    >
      <QuietInboxPage model={model()} />
      <span data-quiet="inboxOpened" hidden>
        {opened()}
      </span>
    </Frame>
  )
}

export const Empty = { render: () => <InboxStory /> }

export const Loading = { render: () => <InboxStory loading /> }

export const Waiting = { render: () => <InboxStory waiting={waitingRows} /> }

export const Everything = {
  render: () => <InboxStory waiting={waitingRows} working={workingRows} results={resultItems} />,
}

export const Results = { render: () => <InboxStory results={[resultItems[0]!, noticeItem]} /> }

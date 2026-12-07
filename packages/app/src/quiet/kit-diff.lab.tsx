import { createSignal, Show } from "solid-js"
import { Bare } from "./fixture/frame"
import {
  Button,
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
  EmptyState,
  FileRow,
  IconButton,
  LinkButton,
  OpenIcon,
  RevertIcon,
  Segmented,
  SplitIcon,
  StatusLetter,
  UnchangedIcon,
  UnifiedIcon,
} from "@opencode/quiet-kit"
import { ChevronDownIcon } from "@opencode/quiet-kit/icons"
import { useTheme } from "@opencode/ui/theme/context"

// The pieces of the Changes tab: its bar, the list of files beside the stack of cards, a card whose head sticks while its diff scrolls
// under it, the question before a revert, the runs of changes, and a line in place of the diff. The diff itself is the viewer's;
// here a few lines stand in for it. `?globals=theme:dark|light`.

export default {
  title: "Quiet/Kit/Diff",
  id: "quiet-kit-diff",
  parameters: { layout: "fullscreen" },
}

const files = [
  { path: "src/server.ts", name: "server.ts", dir: "src", status: "modified", letter: "M", additions: 2, deletions: 2 },
  { path: "docs/agents.md", name: "agents.md", dir: "docs", status: "added", letter: "A", additions: 3, deletions: 0 },
  { path: "src/old.ts", name: "old.ts", dir: "src", status: "deleted", letter: "D", additions: 0, deletions: 14 },
]

const lines = ["line 1 of the file", "const port = 4096", "line 3 of the file"]

function Card(props: { file: (typeof files)[number]; folded?: boolean; ask?: boolean; blocks?: boolean; note?: string }) {
  return (
    <ChangeCard
      quiet="changesCard"
      path={props.file.path}
      folded={props.folded}
      lead={
        <>
          <IconButton size={28} class="qk-change-fold" label="Hide diff" expanded={!props.folded}>
            <ChevronDownIcon />
          </IconButton>
          <StatusLetter status={props.file.status} letter={props.file.letter} />
          <ChangePath path={props.file.path} name={props.file.name} dir={props.file.dir} />
          <DiffCounts additions={props.file.additions} deletions={props.file.deletions} hideZero />
        </>
      }
      actions={
        <>
          <Show when={props.blocks}>
            <LinkButton plain>2 changes</LinkButton>
          </Show>
          <IconButton size={28} label="Open in editor">
            <OpenIcon />
          </IconButton>
          <IconButton size={28} label="Revert file" expanded={props.ask}>
            <RevertIcon />
          </IconButton>
        </>
      }
    >
      {props.ask ? (
        <ChangeAsk
          strip
          role="alertdialog"
          label="Put this file back"
          actions={
            <>
              <Button>Cancel</Button>
              <Button variant="danger">Revert</Button>
            </>
          }
        >
          Put this file back as it was before this session?
        </ChangeAsk>
      ) : null}
      {props.blocks ? (
        <ChangeBlocks label="Changes in this file">
          <ChangeBlock
            index={0}
            label="Line 3"
            counts={<DiffCounts additions={1} deletions={1} hideZero />}
            actions={<LinkButton plain>Revert change</LinkButton>}
          />
          <ChangeBlock index={1}>
            <ChangeAsk
              actions={
                <>
                  <Button>Cancel</Button>
                  <Button variant="danger">Revert</Button>
                </>
              }
            >
              Put these lines back?
            </ChangeAsk>
          </ChangeBlock>
        </ChangeBlocks>
      ) : null}
      {props.folded ? (
        <ChangeNote>Large diff, 2,100 changed lines. It draws when you open it.</ChangeNote>
      ) : (
        <ChangeBody quiet="changesDiff">
          {props.note ? (
            <ChangeNote>{props.note}</ChangeNote>
          ) : (
            <ChangeNote>{lines.join(" / ")}</ChangeNote>
          )}
        </ChangeBody>
      )}
    </ChangeCard>
  )
}

function Everything(props: { state?: "ready" | "loading" | "empty" | "failed" }) {
  const theme = useTheme()
  const [scope, setScope] = createSignal("session")
  const [layout, setLayout] = createSignal("unified")
  const [unchanged, setUnchanged] = createSignal(false)
  const [current, setCurrent] = createSignal(files[0]!.path)
  const state = () => props.state ?? "ready"

  return (
    <Bare>
      <div class="q-root" data-th={theme.mode()}>
        <ChangesPane label="Changes" quiet="changes">
          <ChangesBar
            title="Changes"
            summary={
              state() === "ready" ? (
                <>
                  3 files
                  <DiffCounts additions={5} deletions={16} />
                </>
              ) : undefined
            }
          >
            <Segmented
              size="sm"
              label="Show changes of"
              value={scope()}
              items={[
                { value: "session", label: "Session" },
                { value: "turn", label: "Last turn" },
                { value: "git", label: "Working tree" },
              ]}
              onChange={setScope}
            />
            <Segmented
              size="sm"
              label="Diff layout"
              value={layout()}
              items={[
                { value: "unified", label: "Unified", title: "Unified", icon: <UnifiedIcon /> },
                { value: "split", label: "Split", title: "Split", icon: <SplitIcon /> },
              ]}
              onChange={setLayout}
            />
            <IconButton size={28} label="Show unchanged lines" pressed={unchanged()} onClick={() => setUnchanged(!unchanged())}>
              <UnchangedIcon />
            </IconButton>
          </ChangesBar>
          {state() === "ready" ? (
            <ChangesBody
              filesLabel="Changed files"
              files={files.map((file) => (
                <FileRow {...file} current={current() === file.path} onClick={() => setCurrent(file.path)} />
              ))}
            >
              <Card file={files[0]!} ask blocks />
              <Card file={files[1]!} />
              <Card file={files[2]!} folded />
            </ChangesBody>
          ) : (
            <ChangesState>
              {state() === "loading" ? <EmptyState tone="loading">Loading changes</EmptyState> : null}
              {state() === "empty" ? <EmptyState>The agent has not changed any files in this session.</EmptyState> : null}
              {state() === "failed" ? (
                <EmptyState tone="error" title="Could not load the changes" action={<Button>Try again</Button>}>
                  The server did not answer.
                </EmptyState>
              ) : null}
            </ChangesState>
          )}
        </ChangesPane>
      </div>
    </Bare>
  )
}

export const Tab = { render: () => <Everything /> }

export const Loading = { render: () => <Everything state="loading" /> }

export const Empty = { render: () => <Everything state="empty" /> }

export const Failed = { render: () => <Everything state="failed" /> }

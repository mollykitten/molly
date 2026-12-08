import { createSignal, For, Show } from "solid-js"
import { Markdown } from "@opencode/session-ui/markdown"
import { installMarkdownMedia } from "@/runtime/markdown-media"
import { Frame } from "./fixture/frame"
import { safetyNav } from "./fixture/settings"
import { markdownReply } from "./fixture/markdown"
import { workingTurns } from "./fixture/session"
import type { QuietBlock } from "./session/model"
import { ChatIcon, MeterIcon, PlanIcon, QuoteIcon, TerminalIcon } from "@molly/quiet-kit/icons"
import {
  ActionCard,
  Badge,
  Bubble,
  Button,
  Card,
  Chip,
  CodeBlock,
  Collapsible,
  CopyButton,
  createMessageRoving,
  DiffCard,
  IconButton,
  Inline,
  Inset,
  LinkButton,
  Mono,
  Notice,
  ProgressCount,
  ProgressIcon,
  ProgressList,
  Prose,
  Reply,
  RevertIcon,
  Section,
  SelectionToolbar,
  SettingsPage,
  Stack,
  StepRow,
  Steps,
  Text,
  TextArea,
  ToolRow,
  ToolRows,
  TurnError,
} from "@molly/quiet-kit"
import type { ProgressItem } from "@molly/quiet-kit"

installMarkdownMedia()

// The conversation's pieces in their states, on the content of the session mockup (`fixture/session.ts`) and the reply of the
// markdown Lab (`fixture/markdown.ts`). `?globals=theme:dark|light` picks the scheme.

export default {
  title: "Quiet/Kit transcript",
  id: "quiet-kit-transcript",
  parameters: { layout: "fullscreen" },
}

const turn = workingTurns.find((item) => item.type === "assistant")

// SAFETY: `type` is the discriminant that `find` checks, so the block found is the member `Extract` names.
const block = <T extends QuietBlock["type"]>(type: T) => turn?.blocks.find((item) => item.type === type) as Extract<QuietBlock, { type: T }> | undefined

const prompt = workingTurns.find((item) => item.type === "user")

const diff = block("diff")

const approval = block("approval")?.model

const actions = block("actions")

const planSteps: ProgressItem[] = [
  { text: "Find the race", status: "completed", label: "Done" },
  { text: "Wait for the core to close", status: "completed", label: "Done" },
  { text: "Network-switch test", status: "in_progress", label: "In progress", trailing: <Badge dot tone="accent" title="Working" /> },
  { text: "Check on the emulator and read the logs of the second run, which wraps onto a second line in a narrow column", status: "pending", label: "Not done" },
  { text: "Old approach", status: "skipped", label: "Skipped" },
]

// A provider's refusal as the server stored it: the text the card shows as it came, and the response body folded under it.
const REFUSED =
  "API Error: 400 Third-party apps now draw from your extra usage, not your plan limits. Add more at claude.ai/settings/usage and keep going."

const REFUSED_BODY = JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: REFUSED.slice(15) } }, null, 2)

const column = { "max-width": "var(--qk-transcript)", width: "100%" } as const

/** A copy button's state as the app holds it: copied for a moment after each press. */
function useCopied() {
  const [copied, setCopied] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  return {
    copied,
    copy: () => {
      clearTimeout(timer)
      setCopied(true)
      timer = setTimeout(() => setCopied(false), 1500)
    },
  }
}

function CopyQuoteStory() {
  const ask = useCopied()
  const first = useCopied()
  const last = useCopied()
  const [quoted, setQuoted] = createSignal<string>()
  const [details, setDetails] = createSignal(false)
  let scope: HTMLDivElement | undefined
  // Tab lands on one message, the arrows and Home/End move between them.
  createMessageRoving(() => scope)

  const copy = (state: ReturnType<typeof useCopied>) => (
    <CopyButton label="Copy message" doneLabel="Copied" copied={state.copied()} onCopy={state.copy} />
  )

  return (
    <div ref={scope}>
      <Stack gap={5}>
        <Bubble quiet="userBubble" actionsQuiet="userBubbleActions" label="Your message" onCopy={ask.copy} actions={copy(ask)}>
          Why does the tunnel crash on a network switch?
        </Bubble>
        <Reply
          quiet="assistant"
          actionsQuiet="replyActions"
          label="Molly's reply"
          onCopy={first.copy}
          actions={copy(first)}
          stats={["9 s", "↓ 0.6k"]}
        >
          <Prose>
            <p>The old core was still open when the new one started. Hover this reply for its button and the turn's numbers.</p>
          </Prose>
        </Reply>
        <Reply quiet="assistant" actionsQuiet="replyActions" held label="Molly's reply" stats={["Failed", "5 s", "↓ 0k"]}>
          <TurnError
            quiet="turnError"
            title="The provider refused the request"
            text={REFUSED}
            detail={REFUSED_BODY}
            detailLabel="Full response"
            open={details()}
            onToggle={setDetails}
          />
        </Reply>
        <Reply
          quiet="assistant"
          actionsQuiet="replyActions"
          pinned
          label="Molly's reply"
          onCopy={last.copy}
          actions={copy(last)}
          stats={["41 s", "↓ 1.8k"]}
        >
          <Prose>
            <p>The controller now waits for the old core to close before it starts the new one. Select a few words here.</p>
          </Prose>
        </Reply>
        <Show when={quoted()}>
          {(text) => (
            <Notice variant="line" wrap icon={<QuoteIcon size={14} />} title="Quoted">
              {text()}
            </Notice>
          )}
        </Show>
      </Stack>
      <SelectionToolbar scope={() => scope} label="Selected text" quiet="quoteBar">
        {(text, done) => (
          <Button
            size="sm"
            variant="ghost"
            quiet="quoteButton"
            icon={<QuoteIcon size={14} />}
            onClick={() => {
              setQuoted(text())
              done()
            }}
          >
            Quote
          </Button>
        )}
      </SelectionToolbar>
    </div>
  )
}

function Plan(props: { open: boolean; onToggle: (open: boolean) => void }) {
  const current = planSteps[2]!

  return (
    <Card as="section" tone="panel" radius="xl" padding="none" aria-label="Plan" quiet="plan">
      <div>
        <Collapsible
          variant="row"
          open={props.open}
          onToggle={props.onToggle}
          quiet="planHead"
          triggerQuiet="planToggle"
          label={
            <Show when={!props.open} fallback={<Text tone="strong">Plan</Text>}>
              <Inline gap={2}>
                <ProgressIcon status={current.status} />
                <span>{current.text}</span>
              </Inline>
            </Show>
          }
          trailing={<ProgressCount quiet="planCount">3 of 5</ProgressCount>}
        >
          <ProgressList items={planSteps} label="Plan" quiet="planSteps" />
        </Collapsible>
      </div>
    </Card>
  )
}

function Everything() {
  const [group, setGroup] = createSignal(true)
  const [closed, setClosed] = createSignal(false)
  const [plan, setPlan] = createSignal(true)
  const [planClosed, setPlanClosed] = createSignal(false)
  const [feedback, setFeedback] = createSignal("")
  const [keeping, setKeeping] = createSignal(true)
  const [pressed, setPressed] = createSignal(true)

  return (
    <SettingsPage
      page="kit-transcript"
      title="Transcript"
      description="The pieces of a conversation: asks with their answers, disclosures, code and diffs, progress, the person's message and the model's markdown."
    >
      <Section title="A turn" description="The session mockup's turn: a bubble, a text, a group of actions, a diff, an ask.">
        <div style={column}>
          <Stack gap={5}>
            <Bubble quiet="userBubble">{prompt?.type === "user" ? prompt.text : ""}</Bubble>
            <Stack gap={4}>
              <Text as="p">{"I looked at the customer's logs: the crash always happens 200–300 ms after a network change."}</Text>
              <Show when={actions}>
                {(item) => (
                  <Steps
                    quiet="toolGroup"
                    summaryQuiet="toolSummary"
                    listQuiet="toolList"
                    summary={item().summary}
                    open={group()}
                    onToggle={() => setGroup(!group())}
                  >
                    <For each={item().steps}>
                      {(step) => (
                        <StepRow
                          quiet="toolRow"
                          status={step.status}
                          verb={step.verb}
                          target={step.target}
                          note={step.note?.text}
                          noteTone={step.note?.tone}
                        />
                      )}
                    </For>
                  </Steps>
                )}
              </Show>
              <Show when={diff}>{(item) => <DiffCard file={item().file} lines={item().lines} quiet="diffCard" />}</Show>
              {/* `wrap`: a long line breaks inside the card, for a change the person approves line by line. */}
              <DiffCard
                file="agents/link-checker.md"
                wrap
                quiet="diffCardWrap"
                lines={[
                  { kind: "ctx", text: "---" },
                  { kind: "del", text: "description: Checks the links in the docs." },
                  {
                    kind: "add",
                    text: "description: Checks the links in the docs, the README and every page under site/, and lists each broken one with its file, line and the status the server answered.",
                  },
                  { kind: "add", text: "command: npx -y @acme/link-checker --root . --include docs --include README.md --include site --format table" },
                ]}
              />
              <Show when={approval}>
                {(item) => (
                  <ActionCard
                    quiet="approval"
                    icon={<TerminalIcon size={16} />}
                    title={item().title}
                    meta={item().meta}
                    hint={item().hint}
                    actionsQuiet="approvalActions"
                    actions={
                      <>
                        <Button variant="primary" size="lg">
                          {item().primary.label}
                        </Button>
                        <Button size="lg">{item().secondary?.label}</Button>
                        <Button variant="ghost" size="lg">
                          {item().deny?.label}
                        </Button>
                      </>
                    }
                  >
                    <Inset code>{item().command}</Inset>
                  </ActionCard>
                )}
              </Show>
            </Stack>
          </Stack>
        </div>
      </Section>

      <Section
        title="Message with an action"
        description="The person's message with a button of its own, rewind to here: it shows while the message is hovered or holds the focus (Tab reaches it), and always on a screen with no hover. Under the rewind, the line that says what it did and offers the way back."
      >
        <div style={column}>
          <Stack gap={4}>
            <Bubble
              quiet="userBubble"
              actionsQuiet="userBubbleActions"
              actions={
                <IconButton quiet="rewindButton" size={28} label="Rewind to here" title="Rewind to here">
                  <RevertIcon size={14} />
                </IconButton>
              }
            >
              Now rename the helper to readToken everywhere.
            </Bubble>
            <Notice
              variant="line"
              wrap
              quiet="rewound"
              icon={<RevertIcon size={14} />}
              title="Rewound to your message"
              actions={<LinkButton>Undo</LinkButton>}
            >
              2 files put back. 1 file stays as it is: a sub-session changed it too. Your next message makes this final.
            </Notice>
          </Stack>
        </div>
      </Section>

      <Section
        title="Copy and quote"
        description="Every message copies whole as markdown: its button (a copy icon that turns into a check for a moment) or ⌘C on the focused message. A reply's button hangs in the gap under it and shows on hover or focus; the last reply keeps it in sight. Select text in the reply below: a bar floats over the selection's last line with Quote."
      >
        <div style={column}>
          <CopyQuoteStory />
        </div>
      </Section>

      <Section title="Action card" description="A risky ask turns the answers round; a long answer ends in an ellipsis; busy waits; failed rings in the error colour.">
        <div style={column}>
          <Stack gap={4}>
            <ActionCard
              quiet="approval"
              risky
              icon={<MeterIcon size={16} />}
              title="Raise the spend cap?"
              meta="session · $5.00"
              hint="The cap protects the session from a loop. Raising it lets the team keep going."
              actions={
                <>
                  <Button variant="primary" size="lg">
                    Keep the cap
                  </Button>
                  <Button size="lg">Raise to $10 for this session and every other session in this project</Button>
                  <Button variant="ghost" size="lg">
                    Raise it
                  </Button>
                </>
              }
            />
            <ActionCard
              quiet="proposal"
              busy
              icon={<ChatIcon size={16} />}
              title="Suggested session"
              meta="Sonnet · worktree"
              actions={
                <>
                  <Button variant="primary" size="lg" disabled>
                    Start it
                  </Button>
                  <Button variant="ghost" size="lg" disabled>
                    Not now
                  </Button>
                </>
              }
            >
              <Stack gap={1}>
                <Text size="heading" tone="strong">
                  Verify the netswitch fix
                </Text>
                <Text clip tone="muted">
                  Run the vpn tests on an arm64 emulator and report which ones are flaky, with the log of each failed run attached.
                </Text>
                <Text size="small" tone="muted">
                  Reads the worktree, never writes.
                </Text>
              </Stack>
            </ActionCard>
            <ActionCard
              quiet="proposal"
              state="failed"
              icon={<ChatIcon size={16} />}
              title="Suggested session"
              error="Could not start the session: the worktree is locked."
              actions={
                <>
                  <Button variant="primary" size="lg">
                    Start it
                  </Button>
                  <Button variant="ghost" size="lg">
                    Not now
                  </Button>
                </>
              }
            >
              <Text size="heading" tone="strong">
                Verify the netswitch fix
              </Text>
            </ActionCard>
          </Stack>
        </div>
      </Section>

      <Section title="Plan approval" description="The plan as markdown on an inset, an optional field for what should change, three answers.">
        <div style={column}>
          <ActionCard
            quiet="planCard"
            icon={<PlanIcon size={16} />}
            title="Plan"
            error={keeping() ? undefined : "The mode could not be changed. Nothing was answered."}
            actionsQuiet="planActions"
            actions={
              <>
                <Button variant="primary" size="lg">
                  Approve and accept edits
                </Button>
                <Button size="lg">Approve (manual)</Button>
                <Button variant="ghost" size="lg" aria-expanded={keeping()} onClick={() => setKeeping(!keeping())}>
                  {keeping() ? "Send to the agent" : "Keep planning"}
                </Button>
              </>
            }
          >
            <Inset quiet="planCardBody">
              <Prose>
                <Markdown text={"## Plan\n\n1. Debounce the connectivity events by 400 ms\n2. Start the new core after `onClosed`\n3. Add `netswitch_test.dart`\n\nThe change is limited to `lib/vpn/`."} cacheKey="lab:plan" />
              </Prose>
            </Inset>
            <Show when={keeping()}>
              <TextArea label="What should change?" labelled={false} rows={3} placeholder="What should change in the plan?" value={feedback()} onInput={setFeedback} quiet="planFeedback" />
            </Show>
          </ActionCard>
        </div>
      </Section>

      <Section title="Progress" description="A plan under the last message: one line closed, every step open. Statuses read aloud; a skipped step is struck through.">
        <div style={column}>
          <Stack gap={4}>
            <Plan open={plan()} onToggle={setPlan} />
            <Card as="section" tone="panel" radius="xl" padding="none" aria-label="Plan, closed">
              <div>
                <Collapsible
                  variant="row"
                  open={planClosed()}
                  onToggle={setPlanClosed}
                  label={
                    <Show when={!planClosed()} fallback={<Text tone="strong">Plan</Text>}>
                      <Inline gap={2}>
                        <ProgressIcon status="in_progress" />
                        <span>Network-switch test</span>
                      </Inline>
                    </Show>
                  }
                  trailing={<ProgressCount>3 of 5</ProgressCount>}
                >
                  <ProgressList items={planSteps} label="Plan" />
                </Collapsible>
              </div>
            </Card>
          </Stack>
        </div>
      </Section>

      <Section title="Code" description="A shell card with output that scrolls, and the diff above.">
        <div style={column}>
          <Stack gap={4}>
            <CodeBlock
              quiet="shellCard"
              mono
              icon={<TerminalIcon size={14} />}
              title="flutter test test/vpn/ --reporter expanded --coverage --no-pub --concurrency=4 --dart-define=NETSWITCH=1"
              status="exit 0"
              outputLabel="Output"
              output={Array.from({ length: 24 }, (_, index) => `00:${String(index).padStart(2, "0")} +${index + 1}: test/vpn/netswitch_test.dart: switches ${index + 1} times`).join("\n")}
            />
            <CodeBlock mono icon={<TerminalIcon size={14} />} title="git status --short" output={" M lib/vpn/tunnel_controller.dart\n?? test/vpn/netswitch_test.dart"} />
          </Stack>
        </div>
      </Section>

      <Section title="Collapsible" description="Bare for a line of text, row for a box; closed and open; the focus ring is the kit's.">
        <div style={column}>
          <Stack gap={3}>
            <Collapsible open={closed()} onToggle={setClosed} label="4 actions · 9 s">
              <Text tone="muted">The rows of the group.</Text>
            </Collapsible>
            <Collapsible open={false} label="Found the cause and fixed the controller · 4 actions" />
          </Stack>
        </div>
      </Section>

      <Section title="Tool rows" description="A label and what it was, in mono: indented under a disclosure, or results that follow one another and sit together.">
        <div style={column}>
          <Stack gap={4}>
            <ToolRows>
              <ToolRow label="design">write Hero.dc.html +14 −9</ToolRow>
              <ToolRow label="design">check Hero.dc.html · 0 issues</ToolRow>
              <ToolRow label="design">resolve comment 2 · button contrast 4.6:1, a detail long enough to wrap onto a second line in a narrow column</ToolRow>
            </ToolRows>
            <ToolRow label="test">flutter test · 46 passed</ToolRow>
          </Stack>
        </div>
      </Section>

      <Section title="Notice" description="One quiet line for a note from another session, the decision Auto made; a filled error; text that keeps its line breaks.">
        <div style={column}>
          <Stack gap={3}>
            <Notice variant="line" quiet="sessionNote" icon={<ChatIcon size={14} />} title="Opus" actions={<LinkButton tone="muted">Open</LinkButton>}>
              Verified the fix on the emulator and found two flaky tests in the reconnect path of the second run.
            </Notice>
            <Notice variant="line" quiet="permissionNote">
              Auto allowed <Mono tone="muted">git status</Mono>
            </Notice>
            <Notice variant="line" tone="warning" quiet="permissionNote">
              Auto declined <Mono>rm -rf build</Mono>
            </Notice>
            <Notice variant="line" wrap tone="warning" quiet="permissionNote">
              Auto declined: deleting a remote branch is outside this task, so it stays where it is until you say otherwise and approve the command yourself.
            </Notice>
            <Notice variant="filled" tone="danger" preserveWhitespace>
              {"Could not push.\n  remote: Permission denied"}
            </Notice>
          </Stack>
        </div>
      </Section>

      <Section title="Next step" description="The recap, one question, the first answer filled. It comes in with a short rise.">
        <div style={column}>
          <ActionCard
            as="section"
            tone="card"
            quiet="wrapup"
            label="Next step"
            hint={undefined}
            actions={
              <>
                <Button variant="primary" size="lg" quiet="wrapup-create_pr">
                  Create PR
                </Button>
                <Button size="lg" quiet="wrapup-reply">
                  Keep testing
                </Button>
              </>
            }
          >
            <Text as="p" quiet="wrapupRecap">
              The tests are green, including the new netswitch_test.dart.
            </Text>
            <Text as="p" size="heading" tone="strong" quiet="wrapupAsk">
              Open a pull request?
            </Text>
          </ActionCard>
        </div>
      </Section>

      <Section title="Badge and chip" description="A muted badge, with a dot; a filter chip; a chip that opens something.">
        <Inline gap={2} wrap>
          <Badge tone="muted">Muted</Badge>
          <Badge tone="muted" dot>
            Muted with a dot
          </Badge>
          <Badge tone="accent" dot>
            Working
          </Badge>
          <Badge tone="warn" dot>
            Waiting
          </Badge>
          <Chip pressed={pressed()} onChange={setPressed}>
            Filter
          </Chip>
          <Chip icon={<TerminalIcon size={14} />} haspopup="menu" expanded={false} onClick={() => {}}>
            main
          </Chip>
          <Chip haspopup="menu" expanded onClick={() => {}}>
            Open
          </Chip>
        </Inline>
      </Section>

      <Section title="Prose headings" description="h1, h2 and h3 of a reply: three sizes, each larger than the body text.">
        <div style={column}>
          <Prose quiet="markdownHeadings">
            <Markdown
              text={"# Heading one\n\nBody text under the first heading, so the size of the body is next to it.\n\n## Heading two\n\n- A list item\n- Another item\n\n### Heading three\n\n```ts\nconst retries = 2\n```"}
              cacheKey="lab:headings"
            />
          </Prose>
        </div>
      </Section>

      <Section title="Prose" description="The reply of the markdown Lab: headings, a list, a code block, a quote, a table, links.">
        <div style={column}>
          <Prose quiet="markdown">
            <Markdown text={markdownReply} cacheKey="lab:reply" />
          </Prose>
        </div>
      </Section>
    </SettingsPage>
  )
}

export const Transcript = {
  render: () => (
    <Frame screen="settings" page="appearance" topbar={{ type: "title", text: "Settings", suffix: "Kit transcript" }} nav={safetyNav}>
      <Everything />
    </Frame>
  ),
}

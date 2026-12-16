import { Predicate } from "effect"
import { createMemo, createSignal, For, Index, Match, Show, Switch } from "solid-js"
import { Key } from "@solid-primitives/keyed"
import { useLanguage } from "@/runtime/i18n/language"
import { ChatIcon, CircleDotIcon, GearIcon, MemoryIcon, MeterIcon, PlanIcon, TerminalIcon, WarningIcon } from "@molly/quiet-kit/icons"
import {
  ActionCard,
  Bubble,
  Button,
  CodeBlock,
  CopyButton,
  DiffCard,
  Elapsed,
  IconButton,
  Inline,
  Inset,
  LinkButton,
  LiveLine,
  Mono,
  Notice,
  Reply,
  RevertIcon,
  SecretField,
  Stack,
  StepRow,
  Steps,
  TailBox,
  Text,
  TextArea,
  thousands,
  ToolRow,
  ToolRows,
  TurnError,
} from "@molly/quiet-kit"
import type {
  QuietApprovalModel,
  QuietBlock,
  QuietLive,
  QuietPlanApproval,
  QuietPlanApprovalOutcome,
  QuietProposalModel,
  QuietSettingsApproval,
  QuietStep,
  QuietTail,
  QuietThinking,
  QuietTurn,
  QuietTurnStats,
  Segment,
} from "./model"
import type { PromptAttachment } from "@opencode/client/promise"
import { getFilename } from "@opencode/util/path"
import { createAttachmentMedia } from "@opencode/session-ui/attachment-media"
import { resolveAttachmentMediaTarget } from "@opencode/session-ui/attachment-media-machine"
import { useData } from "@opencode/session-ui/context"
import { createCopyFeedback, writeClipboard } from "@opencode/session-ui/copy"
import { useDialog } from "@opencode/ui/context/dialog"
import { ImagePreview } from "@opencode/ui/image-preview"
import { showToast } from "@/shell/notifications/toast"
import { turnLive, turnText } from "./copy"
import { createBlockKeys, createTurnKeys } from "./keys"
import { QuietMarkdown } from "./markdown"
import { codeSpans } from "./spans"
import { QuietPlan } from "./plan"
import { QuietWrapUp } from "../git/wrapup"

/** The member of a discriminated union that has the given `type`, or nothing, for a `<Match when>`. */
function narrow<T extends { type: string }, K extends T["type"]>(value: T, type: K): Extract<T, { type: K }> | undefined {
  // SAFETY: `value.type === type` is checked, and `type` is the discriminant of the member `Extract` selects.
  return value.type === type ? (value as Extract<T, { type: K }>) : undefined
}

function Segments(props: { value: readonly Segment[] }) {
  return (
    <For each={props.value}>
      {(segment) => (Predicate.isString(segment) ? <>{segment}</> : <Mono tone={segment.tone}>{segment.text}</Mono>)}
    </For>
  )
}

type Row = Extract<QuietBlock, { type: "row" }>

/** What a reply draws: one block, or results that follow one another (they sit together). */
type Run = { type: "block"; block: QuietBlock } | { type: "rows"; rows: readonly Row[] }

function runsOf(blocks: readonly QuietBlock[]): Run[] {
  const runs: Run[] = []

  for (const block of blocks) {
    const last = runs[runs.length - 1]

    if (block.type !== "row") runs.push({ type: "block", block })
    else if (last?.type === "rows") runs[runs.length - 1] = { type: "rows", rows: [...last.rows, block] }
    else runs.push({ type: "rows", rows: [block] })
  }

  return runs
}

/**
 * The conversation: user bubbles and the assistant's blocks, in the mockups' column. Keyed by what stays the same
 * (`keys.ts`): the turns are rebuilt on every streamed delta, and `For` keys by object, so it would mount every reply's
 * Markdown again per token; `Index` keys by position, so an older page would rewrite every node under the reader.
 * Every message copies whole (its button, or ⌘C on the focused message); the last reply keeps its button in sight.
 */
export function QuietTimeline(props: { turns: readonly QuietTurn[] }) {
  const keysOf = createTurnKeys()

  const rows = createMemo(() => {
    const keys = keysOf(props.turns)

    return props.turns.map((turn, index) => ({ key: keys[index], turn }))
  })

  return (
    <Key each={rows()} by={(row) => row.key}>
      {(row, index) => (
        <Switch>
          <Match when={narrow(row().turn, "user")}>{(user) => <UserTurn turn={user()} />}</Match>
          <Match when={narrow(row().turn, "assistant")}>
            {(assistant) => <AssistantTurn turn={assistant()} last={index() === props.turns.length - 1} />}
          </Match>
        </Switch>
      )}
    </Key>
  )
}

/**
 * The copy of one message: what its button and ⌘C put on the clipboard, and the check the button shows after. A copy the
 * clipboard refused says so in a toast: without the check on the button, the person would paste whatever was there before.
 */
function createMessageCopy(text: () => string) {
  const language = useLanguage()

  const feedback = createCopyFeedback({
    write: writeClipboard,
    onError: () => showToast({ variant: "error", title: language.t("quiet.message.copyFailed") }),
  })

  return { copied: feedback.copied, copy: () => feedback.copy(text()) }
}

function MessageCopy(props: { copy: ReturnType<typeof createMessageCopy>; quiet: string; size?: 24 | 28 }) {
  const language = useLanguage()

  return (
    <CopyButton
      quiet={props.quiet}
      size={props.size}
      label={language.t("quiet.message.copy")}
      doneLabel={language.t("quiet.message.copied")}
      copied={props.copy.copied()}
      onCopy={props.copy.copy}
    />
  )
}

function UserTurn(props: { turn: Extract<QuietTurn, { type: "user" }> }) {
  const language = useLanguage()
  const copy = createMessageCopy(() => turnText(props.turn))

  return (
    <Bubble
      quiet="userBubble"
      turnId={props.turn.id}
      label={language.t("quiet.message.yours")}
      via={props.turn.via}
      viaQuiet="userBubbleVia"
      actionsQuiet="userBubbleActions"
      onCopy={copy.copy}
      actions={
        <>
          <Show when={turnText(props.turn).trim()}>
            <MessageCopy copy={copy} quiet="userCopy" size={28} />
          </Show>
          <Show when={props.turn.rewind}>
            {(rewind) => (
              <IconButton quiet="rewindButton" size={28} label={rewind().label} title={rewind().label} onClick={() => rewind().onSelect()}>
                <RevertIcon size={14} />
              </IconButton>
            )}
          </Show>
        </>
      }
    >
      <Show when={props.turn.images}>
        {(images) => <UserImages images={images()} text={!!props.turn.text.trim()} />}
      </Show>
      <Show when={props.turn.text.trim()}>{props.turn.text}</Show>
    </Bubble>
  )
}

/** The longest side of a message's only image, in CSS pixels: a larger one shrinks to it, a smaller one keeps its size. */
const IMAGE_SIDE = 240

/**
 * The images attached to the person's message, over its text: one in its own proportions, two or more as square tiles of
 * a grid. Each box has its size before the image loads, so the row does not move when it arrives.
 */
function UserImages(props: { images: readonly PromptAttachment[]; text: boolean }) {
  return (
    <div
      class="q-user-images"
      data-columns={Math.min(props.images.length, 3)}
      data-text={props.text ? "" : undefined}
    >
      <Index each={props.images}>{(file) => <UserImage file={file()} single={props.images.length === 1} />}</Index>
    </div>
  )
}

/**
 * One attached image: a button that opens it in the image preview. A stored image the host reads shows an empty tile while
 * it loads, and a warning that reads it again when the read failed.
 */
function UserImage(props: { file: PromptAttachment; single: boolean }) {
  const language = useLanguage()
  const data = useData()
  const dialog = useDialog()

  const target = createMemo(() =>
    resolveAttachmentMediaTarget(props.file, { peekMedia: data.peekMedia, hasReader: !!data.readMedia }),
  )

  const media = createAttachmentMedia(target)
  // The composer names an image by its full path when it has one: show only the file name.
  const name = () => (props.file.name ? getFilename(props.file.name) : language.t("ui.message.attachment.alt"))
  const size = () => (props.single ? imageSize(props.file) : undefined)
  // A single image of unknown size sits in a 4:3 box: it fits inside instead of being cut.
  const unsized = () => (props.single && !("width" in props.file && props.file.width) ? "" : undefined)

  return (
    <Switch
      fallback={
        <span
          class="q-user-image"
          data-state={media.view().status}
          style={{ "--q-image-width": size()?.width, "--q-image-height": size()?.height }}
          role="img"
          aria-busy={media.view().status === "loading" ? "true" : undefined}
          aria-label={
            media.view().status === "failed"
              ? language.t("ui.fileMedia.state.error", { kind: language.t("ui.fileMedia.kind.image") })
              : name()
          }
        >
          <Show when={media.view().status === "failed"}>
            <WarningIcon size={16} />
          </Show>
        </span>
      }
    >
      <Match when={media.view().src}>
        {(src) => (
          <Button
            class="q-user-image"
            style={{ "--q-image-width": size()?.width, "--q-image-height": size()?.height }}
            data-unsized={unsized()}
            aria-label={name()}
            onClick={(event) => {
              const origin = event.currentTarget
              dialog.show(() => <ImagePreview src={src()} alt={name()} origin={origin} />)
            }}
          >
            <img src={src()} alt="" draggable={false} />
          </Button>
        )}
      </Match>
      <Match when={media.view().canRetry}>
        <Button
          class="q-user-image"
          data-state="failed"
          style={{ "--q-image-width": size()?.width, "--q-image-height": size()?.height }}
          aria-label={language.t("quiet.message.imageRetry")}
          title={language.t("quiet.message.imageRetry")}
          onClick={() => media.retry()}
        >
          <WarningIcon size={16} />
        </Button>
      </Match>
    </Switch>
  )
}

/** The box of a message's only image: its own proportions within `IMAGE_SIDE`, or a 4:3 box when the size is unknown. */
function imageSize(file: PromptAttachment) {
  const width = "width" in file ? file.width : undefined
  const height = "height" in file ? file.height : undefined

  if (!width || !height) return { width: `${IMAGE_SIDE}px`, height: `${(IMAGE_SIDE * 3) / 4}px` }

  const scale = Math.min(1, IMAGE_SIDE / Math.max(width, height))

  return { width: `${Math.round(width * scale)}px`, height: `${Math.round(height * scale)}px` }
}

/**
 * A finished turn's numbers under its reply, as the line over the composer showed them while it ran: "Failed" or "Stopped" when it
 * did not end on its own, then its seconds and the tokens it wrote.
 */
function turnStats(stats: QuietTurnStats, language: ReturnType<typeof useLanguage>) {
  return [
    ...(stats.label ? [<span>{stats.label}</span>] : []),
    <Seconds from={stats.startedAt} to={stats.endedAt} />,
    <TokensWritten tokens={stats.tokens} />,
  ]
}

/**
 * "↓ 1.8k", with "Tokens written" as its tooltip. A screen reader hears the words ("1.8k tokens written"), not the arrow.
 */
export function TokensWritten(props: { tokens: number }) {
  const language = useLanguage()
  const count = () => thousands(props.tokens, language.intl())

  return (
    <span title={language.t("quiet.status.tokens")}>
      <span aria-hidden="true">{language.t("quiet.status.written", { count: count() })}</span>
      <span class="qk-visually-hidden">{language.t("quiet.status.writtenSpoken", { count: count() })}</span>
    </span>
  )
}

function AssistantTurn(props: { turn: Extract<QuietTurn, { type: "assistant" }>; last: boolean }) {
  const language = useLanguage()
  const text = () => turnText(props.turn)
  const copy = createMessageCopy(text)
  // A reply that is still written has nothing final to copy; one of steps alone has no text at all.
  const copyable = () => !turnLive(props.turn) && text() !== ""
  const stats = createMemo(() => (props.turn.stats ? turnStats(props.turn.stats, language) : undefined))

  const keysOf = createBlockKeys()

  const runs = createMemo(() => {
    const list = runsOf(props.turn.blocks)
    const keys = keysOf(list.map((run) => (run.type === "block" ? run.block : run.rows[0])))

    return list.map((run, index) => ({ key: keys[index], run }))
  })

  return (
    <Reply
      quiet="assistant"
      turnId={props.turn.id}
      actionsQuiet="replyActions"
      statsQuiet="replyStats"
      pinned={props.last}
      held={props.turn.stats?.outcome === "failed" || props.turn.stats?.outcome === "stopped"}
      label={language.t("quiet.message.reply")}
      onCopy={copyable() ? copy.copy : undefined}
      actions={copyable() ? <MessageCopy copy={copy} quiet="replyCopy" /> : undefined}
      stats={stats()}
    >
      <Key each={runs()} by={(item) => item.key}>
        {(item) => (
          <Switch>
            <Match when={narrow(item().run, "block")}>{(one) => <QuietBlockView block={one().block} />}</Match>
            <Match when={narrow(item().run, "rows")}>
              {(many) => (
                <ToolRows>
                  <Index each={many().rows}>{(row) => <QuietBlockView block={row()} />}</Index>
                </ToolRows>
              )}
            </Match>
          </Switch>
        )}
      </Key>
    </Reply>
  )
}

export function QuietBlockView(props: { block: QuietBlock }) {
  const language = useLanguage()

  return (
    <Switch>
      <Match when={narrow(props.block, "text")}>
        {(block) => (
          <p class="q-p">
            <For each={block().segments}>
              {(segment) => (Predicate.isString(segment) ? <>{segment}</> : <code class="q-code">{segment.code}</code>)}
            </For>
          </p>
        )}
      </Match>
      <Match when={narrow(props.block, "markdown")}>{(block) => <QuietMarkdown block={block()} />}</Match>
      <Match when={narrow(props.block, "actions")}>{(block) => <ActionsGroup block={block()} />}</Match>
      <Match when={narrow(props.block, "thinking")}>{(block) => <Thinking thinking={block().thinking} />}</Match>
      <Match when={narrow(props.block, "row")}>
        {(row) => (
          <ToolRow quiet="resultRow" label={row().label}>
            <Segments value={row().detail} />
          </ToolRow>
        )}
      </Match>
      <Match when={narrow(props.block, "diff")}>
        {(diff) => <DiffCard quiet="diffCard" file={diff().file} lines={diff().lines} />}
      </Match>
      <Match when={narrow(props.block, "shell")}>
        {(shell) => (
          <CodeBlock
            quiet="shellCard"
            mono
            icon={<TerminalIcon size={14} />}
            title={shell().command}
            status={shell().status}
            output={shell().output}
            outputLabel={language.t("quiet.session.shellOutput")}
          />
        )}
      </Match>
      <Match when={narrow(props.block, "approval")}>{(block) => <QuietApproval model={block().model} />}</Match>
      <Match when={narrow(props.block, "proposal")}>{(block) => <QuietProposal model={block().model} />}</Match>
      <Match when={narrow(props.block, "wrapup")}>{(block) => <QuietWrapUp model={block().model} />}</Match>
      <Match when={narrow(props.block, "note")}>
        {(note) => (
          <Notice
            variant="line"
            quiet="sessionNote"
            icon={<ChatIcon size={14} />}
            title={note().label}
            actions={
              note().open ? <LinkButton onClick={() => note().open?.onSelect?.()}>{note().open?.label}</LinkButton> : undefined
            }
          >
            {note().text}
          </Notice>
        )}
      </Match>
      <Match when={narrow(props.block, "learned")}>
        {(block) => (
          <Notice
            variant="line"
            wrap
            quiet="learnedNote"
            icon={<MemoryIcon size={14} />}
            title={block().notice.label}
            actions={
              <Inline gap={3}>
                <Show when={block().notice.undo}>
                  {(undo) => <LinkButton onClick={() => undo().onSelect()}>{undo().label}</LinkButton>}
                </Show>
                <LinkButton onClick={() => block().notice.open.onSelect()}>{block().notice.open.label}</LinkButton>
              </Inline>
            }
          >
            {block().notice.text}
            <Show when={block().notice.state}>{(state) => <Text tone="muted">{` · ${state()}`}</Text>}</Show>
          </Notice>
        )}
      </Match>
      <Match when={narrow(props.block, "decision")}>
        {(decision) => (
          <Notice variant="line" wrap quiet="permissionNote" tone={decision().tone === "deny" ? "warning" : "info"}>
            <For each={codeSpans(decision().text)}>{(span) => (span.code ? <code>{span.text}</code> : span.text)}</For>
          </Notice>
        )}
      </Match>
      <Match when={narrow(props.block, "error")}>
        {(error) => (
          <TurnError
            quiet="turnError"
            title={error().title}
            text={error().text}
            detail={error().detail}
            detailLabel={language.t("quiet.turnError.detail")}
            open={error().open}
            onToggle={() => error().onToggle()}
            onOpen={error().onOpen}
          />
        )}
      </Match>
      <Match when={narrow(props.block, "plan")}>{(block) => <QuietPlan model={block().model} />}</Match>
      <Match when={narrow(props.block, "rewound")}>
        {(block) => (
          <Notice
            variant="line"
            wrap
            quiet="rewound"
            icon={<RevertIcon size={14} />}
            title={block().model.title}
            actions={
              <LinkButton onClick={() => !block().model.undo.busy && block().model.undo.onSelect?.()}>
                {block().model.undo.label}
              </LinkButton>
            }
          >
            {block().model.lines.join(" ")}
          </Notice>
        )}
      </Match>
      <Match when={narrow(props.block, "waiting")}>
        {(block) => (
          <Inline gap={3} quiet="replyWait">
            <Text tone="accent">
              <CircleDotIcon size={14} />
            </Text>
            <Text size="small" tone="muted">
              {block().label}
            </Text>
          </Inline>
        )}
      </Match>
    </Switch>
  )
}

/** Whole seconds from `from` to `to`, or to now while `to` is not known, as "12 s". */
export function Seconds(props: { from: number; to?: number }) {
  const language = useLanguage()

  return <Elapsed from={props.from} to={props.to} format={(seconds) => language.t("quiet.live.seconds", { seconds })} />
}

function Tail(props: { tail: QuietTail; place: "live" | "list" }) {
  return (
    <TailBox
      quiet="liveTail"
      place={props.place}
      lines={props.tail.lines}
      meter={props.tail.meter}
      time={props.tail.meter ? undefined : <Seconds from={props.tail.startedAt} />}
    />
  )
}

function Thinking(props: { thinking: QuietThinking }) {
  return (
    <LiveLine
      quiet="liveLine"
      step="thinking"
      verb={props.thinking.label}
      expand={props.thinking.reasoning ? { open: props.thinking.open, onToggle: props.thinking.onToggle } : undefined}
    >
      {props.thinking.reasoning}
    </LiveLine>
  )
}

function Live(props: { live: QuietLive }) {
  return (
    <Switch>
      <Match when={narrow(props.live, "thinking")}>{(live) => <Thinking thinking={live().thinking} />}</Match>
      <Match when={narrow(props.live, "step")}>
        {(live) => (
          <>
            <LiveLine quiet="liveLine" step={live().step.id} verb={live().step.verb} target={live().step.target} />
            <Show when={live().step.tail}>{(tail) => <Tail tail={tail()} place="live" />}</Show>
          </>
        )}
      </Match>
    </Switch>
  )
}

const STEP_LABEL = {
  running: "quiet.live.step.running",
  failed: "quiet.live.step.failed",
  done: "quiet.live.step.done",
} as const satisfies Record<QuietStep["status"], string>

/**
 * A run of tool calls: the steps done fold into one line, the step in progress (or thinking) runs under it, and the line opens
 * into the list. `Index`, not `For`: the steps are rebuilt on every streamed delta, and a remount would restart the spinner and
 * the shimmer of every row.
 */
function ActionsGroup(props: { block: Extract<QuietBlock, { type: "actions" }> }) {
  const language = useLanguage()

  const label = (status: QuietStep["status"]) => language.t(STEP_LABEL[status])

  return (
    <Steps
      quiet="toolGroup"
      summaryQuiet="toolSummary"
      listQuiet="toolList"
      summary={props.block.summary}
      open={props.block.open}
      onToggle={() => props.block.onToggle?.()}
      live={props.block.live ? <Live live={props.block.live} /> : undefined}
      fresh={props.block.live !== undefined}
    >
      <Key each={props.block.steps} by={(step) => step.id}>
        {(step) => (
          <StepRow
            quiet="toolRow"
            status={step().status}
            statusLabel={label(step().status)}
            verb={step().verb}
            target={step().target}
            note={step().note?.text ?? (step().startedAt !== undefined ? <Seconds from={step().startedAt!} /> : undefined)}
            noteTone={step().note?.tone}
            expand={step().onToggle ? { open: !!step().open, onToggle: () => step().onToggle?.() } : undefined}
            detail={
              <Stack gap={2}>
                <Index each={step().result ?? []}>{(block) => <QuietBlockView block={block()} />}</Index>
              </Stack>
            }
          >
            <Show when={step().tail}>{(tail) => <Tail tail={tail()} place="list" />}</Show>
          </StepRow>
        )}
      </Key>
    </Steps>
  )
}

/** The inline approval card of the mockups: the command, what it may touch, and the answers. */
export function QuietApproval(props: { model: QuietApprovalModel }) {
  const m = () => props.model

  return (
    <Switch fallback={<QuietApprovalCard model={m()} />}>
      <Match when={m().plan}>
        {/* Keyed by the request: the card is rebuilt with every change of the conversation, but its open edits field is not
            dropped, and a new plan starts closed. */}
        {(plan) => <For each={[plan().id]}>{() => <QuietPlanCard title={m().title} plan={plan()} />}</For>}
      </Match>
      <Match when={m().settings}>
        {/* Keyed the same way: what the person typed stays while the conversation moves, and a new card starts empty. */}
        {(settings) => (
          <For each={[settings().id]}>
            {() => <QuietSettingsCard title={m().title} meta={m().meta} hint={m().hint} settings={settings()} />}
          </For>
        )}
      </Match>
    </Switch>
  )
}

/**
 * A change to Molly's own settings that the agent proposed: what it does, the text or server exactly as it would be written,
 * the secret fields the person fills, and Apply / Reject. A write that fails says so on the card and answers nothing.
 */
function QuietSettingsCard(props: { title: string; meta?: string; hint?: string; settings: QuietSettingsApproval }) {
  const [values, setValues] = createSignal<Record<string, string>>({})
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()

  const s = () => props.settings
  const disabled = () => busy() || s().responding

  const apply = async () => {
    const onApply = s().apply.onApply

    if (!onApply || disabled()) return
    setBusy(true)
    setError(undefined)

    const outcome = await onApply(values())

    if (!outcome.ok) setError(outcome.error)
    setBusy(false)
  }

  return (
    <ActionCard
      quiet="settingsCard"
      titleQuiet="approvalTitle"
      animate={false}
      busy={disabled()}
      icon={<GearIcon size={16} />}
      title={props.title}
      meta={props.meta}
      hint={props.hint}
      error={error()}
      errorQuiet="settingsCardError"
      actionsQuiet="settingsActions"
      actions={
        <>
          <Button variant="primary" size="lg" disabled={disabled() || !s().apply.onApply} onClick={() => void apply()}>
            {s().apply.label}
          </Button>
          <Button variant="ghost" size="lg" disabled={disabled()} onClick={() => s().reject.onSelect()}>
            {s().reject.label}
          </Button>
        </>
      }
    >
      <Stack gap={3}>
        <Text tone="strong">{s().summary}</Text>
        {/* Wrapped: every character of what would be written is on the card, none cut at its edge. */}
        <Show when={s().diff}>{(diff) => <DiffCard quiet="settingsDiff" wrap file={<Mono>{diff().file}</Mono>} lines={diff().lines} />}</Show>
        <Show when={s().server}>
          {(server) => (
            <Stack gap={2}>
              <DiffCard quiet="settingsTarget" wrap file={server().targetLabel} lines={server().lines} />
              <Show when={server().fields.length > 0}>
                <Text size="small" tone="muted">
                  {server().fieldsHint}
                </Text>
                <For each={server().fields}>
                  {(field) => (
                    <SecretField
                      quiet="settingsField"
                      label={field.name}
                      labelled
                      width="fill"
                      autocomplete="off"
                      spellcheck={false}
                      disabled={disabled()}
                      placeholder={field.placeholder}
                      showLabel={s().showLabel}
                      hideLabel={s().hideLabel}
                      value={values()[field.name] ?? ""}
                      onInput={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
                    />
                  )}
                </For>
              </Show>
            </Stack>
          )}
        </Show>
      </Stack>
    </ActionCard>
  )
}

function QuietApprovalCard(props: { model: QuietApprovalModel }) {
  const m = () => props.model

  return (
    <ActionCard
      quiet="approval"
      titleQuiet="approvalTitle"
      risky={m().risky}
      animate={false}
      icon={
        <Switch fallback={<TerminalIcon size={16} />}>
          <Match when={m().icon === "meter"}>
            <MeterIcon size={16} />
          </Match>
          <Match when={m().icon === "session"}>
            <ChatIcon size={16} />
          </Match>
        </Switch>
      }
      title={m().title}
      meta={m().meta}
      hint={m().hint}
      actionsQuiet="approvalActions"
      actions={
        <>
          <Button variant="primary" size="lg" onClick={() => m().primary.onSelect?.()}>
            {m().primary.label}
          </Button>
          <Show when={m().secondary}>
            {(secondary) => (
              <Button size="lg" onClick={() => secondary().onSelect?.()}>
                {secondary().label}
              </Button>
            )}
          </Show>
          <Show when={m().deny}>
            {(deny) => (
              <Button variant="ghost" size="lg" onClick={() => deny().onSelect?.()}>
                {deny().label}
              </Button>
            )}
          </Show>
        </>
      }
    >
      <Show when={m().command}>
        <Inset code quiet="approvalCommand">
          {m().command}
        </Inset>
      </Show>
    </ActionCard>
  )
}

/**
 * A session the brain suggested: its name, the first line of its brief (all of it on hover), how it would run, and the two
 * answers. Same skeleton as the approval card, which it sits next to. While "Start it" runs, both answers wait.
 */
export function QuietProposal(props: { model: QuietProposalModel }) {
  const m = () => props.model
  const busy = () => m().state === "starting"

  return (
    <ActionCard
      quiet="proposal"
      animate={false}
      busy={busy()}
      state={m().state === "failed" ? "failed" : undefined}
      icon={<ChatIcon size={16} />}
      title={m().title}
      meta={m().meta}
      error={m().error}
      actionsQuiet="proposalActions"
      actions={
        <>
          <Button variant="primary" size="lg" disabled={busy()} onClick={() => m().start.onSelect?.()}>
            {m().start.label}
          </Button>
          <Button variant="ghost" size="lg" disabled={busy()} onClick={() => m().dismiss.onSelect?.()}>
            {m().dismiss.label}
          </Button>
        </>
      }
    >
      <Stack gap={1}>
        <Text size="heading" tone="strong">
          {m().name}
        </Text>
        <Show when={m().brief}>
          <Text clip tone="muted" title={m().briefFull}>
            {m().brief}
          </Text>
        </Show>
        <Show when={m().params}>
          <Text size="small" tone="muted">
            {m().params}
          </Text>
        </Show>
      </Stack>
    </ActionCard>
  )
}

/**
 * The agent's plan, read as markdown, with its three answers: approve into Accept edits, approve into Manual, or keep
 * planning, which opens an optional field for what should change. An approval that could not change the mode says so on
 * the card and answers nothing.
 */
function QuietPlanCard(props: { title: string; plan: QuietPlanApproval }) {
  const [open, setOpen] = createSignal(false)
  const [feedback, setFeedback] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()

  const disabled = () => busy() || props.plan.responding

  const run = async (task: () => Promise<QuietPlanApprovalOutcome>) => {
    if (disabled()) return
    setBusy(true)
    setError(undefined)

    const outcome = await task()

    // An answered request leaves with the conversation's next change; until then `responding` holds the buttons.
    if (!outcome.ok) setError(outcome.error)
    setBusy(false)
  }

  const send = () => void run(() => props.plan.keep.onSend(feedback()))

  return (
    <ActionCard
      quiet="planCard"
      titleQuiet="approvalTitle"
      animate={false}
      busy={disabled()}
      icon={<PlanIcon size={16} />}
      title={props.title}
      error={error()}
      errorQuiet="planCardError"
      actionsQuiet="planActions"
      actions={
        <>
          <Button variant="primary" size="lg" disabled={disabled()} onClick={() => void run(props.plan.acceptEdits.onSelect)}>
            {props.plan.acceptEdits.label}
          </Button>
          <Button size="lg" disabled={disabled()} onClick={() => void run(props.plan.manual.onSelect)}>
            {props.plan.manual.label}
          </Button>
          <Show
            when={open()}
            fallback={
              <Button variant="ghost" size="lg" aria-expanded="false" disabled={disabled()} onClick={() => setOpen(true)}>
                {props.plan.keep.label}
              </Button>
            }
          >
            <Button variant="ghost" size="lg" aria-expanded="true" disabled={disabled()} onClick={send}>
              {props.plan.keep.send}
            </Button>
          </Show>
        </>
      }
    >
      <Show when={props.plan.text.trim()}>
        <Inset quiet="planCardBody">
          <QuietMarkdown block={{ type: "markdown", id: `plan:${props.plan.id}`, text: props.plan.text, streaming: false }} />
        </Inset>
      </Show>
      <Show when={open()}>
        <TextArea
          quiet="planFeedback"
          label={props.plan.keep.placeholder}
          labelled={false}
          rows={3}
          placeholder={props.plan.keep.placeholder}
          spellcheck={true}
          disabled={disabled()}
          autofocus
          value={feedback()}
          onInput={setFeedback}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              send()
            }
          }}
        />
      </Show>
    </ActionCard>
  )
}

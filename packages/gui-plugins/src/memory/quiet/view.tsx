import { createMemo, For, Index, Show } from "solid-js"
import {
  AsidePanel,
  Button,
  Card,
  CardGrid,
  FootLine,
  Checkbox,
  EmptyState,
  Inline,
  LinkButton,
  Notice,
  PageTitle,
  RecordRow,
  Section,
  Segmented,
  Stack,
  Tabs,
  Text,
  TextArea,
  TextField,
  TimelineRow,
} from "@molly/quiet-kit"
import { LockIcon, MemoryIcon } from "@molly/quiet-kit/icons"
import type { Badge as BadgeModel, CardModel, Editor, FactModel, Link, MemoryModel, SkillModel } from "./model"

/** A text action: an inline link-looking button. */
function LinkView(props: { link: Link }) {
  return (
    <LinkButton tone={props.link.muted ? "muted" : undefined} onClick={() => props.link.onSelect?.()}>
      {props.link.label}
    </LinkButton>
  )
}

/** The actions of a card or an editor: the first one is the primary (when `primary`), a muted one is quiet. */
function Actions(props: { actions: readonly Link[]; primary: boolean; quiet?: string }) {
  return (
    <Inline wrap gap={2} quiet={props.quiet}>
      <Index each={props.actions}>
        {(action, index) => (
          <Button
            variant={action().muted ? "ghost" : index === 0 && props.primary ? "primary" : "secondary"}
            onClick={() => action().onSelect?.()}
          >
            {action().label}
          </Button>
        )}
      </Index>
    </Inline>
  )
}

/** An inline editor: the text, and the actions under it. Saving is the first action; a muted one is quiet. */
function EditorView(props: { editor: Editor }) {
  return (
    <Stack gap={2}>
      <Show when={!props.editor.loading} fallback={<EmptyState>{props.editor.loading}</EmptyState>}>
        <Show
          when={props.editor.line}
          fallback={
            <TextArea
              mono
              label={props.editor.label}
              rows={props.editor.readOnly ? 8 : 6}
              readOnly={props.editor.readOnly}
              value={props.editor.value}
              onInput={(value) => props.editor.onInput?.(value)}
            />
          }
        >
          <TextField
            mono
            width="fill"
            label={props.editor.label}
            value={props.editor.value}
            onInput={(value) => props.editor.onInput?.(value)}
          />
        </Show>
      </Show>
      <Actions actions={props.editor.actions} primary={!props.editor.readOnly} />
    </Stack>
  )
}

/** One line of a refusal, under the thing the action was on. */
function Warning(props: { text?: string }) {
  return (
    <Show when={props.text}>
      <Notice tone="warning">{props.text}</Notice>
    </Show>
  )
}

function ProposalCard(props: { card: CardModel; index: number }) {
  const c = () => props.card

  return (
    <Card as="article" tone="ask" edge="ring" radius="xl" padding="md" quiet={`card${props.index + 1}`}>
      <Inline justify="between" gap={3}>
        <Inline gap={2}>
          <MemoryIcon />
          <Text tone="strong">{c().heading}</Text>
        </Inline>
        <Text mono tone="muted">
          {c().origin}
        </Text>
      </Inline>
      <Show
        when={c().editor}
        fallback={
          <>
            <Stack gap={1}>
              <Text mono tone="strong">
                {c().name}
              </Text>
              <Text as="div">{c().body}</Text>
            </Stack>
            <Show when={c().from}>
              <Text as="div" size="small" tone="muted">
                {c().from}
              </Text>
            </Show>
            <Show when={c().flags}>
              <Text as="div" size="small" tone="warn">
                {c().flags}
              </Text>
            </Show>
            <Actions
              actions={[c().remember, c().edit, { ...c().forget, muted: true }]}
              primary
              quiet={props.index === 0 ? "cardActions" : undefined}
            />
          </>
        }
      >
        {(editor) => (
          <>
            <Text mono tone="strong">
              {c().name}
            </Text>
            <EditorView editor={editor()} />
          </>
        )}
      </Show>
      <Warning text={c().warning} />
    </Card>
  )
}

function Mark(props: { badge: BadgeModel }) {
  return (
    <Inline gap={1}>
      <Show when={props.badge.kind === "pinned" || props.badge.kind === "locked"}>
        <Text tone="muted">
          <LockIcon size={12} />
        </Text>
      </Show>
      <Text size="caption" tone={props.badge.kind === "new" ? "accent" : "muted"}>
        {props.badge.label}
      </Text>
    </Inline>
  )
}

function SkillRow(props: { skill: SkillModel; index: number }) {
  const s = () => props.skill
  const first = () => props.index === 0

  return (
    <>
      <RecordRow
        quiet={`skillRow${props.index + 1}`}
        textQuiet={first() ? "skillText" : undefined}
        metaQuiet={first() ? "skillUsage" : undefined}
        actionsQuiet={first() ? "skillLinks" : undefined}
        dim={s().dim}
        title={
          <>
            <Text mono tone={s().dim ? "muted" : "strong"}>
              {s().name}
            </Text>
            <Show when={s().badge}>{(badge) => <Mark badge={badge()} />}</Show>
            <Show when={s().scope}>
              {(scope) => (
                <Text size="caption" tone="muted">
                  {scope()}
                </Text>
              )}
            </Show>
          </>
        }
        description={s().description}
        meta={s().usage}
        actions={<Index each={s().actions}>{(link) => <LinkView link={link()} />}</Index>}
      >
        <Show when={s().panel}>{(panel) => <EditorView editor={panel()} />}</Show>
      </RecordRow>
      <Warning text={s().warning} />
    </>
  )
}

function FactRow(props: { fact: FactModel }) {
  const f = () => props.fact

  return (
    <>
      <RecordRow
        title={
          <Text mono tone="strong">
            {f().origin}
          </Text>
        }
        description={f().text}
        meta={f().from}
        actions={<Index each={f().actions}>{(link) => <LinkView link={link()} />}</Index>}
      >
        <Show when={f().editor}>{(editor) => <EditorView editor={editor()} />}</Show>
      </RecordRow>
      <Warning text={f().warning} />
    </>
  )
}

function Summary(props: { summary: MemoryModel["summary"] }) {
  const start = () => (props.summary.accent ? props.summary.text.indexOf(props.summary.accent) : -1)

  return (
    <Text as="div" tone="muted" class="qm-tn" quiet="summary">
      <Show when={start() >= 0 && props.summary.accent} fallback={props.summary.text}>
        {(accent) => (
          <>
            {props.summary.text.slice(0, start())}
            <Text tone="accent">{accent()}</Text>
            {props.summary.text.slice(start() + accent().length)}
          </>
        )}
      </Show>
    </Text>
  )
}

/**
 * The page of the Memory screen (mockup 10): the heading, what waits for a decision, the skills or the facts, and the
 * review settings. These are the children of the shell's main column; the history is `QuietMemoryHistory`, the aside.
 */
export function QuietMemory(props: { model: MemoryModel }) {
  const m = () => props.model

  // The tabs keep their identity while their keys and labels do, so a rebuilt model does not rebuild (and unfocus) the buttons.
  const tabs = createMemo(
    () => m().tabs.options.map((option) => ({ value: option.key, label: option.label })),
    [],
    { equals: (a, b) => a.length === b.length && a.every((item, index) => item.value === b[index]?.value && item.label === b[index]?.label) },
  )

  // The filters are told apart by position; they keep their identity while their labels do, so a rebuilt model keeps the links.
  const filters = createMemo(
    () => (m().skills?.filters ?? []).map((filter, index) => ({ value: String(index), label: filter.label })),
    [],
    { equals: (a, b) => a.length === b.length && a.every((item, index) => item.label === b[index]?.label) },
  )

  return (
    <Stack gap={5} class="qm-page" quiet="page">
      <Inline wrap align="end" justify="between" gap={3} quiet="heading">
        <Stack gap={2} quiet="title">
          <PageTitle>{m().heading}</PageTitle>
          <Summary summary={m().summary} />
        </Stack>
        <Segmented
          quiet="segment"
          label={m().tabs.label}
          items={tabs()}
          value={m().tabs.options.find((option) => option.active)?.key ?? "skills"}
          onChange={(key) => m().tabs.options.find((option) => option.key === key)?.onSelect?.()}
        />
      </Inline>

      <Show when={!m().message} fallback={<EmptyState>{m().message}</EmptyState>}>
        <Section
          title={m().waiting.title}
          aside={
            <Text mono tone="muted" class="qm-tn">
              {m().waiting.count}
            </Text>
          }
          gap={3}
          quiet="waiting"
          headQuiet="waitingHead"
        >
          <Show when={m().waiting.cards.length > 0} fallback={<EmptyState>{m().waiting.empty}</EmptyState>}>
            <CardGrid>
              <Index each={m().waiting.cards}>{(card, index) => <ProposalCard card={card()} index={index} />}</Index>
            </CardGrid>
          </Show>
        </Section>

        <Show when={m().skills}>
          {(skills) => (
            <Section
              title={skills().title}
              aside={
                <Tabs
                  variant="filters"
                  quiet="filters"
                  label={skills().title}
                  items={filters()}
                  value={String(skills().filters.findIndex((filter) => filter.active))}
                  onChange={(index) => skills().filters[Number(index)]?.onSelect?.()}
                />
              }
              gap={1}
              quiet="skills"
              headQuiet="skillsHead"
            >
              <Show when={skills().rows.length > 0} fallback={<EmptyState>{skills().empty}</EmptyState>}>
                <Index each={skills().rows}>{(skill, index) => <SkillRow skill={skill()} index={index} />}</Index>
              </Show>
            </Section>
          )}
        </Show>

        <Show when={m().facts}>
          {(facts) => (
            <Section title={facts().title} quiet="facts">
              <Show when={facts().rows.length > 0} fallback={<EmptyState>{facts().empty}</EmptyState>}>
                <Index each={facts().rows}>{(fact) => <FactRow fact={fact()} />}</Index>
              </Show>
            </Section>
          )}
        </Show>

        <Section quiet="settings">
          <FootLine>
            <For each={m().settings.items}>
              {(item) => (
                <Inline align="baseline" gap={2}>
                  <Text size="small">{item.label}</Text>
                  <Text size="small" tone="muted" class={item.tabular ? "qm-tn" : undefined}>
                    {item.value}
                  </Text>
                </Inline>
              )}
            </For>
            <LinkView link={m().settings.change} />
          </FootLine>
          <Show when={m().settings.editor}>{(editor) => <SettingsEditor editor={editor()} />}</Show>
          <Warning text={m().settings.warning} />
        </Section>
      </Show>
    </Stack>
  )
}

function SettingsEditor(props: { editor: NonNullable<MemoryModel["settings"]["editor"]> }) {
  const e = () => props.editor

  return (
    <Stack gap={3}>
      <TextField
        labelled
        mono
        width="fill"
        label={e().model.label}
        value={e().model.value}
        onInput={(value) => e().model.onInput?.(value)}
      />
      <TextField
        labelled
        mono
        width="fill"
        label={e().cap.label}
        inputMode="numeric"
        value={e().cap.value}
        onInput={(value) => e().cap.onInput?.(value)}
      />
      <Checkbox label={e().auto.label} checked={e().auto.value} onChange={(value) => e().auto.onToggle?.(value)} />
      <Checkbox label={e().enabled.label} checked={e().enabled.value} onChange={(value) => e().enabled.onToggle?.(value)} />
      <Actions actions={e().actions} primary />
    </Stack>
  )
}

/** The history aside of the Memory screen: the ledger as a timeline, the rollbacks it offers, and the snapshots. */
export function QuietMemoryHistory(props: { model: MemoryModel }) {
  const h = () => props.model.history

  return (
    <AsidePanel label={h().title} quiet="history">
        <Section title={h().title} description={h().hint} gap={3} quiet="historySection" headQuiet="historyHead">
          <Show when={h().empty}>
            <EmptyState>{h().empty}</EmptyState>
          </Show>
          <Index each={h().rows}>
            {(row, index) => (
              <>
                <TimelineRow
                  quiet={`historyRow${index + 1}`}
                  time={row().time}
                  dim={row().dim}
                  action={<Show when={row().action}>{(action) => <LinkView link={action()} />}</Show>}
                >
                  {row().text}
                  <Show when={row().mark}>
                    {(mark) => (
                      <Text size="caption" tone="muted">
                        {" · "}
                        {mark()}
                      </Text>
                    )}
                  </Show>
                </TimelineRow>
                <Warning text={row().warning} />
              </>
            )}
          </Index>
          <FootLine justify="between" quiet="historyFoot">
            <Text size="small" tone="muted">
              {h().footer.text}
            </Text>
            <Show when={h().footer.restore}>{(link) => <LinkView link={link()} />}</Show>
          </FootLine>
          <Show when={h().snapshots}>
            {(snapshots) => (
              <Stack gap={3} role="group" aria-label={snapshots().label}>
                <Index each={snapshots().items}>
                  {(item) => <TimelineRow action={<LinkView link={item().action} />}>{item().label}</TimelineRow>}
                </Index>
              </Stack>
            )}
          </Show>
          <Warning text={h().warning} />
        </Section>
    </AsidePanel>
  )
}

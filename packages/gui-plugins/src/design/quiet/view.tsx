import {
  Button,
  Chip,
  CommentItem,
  Footnote,
  Inline,
  LinkButton,
  Mono,
  Popover,
  Section,
  Segmented,
  Select,
  Slider,
  Stack,
  Swatch,
  Text,
  TextField,
  Toggle,
  Workbench,
} from "@molly/quiet-kit"
import { LayersIcon, PlayIcon, UploadIcon } from "@molly/quiet-kit/icons"
import { createSignal, For, Match, Show, Switch, type JSX } from "solid-js"
import type {
  QuietDesignAction,
  QuietDesignChoice,
  QuietDesignComment,
  QuietDesignControl,
  QuietDesignExport,
  QuietDesignModel,
} from "./model"

/** The member of a discriminated union that has the given `type`, or nothing, for a `<Match when>`. */
function narrow<T extends { type: string }, K extends T["type"]>(value: T, type: K): Extract<T, { type: K }> | undefined {
  // SAFETY: `value.type === type` is checked, and `type` is the discriminant of the member `Extract` selects.
  return value.type === type ? (value as Extract<T, { type: K }>) : undefined
}

function Control(props: { control: QuietDesignControl }) {
  return (
    <Switch>
      <Match when={narrow(props.control, "swatches")}>
        {(swatches) => (
          <Stack gap={2}>
            <Text size="small">{swatches().label}</Text>
            <Inline gap={3} role="group" aria-label={swatches().label}>
              <For each={swatches().options}>
                {(color) => (
                  <Swatch
                    color={color}
                    label={color}
                    pressed={color.toLowerCase() === swatches().value.toLowerCase()}
                    onClick={() => swatches().onChange(color)}
                  />
                )}
              </For>
            </Inline>
          </Stack>
        )}
      </Match>
      <Match when={narrow(props.control, "range")}>
        {(range) => (
          <Stack gap={2}>
            <Inline justify="between">
              <Text size="small">{range().label}</Text>
              <Mono size="caption" tone="muted">
                {range().value}
                {range().unit ? ` ${range().unit}` : ""}
              </Mono>
            </Inline>
            <Slider
              label={range().label}
              value={range().value}
              min={range().min}
              max={range().max}
              step={range().step}
              onInput={(value) => range().onChange(value)}
            />
          </Stack>
        )}
      </Match>
      <Match when={narrow(props.control, "choice")}>
        {(choice) => (
          <Stack gap={2}>
            <Text size="small">{choice().label}</Text>
            <Inline gap={2} wrap role="group" aria-label={choice().label}>
              <For each={choice().options}>
                {(option) => (
                  <Chip pressed={option === choice().value} onChange={() => choice().onChange(option)}>
                    {option}
                  </Chip>
                )}
              </For>
            </Inline>
          </Stack>
        )}
      </Match>
      <Match when={narrow(props.control, "toggle")}>
        {(toggle) => (
          <Inline justify="between">
            <Text size="small">{toggle().label}</Text>
            <Toggle size="sm" label={toggle().label} checked={toggle().value} onChange={(value) => toggle().onChange(value)} />
          </Inline>
        )}
      </Match>
      <Match when={narrow(props.control, "text")}>
        {(text) => (
          <TextField
            labelled
            width="fill"
            label={text().label}
            value={text().value}
            onInput={() => {}}
            onCommit={(value) => value !== text().value && text().onChange(value)}
          />
        )}
      </Match>
    </Switch>
  )
}

function HeaderButton(props: { action: QuietDesignAction; icon: JSX.Element; kind: string }) {
  return (
    <Button
      variant="ghost"
      icon={props.icon}
      data-kind={props.kind}
      disabled={props.action.disabled}
      title={props.action.title}
      onClick={() => props.action.onSelect?.()}
    >
      {props.action.label}
    </Button>
  )
}

function Choice<T extends string>(props: { choice: QuietDesignChoice<T>; quiet: string }) {
  return (
    <Stack gap={2}>
      <Text size="small">{props.choice.label}</Text>
      <Segmented
        size="sm"
        quiet={props.quiet}
        label={props.choice.label}
        items={props.choice.options}
        value={props.choice.value}
        onChange={(value) => props.choice.onChange(value)}
      />
    </Stack>
  )
}

/** Share opens the export popover: format, artboards, scale and backdrop, and the button that asks where to save. */
function ExportButton(props: { action: QuietDesignAction; model: QuietDesignExport; icon: JSX.Element }) {
  const [open, setOpen] = createSignal(false)

  return (
    <Popover
      open={open()}
      onClose={() => setOpen(false)}
      align="end"
      surface="panel"
      width={340}
      role="dialog"
      label={props.model.title}
      quiet="designExport"
      trigger={
        <Button
          variant="ghost"
          icon={props.icon}
          data-kind="share"
          aria-haspopup="dialog"
          aria-expanded={open()}
          disabled={props.action.disabled}
          loading={props.model.action.busy}
          title={props.action.title}
          onClick={() => setOpen((value) => !value)}
        >
          {props.action.label}
        </Button>
      }
    >
      <Section title={props.model.title} gap={3}>
        <Stack gap={3}>
          <Choice choice={props.model.format} quiet="designExportFormat" />
          <Show when={props.model.scope}>{(scope) => <Choice choice={scope()} quiet="designExportScope" />}</Show>
          <Show when={props.model.scale}>{(scale) => <Choice choice={scale()} quiet="designExportScale" />}</Show>
          <Show when={props.model.transparent}>
            {(transparent) => (
              <Inline justify="between">
                <Text size="small">{transparent().label}</Text>
                <Toggle
                  size="sm"
                  label={transparent().label}
                  checked={transparent().value}
                  onChange={(value) => transparent().onChange(value)}
                />
              </Inline>
            )}
          </Show>
          <Footnote>{props.model.note}</Footnote>
          <Inline justify="end">
            <Button
              variant="primary"
              quiet="designExportSave"
              loading={props.model.action.busy}
              disabled={props.model.action.disabled}
              onClick={() => {
                // The save dialog comes next; Share shows the work until the file is written.
                setOpen(false)
                props.model.action.onSelect()
              }}
            >
              {props.model.action.label}
            </Button>
          </Inline>
        </Stack>
      </Section>
    </Popover>
  )
}

function Comment(props: { item: QuietDesignComment; sendLabel: string; deleteLabel: string; first?: boolean }) {
  const actions = () => props.item.status === "open" && (props.item.onSend || props.item.onDelete)

  return (
    <CommentItem
      quiet={props.first ? "designComment1" : undefined}
      pin={props.item.pin}
      meta={props.item.meta}
      status={props.item.status}
      statusLabel={props.item.statusLabel}
      reply={props.item.reply}
      actions={
        actions() ? (
          <>
            <Show when={props.item.onSend}>
              <Button variant="primary" quiet={props.first ? "designSend" : undefined} onClick={() => props.item.onSend?.()}>
                {props.sendLabel}
              </Button>
            </Show>
            <Show when={props.item.onDelete}>
              <LinkButton plain tone="muted" onClick={() => props.item.onDelete?.()}>
                {props.deleteLabel}
              </LinkButton>
            </Show>
          </>
        ) : undefined
      }
    >
      {props.item.text}
    </CommentItem>
  )
}

/**
 * The Design panel of screen 11: a header (board, versions, Play, Share), the stage with the artboards, and a column
 * with the Tweaks and the comment threads. The stage is the host's: the live viewer in the app, drawn boards in the Lab.
 */
export function QuietDesignPanel(props: {
  model: QuietDesignModel
  /** The stage's content. */
  stage: JSX.Element
  /** The stage keeps its padding for drawn boards; the viewer fills it. */
  padded?: boolean
  /** Draws the card (radius, border, margin) for a host that does not: the Lab. The app's side region is the card already. */
  card?: boolean
}) {
  return (
    <Workbench
      label={props.model.label}
      quiet="designPanel"
      padded={props.padded}
      card={props.card}
      quiets={{ head: "designHeader", body: "designBody", stage: "designStage", side: "designSide" }}
      head={
        <>
          <Inline gap={2} quiet="designTitle">
            <LayersIcon />
            <Text size="small" tone="strong">
              {props.model.title}
            </Text>
          </Inline>
          <Select
            quiet="designBoard"
            label={props.model.boards.description}
            items={props.model.boards.options}
            value={props.model.boards.value}
            button={props.model.boards.label}
            align="start"
            onChange={(value) => props.model.boards.onSelect(value)}
          />
          <Show when={props.model.version}>
            {(version) => (
              <Button variant="ghost" quiet="designVersion">
                {version().label} ▾
              </Button>
            )}
          </Show>
        </>
      }
      actions={
        <>
          <HeaderButton action={props.model.play} icon={<PlayIcon size={14} />} kind="play" />
          <Show
            when={props.model.exporting}
            fallback={<HeaderButton action={props.model.share} icon={<UploadIcon size={14} />} kind="share" />}
          >
            {(exporting) => <ExportButton action={props.model.share} model={exporting()} icon={<UploadIcon size={14} />} />}
          </Show>
        </>
      }
      stage={props.stage}
      side={
        <>
          <Section title={props.model.tweaks.title} gap={3} quiet="designTweaks" headQuiet="designTweaksTitle">
            <Show
              when={props.model.tweaks.controls.length > 0}
              fallback={
                <Text as="p" size="small" tone="muted">
                  {props.model.tweaks.empty}
                </Text>
              }
            >
              <Stack gap={3}>
                <For each={props.model.tweaks.controls}>{(control) => <Control control={control} />}</For>
              </Stack>
            </Show>
          </Section>
          <Section
            title={props.model.comments.title}
            gap={3}
            quiet="designComments"
            headQuiet="designCommentsTitle"
            aside={
              <Text size="caption" tone="muted">
                {props.model.comments.summary}
              </Text>
            }
          >
            <Show
              when={props.model.comments.items.length > 0}
              fallback={
                <Text as="p" size="small" tone="muted">
                  {props.model.comments.empty}
                </Text>
              }
            >
              <Stack gap={3}>
                <For each={props.model.comments.items}>
                  {(item, index) => (
                    <Comment
                      first={index() === 0}
                      item={item}
                      sendLabel={props.model.comments.sendLabel}
                      deleteLabel={props.model.comments.deleteLabel}
                    />
                  )}
                </For>
              </Stack>
            </Show>
          </Section>
        </>
      }
    />
  )
}

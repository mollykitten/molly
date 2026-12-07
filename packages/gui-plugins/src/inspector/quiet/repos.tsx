import {
  Button,
  Footnote,
  Inline,
  LinkButton,
  Notice,
  Popover,
  Section,
  Stack,
  StatusText,
  Text,
} from "@opencode/quiet-kit"
import { WarningIcon } from "@opencode/quiet-kit/icons"
import { createSignal, For, Show } from "solid-js"
import type { QuietRepo, QuietRepoControls, QuietReposModel } from "./model"

// Linked repos in the Quiet shell. No mockup has them: the row follows the Team and Changes rows of screen 07 (name and
// muted role on the left, a mono value on the right, a mono second line), and the header chip follows the chips of the top bar.
// See docs/molly/linked-repos.md.

/** The buttons under a list of repos: "Link a repo", and the server's refusal when the last command failed. Nothing when neither applies. */
export function QuietRepoControlsView(props: { controls: QuietRepoControls }) {
  return (
    <Show when={props.controls.link || props.controls.error}>
      <Stack gap={2} quiet="repos-controls">
        <Show when={props.controls.error}>
          {/* The server's own text, kept as written: a usage hint has line breaks. */}
          <Notice tone="warning" icon={<WarningIcon size={14} />} role="alert" preserveWhitespace quiet="repos-error">
            {props.controls.error}
          </Notice>
        </Show>
        <Show when={props.controls.link}>
          {(link) => (
            <Inline>
              <Button size="sm" quiet="repos-link" disabled={props.controls.busy} onClick={() => link().onSelect()}>
                {link().label}
              </Button>
            </Inline>
          )}
        </Show>
      </Stack>
    </Show>
  )
}

/** One linked repo as a row: `client · role`, the branch on the right, the path under it. A repo that cannot be used says why. */
export function QuietRepoRow(props: { repo: QuietRepo; busy?: boolean }) {
  return (
    <Stack gap={1} data-state={props.repo.note ? "warning" : "ok"}>
      <Inline justify="between" align="baseline" gap={2}>
        <Text tone="strong" clip class="qk-grow">
          {props.repo.name}
          <Show when={props.repo.role}>
            {" "}
            <Text tone="muted">· {props.repo.role}</Text>
          </Show>
        </Text>
        <Inline align="baseline" gap={3}>
          <Show when={props.repo.branch}>
            <Text mono tone="muted">
              {props.repo.branch}
            </Text>
          </Show>
          <Show when={props.repo.unlink}>
            {(unlink) => (
              <LinkButton
                tone="muted"
                plain
                quiet="repo-unlink"
                aria-label={unlink().description}
                disabled={props.busy}
                onClick={() => unlink().onSelect()}
              >
                {unlink().label}
              </LinkButton>
            )}
          </Show>
        </Inline>
      </Inline>
      <Text mono tone="muted" clip title={props.repo.path}>
        {props.repo.path}
      </Text>
      <Show when={props.repo.note}>
        <Notice tone="warning" icon={<WarningIcon size={14} />} role="group">
          {props.repo.note}
        </Notice>
      </Show>
    </Stack>
  )
}

/** "+2 repos" in the session header; a click opens the list, Escape or a click elsewhere closes it. */
export function QuietReposChip(props: { model: QuietReposModel }) {
  const [open, setOpen] = createSignal(false)

  return (
    <Inline quiet="repos-chip">
      <Popover
        open={open()}
        onClose={() => setOpen(false)}
        surface="panel"
        width={340}
        role="dialog"
        label={props.model.title}
        quiet="repos-popover"
        closeOnBlur
        trigger={
          <LinkButton
            tone="muted"
            plain
            aria-haspopup="dialog"
            aria-expanded={open()}
            onClick={() => setOpen((value) => !value)}
          >
            <StatusText
              tone={props.model.attention ? "warn" : undefined}
              icon={props.model.attention ? <WarningIcon size={13} /> : undefined}
            >
              {props.model.label}
            </StatusText>
          </LinkButton>
        }
      >
        <Stack gap={3}>
          <Section title={props.model.title} gap={3}>
            <For each={props.model.items}>{(repo) => <QuietRepoRow repo={repo} busy={props.model.busy} />}</For>
          </Section>
          <QuietRepoControlsView controls={props.model} />
          <Footnote>{props.model.hint}</Footnote>
        </Stack>
      </Popover>
    </Inline>
  )
}

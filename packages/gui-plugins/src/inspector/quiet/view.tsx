import {
  Button,
  Card,
  Inline,
  InspectorPanel,
  LinkButton,
  Meter,
  ProgressIcon,
  RowButton,
  Section,
  Stack,
  StatusDot,
  Text,
  type ProgressStatus,
  type StatusTone,
} from "@molly/quiet-kit"
import { For, Show } from "solid-js"
import type { QuietInspectorModel, QuietLinkedRow, QuietLinkedStatus, QuietServerRow, QuietServerStatus } from "./model"
import { QuietRepoControlsView, QuietRepoRow } from "./repos"

// The inspector is built from the kit: a panel of sections (`Section`), asks and the learned skill as `Card`s, rows as `Inline`s.

const LINKED_DOT: Record<QuietLinkedStatus, StatusTone> = {
  starting: "active",
  working: "active",
  waiting: "waiting",
  failed: "failed",
  idle: "muted",
  stopped: "muted",
}

const LINKED_TONE = { starting: "accent", working: "accent", waiting: "warn", failed: "danger" } as const

/** The state of a team member as the mark of a step: who is about to answer is in progress, who is done is completed. */
const MEMBER_STEP = { waiting: "in_progress", done: "completed", idle: "pending" } satisfies Record<
  "waiting" | "done" | "idle",
  ProgressStatus
>

const MEMBER_TONE = { waiting: "accent", done: "ok", idle: "muted" } as const

/** A linked session: the state as a dot and in words, its name and title, and under them its branch and pull request. The whole row opens it. */
function LinkedRow(props: { row: QuietLinkedRow }) {
  const r = () => props.row
  // SAFETY: an unknown status falls through to "muted" by the `??`; the cast only lets the lookup accept a plain string.
  const tone = () => LINKED_TONE[r().status as keyof typeof LINKED_TONE] ?? "muted"

  return (
    <RowButton
      marked
      disabled={!r().onOpen}
      onClick={() => r().onOpen?.()}
      title={
        <>
          <StatusDot tone={LINKED_DOT[r().status]} />
          <Text tone="strong" clip>
            {r().name}
            <Show when={r().title && r().title !== r().name}>
              {" "}
              <Text tone="muted">· {r().title}</Text>
            </Show>
          </Text>
        </>
      }
      end={<Text tone={tone()}>{r().label}</Text>}
      meta={
        <Show when={r().branch || r().pr}>
          <Show when={r().branch}>
            <Text mono tone="muted" clip>
              {r().branch}
            </Text>
          </Show>
          <Show when={r().pr}>
            <Text mono tone="muted">
              {r().pr}
            </Text>
          </Show>
        </Show>
      }
    />
  )
}

const SERVER_DOT: Record<QuietServerStatus, StatusTone> = {
  starting: "active",
  ready: "ok",
  exited: "muted",
  failed: "failed",
}

/** A preview server: the state as a dot and in words, its name and address, and the buttons that open or stop it. */
function ServerRow(props: { row: QuietServerRow; labels: { open: string; stop: string } }) {
  const r = () => props.row

  return (
    <Stack gap={1}>
      <Inline justify="between" gap={2}>
        <Inline gap={2}>
          <StatusDot tone={SERVER_DOT[r().status]} />
          <Text tone="strong" clip>
            {r().name}
          </Text>
        </Inline>
        <Text tone={r().status === "failed" ? "danger" : "muted"}>{r().label}</Text>
      </Inline>
      <Inline justify="between" gap={2}>
        <Text mono tone="muted" clip>
          {r().url} · {r().meta}
        </Text>
        <Inline gap={2}>
          <Show when={r().onOpen && r().status === "ready"}>
            <LinkButton plain onClick={() => r().onOpen?.()}>
              {props.labels.open}
            </LinkButton>
          </Show>
          <Show when={r().onStop}>
            <LinkButton plain onClick={() => r().onStop?.()}>
              {props.labels.stop}
            </LinkButton>
          </Show>
        </Inline>
      </Inline>
    </Stack>
  )
}

const link = (action: { label: string; onSelect?: () => void }) => (
  <LinkButton plain onClick={() => action.onSelect?.()}>
    {action.label}
  </LinkButton>
)

const count = (value: number) => (
  <Text mono tone="muted">
    {value}
  </Text>
)

/** The inspector of the mockups (screen 07). A section with no data is left out, never shown empty. */
export function QuietInspector(props: { model: QuietInspectorModel; label: string }) {
  const m = () => props.model

  return (
    <InspectorPanel label={props.label} quiet="inspector">
      <Show when={m().waiting}>
        {(waiting) => (
          <Section quiet="waiting" title={waiting().title} aside={count(waiting().items.length)}>
            <Stack gap={2}>
              <For each={waiting().items}>
                {(item) => (
                  <Card tone="ask" edge="ring" radius="xl" padding="md">
                    <Stack gap={2}>
                      <Text as="div" tone="strong">
                        {item.ask}
                      </Text>
                      <Show when={item.flags?.length}>
                        <Text as="div" size="caption" tone="warn">
                          {item.flags!.join(" · ")}
                        </Text>
                      </Show>
                      <Inline gap={2}>
                        <Button variant="primary" onClick={() => item.primary.onSelect?.()}>
                          {item.primary.label}
                        </Button>
                        <Show when={item.secondary}>
                          {(secondary) => (
                            <Button variant="ghost" onClick={() => secondary().onSelect?.()}>
                              {secondary().label}
                            </Button>
                          )}
                        </Show>
                      </Inline>
                    </Stack>
                  </Card>
                )}
              </For>
            </Stack>
          </Section>
        )}
      </Show>

      <Show when={m().changes}>
        {(changes) => (
          <Section quiet="changes" title={changes().title} aside={link(changes().link)}>
            <Stack gap={2}>
              <For each={changes().files}>
                {(file) => (
                  <Inline gap={2}>
                    <Text mono clip class="qk-grow">
                      {file.path}
                    </Text>
                    <Inline gap={1}>
                      <Show when={file.added !== undefined}>
                        <Text mono tone="accent">
                          +{file.added}
                        </Text>
                      </Show>
                      <Show when={file.removed}>
                        <Text mono tone="del">
                          −{file.removed}
                        </Text>
                      </Show>
                    </Inline>
                  </Inline>
                )}
              </For>
            </Stack>
          </Section>
        )}
      </Show>

      <Show when={m().checks}>
        {(checks) => (
          <Section quiet="checks" title={checks().title} aside={link(checks().link)}>
            <Stack gap={2}>
              <For each={checks().items}>
                {(item) => (
                  <Inline justify="between" gap={2}>
                    <Inline gap={2}>
                      <ProgressIcon status={item.state === "passed" ? "completed" : "pending"} tone="ok" />
                      <Text mono clip>
                        {item.name}
                      </Text>
                    </Inline>
                    <Text size="caption" tone="muted">
                      {item.note}
                    </Text>
                  </Inline>
                )}
              </For>
            </Stack>
          </Section>
        )}
      </Show>

      <Show when={m().plan}>
        {(plan) => (
          <Section quiet="plan" title={plan().title}>
            <Stack gap={2}>
              <For each={plan().items}>
                {(item) => (
                  <Inline gap={2}>
                    <ProgressIcon
                      status={item.done ? "completed" : "pending"}
                      tone="ok"
                      label={item.done ? plan().labels.done : plan().labels.notDone}
                    />
                    <Text tone={item.done ? "muted" : "strong"}>{item.text}</Text>
                  </Inline>
                )}
              </For>
            </Stack>
          </Section>
        )}
      </Show>

      <Show when={m().team}>
        {(team) => (
          <Section quiet="team" title={team().title} aside={link(team().link)}>
            <Stack gap={2}>
              <For each={team().members}>
                {(member) => (
                  <Inline justify="between" gap={2}>
                    <Text tone="strong" clip>
                      {member.name} <Text tone="muted">· {member.role}</Text>
                    </Text>
                    <Inline gap={2}>
                      <ProgressIcon status={MEMBER_STEP[member.state]} tone="ok" />
                      <Text tone={MEMBER_TONE[member.state]}>{member.label}</Text>
                    </Inline>
                  </Inline>
                )}
              </For>
            </Stack>
          </Section>
        )}
      </Show>

      <Show when={m().linked}>
        {(linked) => (
          <Section
            quiet="linked"
            title={linked().title}
            aside={<Show when={linked().items.length > 0}>{count(linked().items.length)}</Show>}
          >
            <Show when={linked().parent}>
              {(parent) => (
                <Inline justify="between" align="baseline" gap={3}>
                  <Text tone="muted">{parent().label}</Text>
                  <LinkButton plain clip disabled={!parent().row.onOpen} onClick={() => parent().row.onOpen?.()}>
                    {parent().row.title}
                  </LinkButton>
                </Inline>
              )}
            </Show>
            <Show when={linked().environment}>
              {(environment) => (
                <Stack gap={2}>
                  <For each={environment().details}>
                    {(detail) => (
                      <Inline justify="between" align="baseline" gap={3}>
                        <Text tone="muted">{detail.label}</Text>
                        <Text>{detail.value}</Text>
                      </Inline>
                    )}
                  </For>
                  <Show when={environment().skipped}>
                    <Text tone="muted">{environment().skipped}</Text>
                  </Show>
                </Stack>
              )}
            </Show>
            <Stack gap={3}>
              <For each={linked().items}>{(row) => <LinkedRow row={row} />}</For>
            </Stack>
            <Show when={linked().empty}>
              <Text tone="muted">{linked().empty}</Text>
            </Show>
          </Section>
        )}
      </Show>

      <Show when={m().servers}>
        {(servers) => (
          <Section
            quiet="servers"
            title={servers().title}
            aside={
              <Show when={servers().items.some((row) => row.onStop)}>
                {count(servers().items.filter((row) => row.onStop).length)}
              </Show>
            }
          >
            <Stack gap={3}>
              <Show when={servers().approval}>
                {(approval) => (
                  <Card tone="ask" edge="ring" radius="xl" padding="md">
                    <Stack gap={2}>
                      <Text as="div" tone="strong">
                        {approval().ask}
                      </Text>
                      <Stack gap={2}>
                        <For each={approval().commands}>
                          {(command) => (
                            <Stack gap={1}>
                              <Inline justify="between" gap={2}>
                                <Text tone="strong" clip>
                                  {command.name}
                                </Text>
                                <Text tone="muted">{command.port}</Text>
                              </Inline>
                              <Text as="div" mono>
                                {command.command}
                              </Text>
                              <Text as="div" size="caption" mono tone="muted">
                                {command.file}
                              </Text>
                              <Show when={command.problem}>
                                <Text as="div" size="caption" tone="warn">
                                  {command.problem}
                                </Text>
                              </Show>
                            </Stack>
                          )}
                        </For>
                      </Stack>
                      <Text as="div" size="caption" tone="muted">
                        {approval().note}
                      </Text>
                      <Inline gap={2}>
                        <Button variant="primary" onClick={() => approval().approve.onSelect?.()}>
                          {approval().approve.label}
                        </Button>
                      </Inline>
                    </Stack>
                  </Card>
                )}
              </Show>
              <Stack gap={3}>
                <For each={servers().items}>{(row) => <ServerRow row={row} labels={servers().labels} />}</For>
              </Stack>
              <Show when={servers().empty}>
                <Text tone="muted">{servers().empty}</Text>
              </Show>
              <For each={servers().problems}>
                {(problem) => (
                  <Text as="div" size="caption" tone="warn">
                    {problem}
                  </Text>
                )}
              </For>
            </Stack>
          </Section>
        )}
      </Show>

      <Show when={m().folders}>
        {(folders) => (
          <Section quiet="folders" title={folders().title} aside={count(folders().items.length)}>
            <Stack gap={3}>
              <For each={folders().items}>{(folder) => <QuietRepoRow repo={folder} />}</For>
            </Stack>
          </Section>
        )}
      </Show>

      <Show when={m().repos}>
        {(repos) => (
          <Section quiet="repos" title={repos().title} aside={count(repos().items.length)}>
            <Show when={repos().empty}>
              <Text as="p" tone="muted" quiet="repos-empty">
                {repos().empty}
              </Text>
            </Show>
            <Stack gap={3}>
              <For each={repos().items}>{(repo) => <QuietRepoRow repo={repo} busy={repos().busy} />}</For>
            </Stack>
            <QuietRepoControlsView controls={repos()} />
          </Section>
        )}
      </Show>

      <Show when={m().learned}>
        {(learned) => (
          <Card as="section" tone="soft" radius="xl" padding="md" quiet="learned">
            <Section
              gap={3}
              title={
                <>
                  {learned().title[0]}{" "}
                  <Text size="heading" tone="accent">
                    {learned().title[1]}
                  </Text>
                </>
              }
            >
              <For each={learned().items}>
                {(item) => (
                  <Stack gap={3}>
                    <Text mono>{item.name}</Text>
                    <Text as="p" size="small">
                      {item.summary}
                    </Text>
                    <Show when={item.primary}>
                      <Inline gap={2}>
                        <Button variant="inverse" onClick={() => item.primary!.onSelect?.()}>
                          {item.primary!.label}
                        </Button>
                        <Show when={item.secondary}>
                          {(secondary) => (
                            <Button variant="ghost" onClick={() => secondary().onSelect?.()}>
                              {secondary().label}
                            </Button>
                          )}
                        </Show>
                      </Inline>
                    </Show>
                  </Stack>
                )}
              </For>
            </Section>
          </Card>
        )}
      </Show>

      <Show when={m().meter}>
        {(meter) => <Meter quiet="meter" percent={meter().percent} left={meter().left} right={meter().right} />}
      </Show>
    </InspectorPanel>
  )
}

import { For, Show, type Component, type JSX } from "solid-js"
import type { QuietInspectorModel, QuietLinkedRow } from "./model"
import { QuietRepoControlsView, QuietRepoRow } from "./repos"

// The stroke icons of the mockups (24 grid). Local copies: this view lives in a plugin and cannot import the app's.
const Svg = (props: { size: number; width?: number; children: JSX.Element }) => (
  <svg
    aria-hidden="true"
    width={props.size}
    height={props.size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width={props.width ?? 1.8}
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    {props.children}
  </svg>
)

const Circle = (props: { size: number; width?: number }) => (
  <Svg {...props}>
    <circle cx="12" cy="12" r="9" />
  </Svg>
)

const CircleCheck = (props: { size: number; width?: number }) => (
  <Svg {...props}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8 12l3 3 5-6" />
  </Svg>
)

const CircleDot = (props: { size: number }) => (
  <Svg {...props}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
  </Svg>
)

function Tick(props: { done: boolean; label: string }) {
  return (
    <span class="q-tick" data-done={props.done ? "" : undefined} role="img" aria-label={props.label}>
      <Show when={props.done} fallback={<Circle size={16} width={2} />}>
        <CircleCheck size={16} width={2} />
      </Show>
    </span>
  )
}

const STATE_ICON = { waiting: CircleDot, done: CircleCheck, idle: Circle } satisfies Record<
  "waiting" | "done" | "idle",
  Component<{ size: number }>
>

const stateIcon = (state: keyof typeof STATE_ICON) => {
  const Icon = STATE_ICON[state]

  return <Icon size={14} />
}

/** A linked session: the state as a dot and in words, its name and title, and under them its branch and pull request. The whole row opens it. */
function LinkedRow(props: { row: QuietLinkedRow }) {
  const r = () => props.row

  return (
    <button type="button" class="q-linked" disabled={!r().onOpen} onClick={() => r().onOpen?.()}>
      <span class="q-linked-line">
        <span class="q-linked-name q-ellipsis">
          <span class="q-linked-dot" data-status={r().status} aria-hidden="true" />
          {r().name}
          <Show when={r().title && r().title !== r().name}>
            {" "}
            <span class="q-muted">· {r().title}</span>
          </Show>
        </span>
        <span class="q-linked-status" data-status={r().status}>
          {r().label}
        </span>
      </span>
      <Show when={r().branch || r().pr}>
        <span class="q-linked-meta q-mono q-muted">
          <Show when={r().branch}>
            <span class="q-ellipsis">{r().branch}</span>
          </Show>
          <Show when={r().pr}>
            <span class="q-linked-pr">{r().pr}</span>
          </Show>
        </span>
      </Show>
    </button>
  )
}

const link = (action: { label: string; onSelect?: () => void }) => (
  <a
    href="#"
    onClick={(event) => {
      event.preventDefault()
      action.onSelect?.()
    }}
  >
    {action.label}
  </a>
)

/** The inspector of the mockups (screen 07). A section with no data is left out, never shown empty. */
export function QuietInspector(props: { model: QuietInspectorModel; label: string }) {
  const m = () => props.model

  return (
    <aside class="q-inspector" aria-label={props.label} data-quiet="inspector">
      <Show when={m().waiting}>
        {(waiting) => (
          <section class="q-section" data-quiet="waiting">
            <div class="q-section-head">
              <h2>{waiting().title}</h2>
              <span class="q-mono q-muted">{waiting().items.length}</span>
            </div>
            <For each={waiting().items}>
              {(item) => (
                <div class="q-ask">
                  <div>{item.ask}</div>
                  <Show when={item.flags?.length}>
                    <div class="q-flags">{item.flags!.join(" · ")}</div>
                  </Show>
                  <div class="q-ask-actions">
                    <button type="button" class="q-btn q-btn--primary q-btn--sm" onClick={() => item.primary.onSelect?.()}>
                      {item.primary.label}
                    </button>
                    <Show when={item.secondary}>
                      {(secondary) => (
                        <button type="button" class="q-btn q-btn--ghost q-btn--sm" onClick={() => secondary().onSelect?.()}>
                          {secondary().label}
                        </button>
                      )}
                    </Show>
                  </div>
                </div>
              )}
            </For>
          </section>
        )}
      </Show>

      <Show when={m().changes}>
        {(changes) => (
          <section class="q-section" data-quiet="changes">
            <div class="q-section-head">
              <h2>{changes().title}</h2>
              {link(changes().link)}
            </div>
            <For each={changes().files}>
              {(file) => (
                <div class="q-file">
                  <span class="q-ellipsis">{file.path}</span>
                  <span>
                    <Show when={file.added !== undefined}>
                      <span class="q-tone q-tone--accent">+{file.added}</span>
                    </Show>
                    <Show when={file.removed}>
                      {" "}
                      <span class="q-tone q-tone--del">−{file.removed}</span>
                    </Show>
                  </span>
                </div>
              )}
            </For>
          </section>
        )}
      </Show>

      <Show when={m().checks}>
        {(checks) => (
          <section class="q-section" data-quiet="checks">
            <div class="q-section-head">
              <h2>{checks().title}</h2>
              {link(checks().link)}
            </div>
            <For each={checks().items}>
              {(item) => (
                <div class="q-check">
                  <span class="q-check-name">
                    <span class="q-tick" data-done={item.state === "passed" ? "" : undefined}>
                      <Show when={item.state === "passed"} fallback={<Circle size={14} />}>
                        <CircleCheck size={14} />
                      </Show>
                    </span>
                    {item.name}
                  </span>
                  <span class="q-check-note">{item.note}</span>
                </div>
              )}
            </For>
          </section>
        )}
      </Show>

      <Show when={m().plan}>
        {(plan) => (
          <section class="q-section" data-quiet="plan">
            <h2>{plan().title}</h2>
            <For each={plan().items}>
              {(item) => (
                <div class="q-plan-item">
                  <Tick done={item.done} label={item.done ? plan().labels.done : plan().labels.notDone} />
                  <span classList={{ "q-muted": item.done }}>{item.text}</span>
                </div>
              )}
            </For>
          </section>
        )}
      </Show>

      <Show when={m().team}>
        {(team) => (
          <section class="q-section" data-quiet="team">
            <div class="q-section-head">
              <h2>{team().title}</h2>
              {link(team().link)}
            </div>
            <For each={team().members}>
              {(member) => (
                <div class="q-member">
                  <span>
                    {member.name} <span class="q-muted">· {member.role}</span>
                  </span>
                  <span class="q-member-state" data-state={member.state}>
                    {stateIcon(member.state)}
                    {member.label}
                  </span>
                </div>
              )}
            </For>
          </section>
        )}
      </Show>

      <Show when={m().linked}>
        {(linked) => (
          <section class="q-section" data-quiet="linked">
            <div class="q-section-head">
              <h2>{linked().title}</h2>
              <Show when={linked().items.length > 0}>
                <span class="q-mono q-muted">{linked().items.length}</span>
              </Show>
            </div>
            <Show when={linked().parent}>
              {(parent) => (
                <div class="q-linked-parent">
                  <span class="q-muted">{parent().label}</span>
                  <button
                    type="button"
                    class="q-linked-parent-open q-ellipsis"
                    disabled={!parent().row.onOpen}
                    onClick={() => parent().row.onOpen?.()}
                  >
                    {parent().row.title}
                  </button>
                </div>
              )}
            </Show>
            <For each={linked().items}>{(row) => <LinkedRow row={row} />}</For>
            <Show when={linked().empty}>
              <span class="q-muted">{linked().empty}</span>
            </Show>
          </section>
        )}
      </Show>

      <Show when={m().folders}>
        {(folders) => (
          <section class="q-section" data-quiet="folders">
            <div class="q-section-head">
              <h2>{folders().title}</h2>
              <span class="q-mono q-muted">{folders().items.length}</span>
            </div>
            <For each={folders().items}>{(folder) => <QuietRepoRow repo={folder} />}</For>
          </section>
        )}
      </Show>

      <Show when={m().repos}>
        {(repos) => (
          <section class="q-section" data-quiet="repos">
            <div class="q-section-head">
              <h2>{repos().title}</h2>
              <span class="q-mono q-muted">{repos().items.length}</span>
            </div>
            <Show when={repos().empty}>
              <p class="q-muted q-repos-empty" data-quiet="repos-empty">
                {repos().empty}
              </p>
            </Show>
            <For each={repos().items}>{(repo) => <QuietRepoRow repo={repo} busy={repos().busy} />}</For>
            <QuietRepoControlsView controls={repos()} />
          </section>
        )}
      </Show>

      <Show when={m().learned}>
        {(learned) => (
          <section class="q-section q-learned" data-quiet="learned">
            <h2>
              {learned().title[0]} <span class="q-accent">{learned().title[1]}</span>
            </h2>
            <For each={learned().items}>
              {(item) => (
                <>
                  <div class="q-mono q-learned-name">{item.name}</div>
                  <p>{item.summary}</p>
                  <Show when={item.primary}>
                    <div class="q-ask-actions">
                      <button type="button" class="q-btn q-btn--inverse" onClick={() => item.primary!.onSelect?.()}>
                        {item.primary!.label}
                      </button>
                      <Show when={item.secondary}>
                        {(secondary) => (
                          <button type="button" class="q-btn q-btn--quiet" onClick={() => secondary().onSelect?.()}>
                            {secondary().label}
                          </button>
                        )}
                      </Show>
                    </div>
                  </Show>
                </>
              )}
            </For>
          </section>
        )}
      </Show>

      <Show when={m().meter}>
        {(meter) => (
          <section class="q-section q-meter" data-quiet="meter">
            <div class="q-meter-track">
              <div class="q-meter-fill" style={{ width: `${meter().percent}%` }} />
            </div>
            <div class="q-meter-text">
              <span>{meter().left}</span>
              <span>{meter().right}</span>
            </div>
          </section>
        )}
      </Show>
    </aside>
  )
}

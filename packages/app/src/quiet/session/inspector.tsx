import { For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { CircleCheckIcon, CircleDotIcon, CircleIcon } from "../shell/icons"
import type { QuietInspectorModel } from "./model"
import "./inspector.css"

function Tick(props: { done: boolean }) {
  const language = useLanguage()

  return (
  <span
    class="q-tick"
    data-done={props.done ? "" : undefined}
    role="img"
    aria-label={props.done ? language.t("quiet.plan.done") : language.t("quiet.plan.notDone")}
  >
    <Show when={props.done} fallback={<CircleIcon size={16} width={2} />}>
      <CircleCheckIcon size={16} width={2} />
    </Show>
  </span>
  )
}

const stateIcon = (state: "waiting" | "done" | "idle") =>
  state === "waiting" ? <CircleDotIcon size={14} /> : state === "done" ? <CircleCheckIcon size={14} /> : <CircleIcon size={14} />

/** The inspector of the mockups (07). A section with no data is left out. */
export function QuietInspector(props: { model: QuietInspectorModel; label: string }) {
  const m = () => props.model

  return (
    <aside class="q-inspector" aria-label={props.label} data-quiet="inspector">
      <Show when={m().waiting}>
        {(waiting) => (
          <section class="q-section" data-quiet="waiting">
            <div class="q-section-head">
              <h2>{waiting().title}</h2>
              <span class="q-mono q-muted">{waiting().count}</span>
            </div>
            <div class="q-ask">
              <div>{waiting().ask}</div>
              <div class="q-ask-actions">
                <button type="button" class="q-btn q-btn--primary q-btn--sm" onClick={() => waiting().primary.onSelect?.()}>
                  {waiting().primary.label}
                </button>
                <Show when={waiting().secondary}>
                  {(secondary) => (
                    <button type="button" class="q-btn q-btn--ghost q-btn--sm" onClick={() => secondary().onSelect?.()}>
                      {secondary().label}
                    </button>
                  )}
                </Show>
              </div>
            </div>
          </section>
        )}
      </Show>

      <Show when={m().changes}>
        {(changes) => (
          <section class="q-section" data-quiet="changes">
            <div class="q-section-head">
              <h2>{changes().title}</h2>
              <a href="#" onClick={(event) => (event.preventDefault(), changes().link.onSelect?.())}>
                {changes().link.label}
              </a>
            </div>
            <For each={changes().files}>
              {(file) => (
                <div class="q-file">
                  <span class="q-ellipsis">{file.path}</span>
                  <span>
                    <Show when={file.added !== undefined}>
                      <span class="q-tone q-tone--accent">+{file.added}</span>
                    </Show>
                    <Show when={file.removed !== undefined}>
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
              <a href="#" onClick={(event) => (event.preventDefault(), checks().link.onSelect?.())}>
                {checks().link.label}
              </a>
            </div>
            <For each={checks().items}>
              {(item) => (
                <div class="q-check">
                  <span class="q-check-name">
                    <span class="q-tick" data-done={item.state === "passed" ? "" : undefined}>
                      <Show when={item.state === "passed"} fallback={<CircleIcon size={14} />}>
                        <CircleCheckIcon size={14} />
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
                  <Tick done={item.done} />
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
              <a href="#" onClick={(event) => (event.preventDefault(), team().link.onSelect?.())}>
                {team().link.label}
              </a>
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

      <Show when={m().learned}>
        {(learned) => (
          <section class="q-section q-learned" data-quiet="learned">
            <h2>
              {learned().title[0]} <span class="q-accent">{learned().title[1]}</span>
            </h2>
            <div class="q-mono q-learned-name">{learned().name}</div>
            <p>{learned().summary}</p>
            <div class="q-ask-actions">
              <button type="button" class="q-btn q-btn--inverse" onClick={() => learned().primary.onSelect?.()}>
                {learned().primary.label}
              </button>
              <button type="button" class="q-btn q-btn--quiet" onClick={() => learned().secondary.onSelect?.()}>
                {learned().secondary.label}
              </button>
            </div>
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

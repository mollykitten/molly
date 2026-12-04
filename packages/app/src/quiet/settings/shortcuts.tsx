import { createMemo, createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { groupKey, type KeybindGroup } from "./shortcuts-controller"
import { LinkButton, SectionHead, Th } from "./parts"
import "./settings.css"
import "./shortcuts.css"

export type ShortcutsProps = {
  groups: readonly KeybindGroup[]
  /** The ids per group that match the query. */
  filtered: (query: string) => Map<KeybindGroup, string[]>
  title: (id: string) => string
  /** The shortcut as keycap text ("⌘K"), or "" when there is none. */
  keybind: (id: string) => string
  /** The id being recorded, and the keys already pressed for it. */
  active: string | null
  prefix: string
  extendable: (id: string) => boolean
  custom: (id: string) => boolean
  hasOverrides: boolean
  notice: { title: string; description: string } | undefined
  onCapture: (id: string) => void
  onExtend: (id: string) => void
  onUnbind: (id: string) => void
  onResetOne: (id: string) => void
  onResetAll: () => void
}

/**
 * Settings, Shortcuts: every command that has a shortcut, grouped, with a way to record a new one. Pressing a row's key
 * field records the next key press, a clash with another command says so and keeps listening, Backspace unbinds, and a
 * row the user changed can go back to its built-in key. While recording, the app's own shortcuts are off.
 */
export function QuietShortcuts(props: ShortcutsProps) {
  const t = useLanguage().t
  const [query, setQuery] = createSignal("")
  const filtered = createMemo(() => props.filtered(query()))
  const any = createMemo(() => props.groups.some((group) => (filtered().get(group)?.length ?? 0) > 0))

  return (
    <div class="qs-page" data-page="shortcuts">
      <div class="qs-intro" data-quiet="intro">
        <h1>{t("quiet.shortcuts.title")}</h1>
        <div>{t("quiet.shortcuts.description")}</div>
      </div>

      <div class="qs-shortcuts-bar" data-quiet="shortcutsBar">
        <input
          class="qs-input"
          type="search"
          data-action="shortcuts-search"
          aria-label={t("quiet.shortcuts.search")}
          placeholder={t("quiet.shortcuts.search")}
          value={query()}
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
        <LinkButton onClick={props.onResetAll} disabled={!props.hasOverrides}>
          {t("quiet.shortcuts.resetAll")}
        </LinkButton>
      </div>

      <For each={props.groups}>
        {(group) => (
          <Show when={(filtered().get(group) ?? []).length > 0}>
            <section class="qs-section" data-quiet="shortcutsGroup" data-group={group}>
              <SectionHead title={t(groupKey[group])} hint="" />
              <div class="qs-table-wrap">
                <table class="qs-table" data-min="420" data-fill="">
                  <thead>
                    <tr>
                      <Th>{t("quiet.shortcuts.action")}</Th>
                      <Th end>{t("quiet.shortcuts.keys")}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={filtered().get(group) ?? []}>
                      {(id) => (
                        <ShortcutRow
                          id={id}
                          title={props.title(id)}
                          binding={props.keybind(id)}
                          recording={props.active === id}
                          notice={props.active === id ? props.notice?.description : undefined}
                          prefix={props.prefix}
                          extendable={props.extendable(id)}
                          custom={props.custom(id)}
                          onCapture={props.onCapture}
                          onExtend={props.onExtend}
                          onUnbind={props.onUnbind}
                          onResetOne={props.onResetOne}
                        />
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </section>
          </Show>
        )}
      </For>

      <Show when={query().trim() !== "" && !any()}>
        <div class="qs-empty" role="status">
          {t("quiet.shortcuts.none", { query: query().trim() })}
        </div>
      </Show>
    </div>
  )
}

function ShortcutRow(props: {
  id: string
  title: string
  binding: string
  recording: boolean
  /** Why the last key pressed for this row was refused; shown under the row's name, where the eye already is. */
  notice: string | undefined
  prefix: string
  extendable: boolean
  custom: boolean
  onCapture: (id: string) => void
  onExtend: (id: string) => void
  onUnbind: (id: string) => void
  onResetOne: (id: string) => void
}) {
  const t = useLanguage().t

  return (
    <tr data-quiet="shortcutRow" data-keybind-row={props.id}>
      <td data-strong="">
        {props.title}
        <Show when={props.notice}>
          {(notice) => (
            <span class="qs-warn qs-shortcuts-notice" role="alert" data-quiet="shortcutsNotice">
              {notice()}
            </span>
          )}
        </Show>
      </td>
      <td data-end="">
        <span class="qs-keys">
          <Show when={props.custom && !props.recording}>
            <button
              type="button"
              class="qs-cell-button qs-keys-aux"
              data-action="shortcut-reset"
              onClick={() => props.onResetOne(props.id)}
            >
              {t("quiet.shortcuts.reset")}
            </button>
          </Show>
          <Show when={props.recording && props.binding && !props.prefix}>
            <button
              type="button"
              class="qs-cell-button qs-keys-aux"
              data-danger=""
              data-action="shortcut-unbind"
              onClick={() => props.onUnbind(props.id)}
            >
              {t("settings.shortcuts.unbind")}
            </button>
          </Show>
          <Show when={props.extendable}>
            <button
              type="button"
              class="qs-cell-button qs-keys-aux"
              data-action="shortcut-add-key"
              aria-label={t("settings.shortcuts.addKey")}
              onClick={() => props.onExtend(props.id)}
            >
              +
            </button>
          </Show>
          <button
            type="button"
            class="qs-keycap"
            data-keybind-id={props.id}
            data-recording={props.recording ? "" : undefined}
            data-empty={!props.binding && !props.recording ? "" : undefined}
            aria-label={t("quiet.shortcuts.change", { action: props.title })}
            onClick={() => props.onCapture(props.id)}
          >
            <Show when={props.recording} fallback={props.binding || t("settings.shortcuts.unassigned")}>
              {props.prefix ? `${props.prefix} …` : t("settings.shortcuts.pressKeys")}
            </Show>
          </button>
        </span>
      </td>
    </tr>
  )
}

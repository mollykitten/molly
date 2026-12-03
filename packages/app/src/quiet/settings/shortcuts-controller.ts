import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js"
import { makeEventListener } from "@solid-primitives/event-listener"
import fuzzysort from "fuzzysort"
import { Predicate } from "effect"
import {
  DEFAULT_PALETTE_KEYBIND,
  formatKeybind,
  keyFromKeyboardEvent,
  parseKeybind,
  useCommand,
  type CommandSection,
} from "@/shell/commands/command"
import { chordStrokes } from "@/shell/commands/keymap"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings } from "@/settings/model"
import {
  INITIAL_KEYBIND_CAPTURE_STATE,
  MAX_CHORD_STROKES,
  selectCapturePrefix,
  selectCapturingKeybind,
  selectExtendableKeybind,
  transitionKeybindCapture,
  type KeybindCaptureEffect,
  type KeybindCaptureEvent,
  type RecordedKeyInput,
} from "./shortcuts-machine"

const IS_MAC = typeof navigator !== "undefined" && /(Mac|iPod|iPhone|iPad)/.test(navigator.platform)

const PALETTE_ID = "command.palette"

export type KeybindGroup = "General" | "Session" | "Navigation" | "Model and agent" | "Terminal" | "Prompt"

type KeybindMeta = {
  title: string
  group: KeybindGroup
}

type KeybindMap = Record<string, string | undefined>

type CommandContext = ReturnType<typeof useCommand>

type LanguageContext = ReturnType<typeof useLanguage>

type SettingsContext = ReturnType<typeof useSettings>

const GROUPS: KeybindGroup[] = ["General", "Session", "Navigation", "Model and agent", "Terminal", "Prompt"]

type GroupKey =
  | "settings.shortcuts.group.general"
  | "settings.shortcuts.group.session"
  | "settings.shortcuts.group.navigation"
  | "settings.shortcuts.group.modelAndAgent"
  | "settings.shortcuts.group.terminal"
  | "settings.shortcuts.group.prompt"

export const groupKey: Record<KeybindGroup, GroupKey> = {
  General: "settings.shortcuts.group.general",
  Session: "settings.shortcuts.group.session",
  Navigation: "settings.shortcuts.group.navigation",
  "Model and agent": "settings.shortcuts.group.modelAndAgent",
  Terminal: "settings.shortcuts.group.terminal",
  Prompt: "settings.shortcuts.group.prompt",
}

const sectionGroup: Record<CommandSection, KeybindGroup> = {
  general: "General",
  session: "Session",
  navigation: "Navigation",
  model: "Model and agent",
  terminal: "Terminal",
  prompt: "Prompt",
}

function groupFor(id: string, section?: CommandSection): KeybindGroup {
  if (section) return sectionGroup[section]

  if (id === PALETTE_ID) return "General"

  if (id.startsWith("model.") || id.startsWith("agent.") || id.startsWith("mcp.")) return "Model and agent"

  if (id.startsWith("file.") || id.startsWith("fileTree.")) return "Navigation"

  if (id.startsWith("prompt.")) return "Prompt"

  if (
    id.startsWith("session.") ||
    id.startsWith("message.") ||
    id.startsWith("permissions.") ||
    id.startsWith("steps.") ||
    id.startsWith("review.")
  )
    return "Session"

  return "General"
}

function isModifier(key: string) {
  return key === "Shift" || key === "Control" || key === "Alt" || key === "Meta"
}

function recordKeybind(event: KeyboardEvent) {
  if (isModifier(event.key)) return

  const parts: string[] = []

  const mod = IS_MAC ? event.metaKey : event.ctrlKey

  if (mod) parts.push("mod")

  if (IS_MAC && event.ctrlKey) parts.push("ctrl")

  if (!IS_MAC && event.metaKey) parts.push("meta")

  if (event.altKey) parts.push("alt")

  if (event.shiftKey) parts.push("shift")

  const key = keyFromKeyboardEvent(event)

  if (!key) return
  parts.push(key)

  return parts.join("+")
}

function isEditableTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || !!target.closest("input, textarea, select, [contenteditable='true']"))
  )
}

// Each combo of a keybind as its strokes' signatures.
function chords(config: string | undefined) {
  if (!config || config === "none") return []

  return config
    .split(",")
    .map((combo) => chordStrokes(combo).map(signature))
    .filter((chord) => chord.length > 0)
}

function signature(stroke: string) {
  const kb = parseKeybind(stroke)[0]

  if (!kb) return stroke

  return [kb.ctrl && "ctrl", kb.alt && "alt", kb.shift && "shift", kb.meta && "meta", kb.key].filter(Boolean).join("+")
}

/**
 * Keys the system takes before the app sees them, or that everyone expects to quit, close or hide a window: a command put on
 * one of them would either never run or lock the user out of the way to leave. Named in the message that refuses them.
 */
const RESERVED: readonly { readonly keybind: string; readonly title: Parameters<ReturnType<typeof useLanguage>["t"]>[0]; readonly mac?: boolean }[] = [
  { keybind: "mod+q", title: "quiet.shortcuts.reserved.quit" },
  { keybind: "mod+w", title: "quiet.shortcuts.reserved.close" },
  { keybind: "mod+h", title: "quiet.shortcuts.reserved.hide", mac: true },
  { keybind: "mod+m", title: "quiet.shortcuts.reserved.minimize", mac: true },
]

export function reservedFor(chord: readonly string[], t: ReturnType<typeof useLanguage>["t"]) {
  if (chord.length !== 1) return []

  return RESERVED.filter((item) => (!item.mac || IS_MAC) && signature(item.keybind) === chord[0]).map((item) => t(item.title))
}

// Two chords clash when one starts the other: the shorter one would run before the longer could finish.
function clashes(a: readonly string[], b: readonly string[]) {
  const shorter = a.length <= b.length ? a : b
  const longer = shorter === a ? b : a

  return shorter.every((stroke, index) => longer[index] === stroke)
}

function listFor(
  command: Pick<CommandContext, "catalog" | "options">,
  map: KeybindMap,
  palette: string,
  plugins: ReadonlySet<string> | undefined,
) {
  const out = new Map<string, KeybindMeta>()
  out.set(PALETTE_ID, { title: palette, group: "General" })
  // A command the app registers but turned off in this build (the debug bar, the sample session state) is not offered:
  // it has no effect to put a key on. The catalog remembers it from a development run, so the live option decides.
  const off = new Set(command.options.filter((option) => option.disabled).map((option) => option.id))
  // A command that shares another's shortcut is set through that command, unless it already has its own.
  const follower = (opt: { id: string; follows?: string }) => !!opt.follows && !Predicate.isString(map[opt.id])

  for (const opt of command.catalog) {
    if (opt.id.startsWith("suggested.")) continue

    if (off.has(opt.id)) continue

    // The catalog remembers commands that are not registered right now; a removed or renamed plugin's never return.
    if (opt.plugin && plugins && !plugins.has(opt.plugin)) continue

    if (opt.hidden) continue

    if (follower(opt)) continue
    out.set(opt.id, { title: opt.title, group: groupFor(opt.id, opt.section) })
  }

  for (const opt of command.options) {
    if (opt.id.startsWith("suggested.")) continue

    if (opt.disabled) continue

    if (opt.hidden) continue

    if (follower(opt)) continue
    out.set(opt.id, { title: opt.title, group: groupFor(opt.id, opt.section) })
  }

  for (const [id, value] of Object.entries(map)) {
    if (!Predicate.isString(value)) continue

    if (out.has(id)) continue
    out.set(id, { title: id, group: groupFor(id) })
  }

  return out
}

function groupedFor(list: Map<string, KeybindMeta>) {
  const out = new Map<KeybindGroup, string[]>()

  for (const group of GROUPS) out.set(group, [])

  for (const [id, item] of list) {
    const ids = out.get(item.group)

    if (!ids) continue
    ids.push(id)
  }

  for (const group of GROUPS) {
    const ids = out.get(group)

    if (!ids) continue
    ids.sort((a, b) => (list.get(a)?.title ?? "").localeCompare(list.get(b)?.title ?? ""))
  }

  return out
}

function filteredFor(
  query: string,
  list: Map<string, KeybindMeta>,
  grouped: Map<KeybindGroup, string[]>,
  keybind: (id: string) => string,
) {
  const value = query.toLowerCase().trim()

  if (!value) return grouped

  const out = new Map<KeybindGroup, string[]>()

  for (const group of GROUPS) out.set(group, [])

  const items = Array.from(list.entries()).map(([id, meta]) => ({
    id,
    title: meta.title,
    group: meta.group,
    keybind: keybind(id),
  }))

  const results = fuzzysort.go(value, items, {
    keys: ["title", "keybind"],
    threshold: -10000,
  })

  for (const result of results) {
    const ids = out.get(result.obj.group)

    if (!ids) continue
    ids.push(result.obj.id)
  }

  return out
}

// What the recording driver holds between effects: the release of the shortcut suspension.
type CaptureDriver = { release?: () => void }

export function createKeybindSettingsController(
  input: {
    command: Pick<CommandContext, "catalog" | "options" | "suspend">
    /** The ids of the installed GUI plugins; remembered commands of any other plugin are not listed. */
    plugins?: () => ReadonlySet<string>
    settings: {
      keybinds: Pick<SettingsContext["keybinds"], "all" | "get" | "set" | "reset" | "resetAll">
    }
    target?: Document
    /** Where a conflict or a reset is told; without it the controller keeps the last one in `notice()` for the page to show. */
    notify?: (toast: { title: string; description: string }) => void
    /** Whether the Shortcuts page shows; hiding it ends a recording. */
    active?: () => boolean
  },
  language: Pick<LanguageContext, "locale" | "t"> = useLanguage(),
) {
  const [captureState, setCaptureState] = createSignal(INITIAL_KEYBIND_CAPTURE_STATE)
  const overrides = createMemo(() => input.settings.keybinds.all())

  const list = createMemo(() => {
    language.locale()

    return listFor(input.command, overrides(), language.t("command.palette"), input.plugins?.())
  })

  const grouped = createMemo(() => groupedFor(list()))
  const title = (id: string) => list().get(id)?.title ?? ""

  const effective = (id: string) => {
    if (id === PALETTE_ID) return input.settings.keybinds.get(id) ?? DEFAULT_PALETTE_KEYBIND

    const custom = input.settings.keybinds.get(id)

    if (Predicate.isString(custom)) return custom

    const live = input.command.options.find((item) => item.id === id)

    if (live?.keybind) return live.keybind

    return input.command.catalog.find((item) => item.id === id)?.keybind
  }

  const used = createMemo(() =>
    Array.from(list().keys()).flatMap((id) => chords(effective(id)).map((chord) => ({ id, title: title(id), chord }))),
  )

  // The commands a chord would clash with, other than the one being recorded, and what the system keeps for itself.
  const conflicts = (keybind: string, id: string) => {
    const chord = chords(keybind)[0]

    if (!chord) return []
    const reserved = reservedFor(chord, language.t)

    return [...new Set([...reserved, ...used().flatMap((item) => (item.id !== id && clashes(chord, item.chord) ? [item.title] : []))])]
  }

  const [notice, setNotice] = createSignal<{ title: string; description: string }>()
  const notify = input.notify ?? ((toast: { title: string; description: string }) => setNotice(toast))
  const pageActive = () => input.active?.() ?? true

  const driver: CaptureDriver = {}

  const dispatch = (event: KeybindCaptureEvent) =>
    untrack(() => {
      const previous = captureState()
      const next = transitionKeybindCapture(previous, event)

      if (next.state !== previous) setCaptureState(next.state)
      next.effects.forEach(run)
    })

  const conflictsFor = (keybind: string) => {
    const id = selectCapturingKeybind(untrack(captureState))

    if (!id) return []

    return conflicts(keybind, id)
  }

  function run(effect: KeybindCaptureEffect) {
    if (effect.type === "keybinds.suspend") {
      driver.release?.()
      driver.release = input.command.suspend()

      return
    }

    if (effect.type === "keybinds.resume") {
      driver.release?.()
      driver.release = undefined

      return
    }

    if (effect.type === "binding.set") {
      setNotice(undefined)

      return input.settings.keybinds.set(effect.id, effect.value)
    }

    if (effect.type === "bindings.reset") return input.settings.keybinds.resetAll()

    if (effect.type === "notify.reset") {
      notify({
        title: language.t("settings.shortcuts.reset.toast.title"),
        description: language.t("settings.shortcuts.reset.toast.description"),
      })

      return
    }

    notify({
      title: language.t("settings.shortcuts.conflict.title"),
      description: language.t("settings.shortcuts.conflict.description", {
        keybind: formatKeybind(effect.keybind, language.t),
        titles: effect.conflictTitles.join(", "),
      }),
    })
  }

  const handle = (event: KeyboardEvent) => {
    const id = selectCapturingKeybind(untrack(captureState))

    if (!id) return

    // A text field, such as the search box, gets its keys; typing there ends the recording.
    if (isEditableTarget(event.target)) return dispatch({ type: "capture.cancelled" })

    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    dispatch({ type: "key.pressed", input: recordedKey(event) })
  }

  const recordedKey = (event: KeyboardEvent): RecordedKeyInput => {
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey

    if (event.key === "Escape") return { kind: "escape" }

    if ((event.key === "Backspace" || event.key === "Delete") && plain) return { kind: "backspace" }

    const stroke = recordKeybind(event)

    if (!stroke) return { kind: "modifier-only" }

    const prefix = selectCapturePrefix(untrack(captureState))

    return { kind: "stroke", stroke, conflictTitles: conflictsFor(prefix ? `${prefix} ${stroke}` : stroke) }
  }

  const target = input.target ?? (typeof document !== "undefined" ? document : undefined)

  if (target) {
    makeEventListener(target, "keydown", handle, { capture: true })
    makeEventListener(
      target,
      "focusin",
      (event) => {
        if (selectCapturingKeybind(untrack(captureState)) && isEditableTarget(event.target))
          dispatch({ type: "capture.cancelled" })
      },
      { capture: true },
    )
  }

  createEffect(() => dispatch({ type: "page.synced", active: pageActive() }))
  createEffect(() => dispatch({ type: "catalog.synced", ids: new Set(list().keys()) }))
  onCleanup(() => dispatch({ type: "disposed" }))

  const format = (config: string | undefined) => formatKeybind(config ?? "", language.t)

  const firstCombo = (id: string) => {
    const config = effective(id)

    return config && config !== "none" ? (config.split(",")[0]?.trim() ?? "") : ""
  }

  return {
    catalog: {
      groups: GROUPS,
      filtered: (query: string) => filteredFor(query, list(), grouped(), (id) => format(effective(id))),
      title,
      keybind: (id: string) => format(effective(id)),
    },
    capture: {
      active: () => selectCapturingKeybind(captureState()),
      /** The keys the key being recorded adds to, formatted. */
      prefix: () => format(selectCapturePrefix(captureState())),
      /** Whether the row offers + to add a key to its shortcut: it was just saved and has room for another. */
      extendable: (id: string) =>
        selectExtendableKeybind(captureState()) === id && chordStrokes(firstCombo(id)).length < MAX_CHORD_STROKES,
      extend: (id: string) =>
        dispatch({ type: "capture.extended", id, chord: firstCombo(id), pageActive: pageActive() }),
      toggle: (id: string) => dispatch({ type: "capture.toggled", id, pageActive: pageActive() }),
      unbind: (id: string) => dispatch({ type: "unbind.clicked", id }),
    },
    /** The last conflict or reset, told in words; the page shows it next to the list and clears it on the next press. */
    notice,
    dismissNotice: () => setNotice(undefined),
    settings: {
      hasOverrides: () => Object.values(overrides()).some(Predicate.isString),
      /** Whether this command's shortcut is the user's own (including an unbind), not the built-in one. */
      isCustom: (id: string) => Predicate.isString(overrides()[id]),
      reset: () => dispatch({ type: "reset.clicked" }),
      /** Puts one command back on its built-in shortcut. */
      resetOne: (id: string) => {
        dispatch({ type: "capture.cancelled" })
        input.settings.keybinds.reset(id)
      },
    },
  }
}

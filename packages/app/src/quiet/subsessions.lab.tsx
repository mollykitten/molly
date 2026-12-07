import { createMemo, createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import type { PermissionRequest } from "@opencode/client/promise"
import { QuietInspector, type QuietInspectorModel } from "@opencode/gui-plugins/inspector/quiet"
import type { Subsessions } from "@molly/plugin-team/sessions/rpc"
import { MarkdownProvider } from "@opencode/session-ui/context/markdown"
import { Composer } from "@/composer/composer"
import { createComposerEditor } from "@/composer/editor/interaction"
import type { ComposerPersistedState } from "@/composer/types"
import { DialogLabRuntime, LAB_DIRECTORY } from "@/lab/dialog-runtime"
import { createPermissionControl } from "@/composer/permission"
import { PERMISSION_HINT_KEYS, PERMISSION_LABEL_KEYS, PERMISSION_MODES, type PermissionMode } from "@/composer/permission-mode"
import { useLocal } from "@/providers/models/selection"
import { useLanguage } from "@/runtime/i18n/language"
import { installMarkdownMedia } from "@/runtime/markdown-media"
import { LocationProvider } from "@/workspaces/location"
import { quietApproval } from "./adapter/approval"
import { proposalCards, quietProposal, type Phase } from "./adapter/proposals-map"
import { sessionNav } from "./fixture/mockup"
import { Frame } from "./fixture/frame"
import { sessionProject, sessionTitle } from "./fixture/session"
import type { QuietBlock, QuietTurn } from "./session/model"
import { QuietSessionBody } from "./session/body"

installMarkdownMedia()

// Sessions the brain starts: the card that offers one, the proposals under a reply, a link to a sub-session in the text, a
// note another session leaves, and the Inspector's Linked sessions. No mockup draws them, so the fidelity suite does not
// measure these states. Same components and adapters as the app, on fixtures; `?globals=theme:dark|light` picks the scheme.

export default {
  title: "Quiet/Sub-sessions",
  id: "quiet-subsessions",
  parameters: { layout: "fullscreen" },
}

const prompt = "Android tunnel drops when switching from Wi‑Fi → LTE. Logs are in Lumea ticket #4821. Fix it, and get the emulator checks and the release notes going next to it."

function useComposer(options: { permission?: PermissionMode } = {}) {
  const language = useLanguage()
  const [mode, setMode] = createSignal<PermissionMode | undefined>(options.permission)

  const permission = createPermissionControl({ key: () => "lab", current: mode, set: setMode })
  const local = useLocal()
  const [state, setState] = createStore<{ agent: string }>({ agent: "build" })
  const draft = createStore<ComposerPersistedState>({ prompt: [], cursor: 0, context: { items: [] } })

  const editor = createComposerEditor({
    store: draft,
    commands: () => [],
    context: () => [],
    searchContextFiles: () => [],
    view: {
      placeholder: () => language.t("quiet.session.placeholder"),
      agent: {
        options: () => local.agent.list().map((agent) => ({ id: agent.name, label: agent.name })),
        current: () => state.agent,
        onSelect: (agent) => setState("agent", agent),
      },
      permission: options.permission
        ? {
            title: language.t("composer.permission.title"),
            options: () =>
              PERMISSION_MODES.map((value) => ({
                id: value,
                label: language.t(PERMISSION_LABEL_KEYS[value]),
                description: language.t(PERMISSION_HINT_KEYS[value]),
                tone: value === "bypass" ? ("warn" as const) : undefined,
              })),
            current: () => mode() ?? "manual",
            onSelect: (id) => {
              const next = PERMISSION_MODES.find((value) => value === id)

              if (next) permission.select(next)
            },
            cycle: permission.cycle,
            bypass: {
              open: permission.askingBypass,
              text: language.t("composer.permission.bypass.ask"),
              allowLabel: language.t("composer.permission.bypass.allow"),
              cancelLabel: language.t("composer.permission.bypass.cancel"),
              onAllow: permission.allowBypass,
              onCancel: permission.cancelBypass,
            },
          }
        : undefined,
      variant: {
        options: () => local.model.variant.list().map((id) => ({ id, label: id })),
        current: () => local.model.variant.current() ?? "default",
        onSelect: local.model.variant.set,
      },
      submit: { stopping: () => false, onStop() {}, onSubmit() {} },
    },
  })

  return { ...editor, model: { selection: local.model, paid: true, loading: false } }
}

function Session(props: {
  turns: readonly QuietTurn[]
  /** Shows the permission mode picker in the composer, starting in this mode. */
  permission?: PermissionMode
  /** A screen with the Inspector open is the focus screen, as in the app. */
  aside?: () => ReturnType<typeof QuietInspector>
}) {
  const composer = useComposer({ permission: props.permission })

  return (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen={props.aside ? "focus" : "session"}
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "pending",
            mode: "chat",
            inspector: !!props.aside,
          }}
          nav={props.aside ? { type: "rail" } : sessionNav}
          aside={props.aside?.()}
        >
          <QuietSessionBody
            turns={props.turns}
            composer={<Composer model={composer} />}
            counter={props.aside ? undefined : "64k of 200k · $0.41"}
          />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  )
}

const opening: readonly QuietTurn[] = [
  { type: "user", id: "u1", text: prompt },
  {
    type: "assistant",
    id: "a1",
    blocks: [
      {
        type: "actions",
        id: "g1",
        summary: "Read 2 files · 1 searches",
        open: false,
        steps: [
          { id: "s1", kind: "read", verb: "Reading", target: "lib/vpn/tunnel_controller.dart", status: "done" },
          { id: "s2", kind: "read", verb: "Reading", target: "lib/vpn/core.dart", status: "done" },
          { id: "s3", kind: "find", verb: "Searching", target: "startCore", status: "done" },
        ],
      },
      {
        type: "text",
        segments: [
          "The crash is a race: the new core starts before the old one has closed. The fix is small, but the emulator checks take a while and need their own device, so they would block this conversation.",
        ],
      },
    ],
  },
]

// --- offer ---------------------------------------------------------------------------------------------------------------

// The request the server raises, as the app receives it; the card comes out of the same adapter the session screen uses.
// SAFETY: the fixture carries every field of the request that the card reads; the rest does not affect it.
const offer = {
  id: "per_offer",
  sessionID: "ses_01hzxparentparentparent1",
  action: "molly.subsession.offer",
  resources: ["android-checks"],
  metadata: {
    subsession: {
      type: "offer",
      title: "Run the Android emulator checks for the tunnel fix",
      name: "android-checks",
      prompt: "Build arm64, install it on the emulator, switch the network twenty times and report the result.",
      worktree: true,
      context: "fork",
      model: "anthropic/sonnet",
    },
  },
} as PermissionRequest

function OfferLab() {
  const language = useLanguage()

  // SAFETY: `quietApproval` passes only literal dictionary keys (`quiet.subsessions.*`, `ui.permission.*`, `ui.approval.*`).
  const translate = (key: string, params?: Record<string, string | number>) =>
    language.t(key as Parameters<typeof language.t>[0], params)

  const turns = createMemo<readonly QuietTurn[]>(() => {
    const [user, assistant] = opening

    if (assistant?.type !== "assistant" || !user) return opening

    const card: QuietBlock = { type: "approval", model: quietApproval({ request: offer, t: translate, decide() {} }) }

    return [user, { ...assistant, blocks: [...assistant.blocks, card] }]
  })

  return <Session turns={turns()} />
}

export const Offer = { render: () => <OfferLab /> }

// --- proposals -----------------------------------------------------------------------------------------------------------

const proposals: readonly Subsessions.Proposal[] = [
  {
    id: "prop_1",
    parentID: "ses_01hzxparentparentparent1",
    title: "Run the Android emulator checks",
    name: "android-checks",
    prompt:
      "Build the arm64 debug app from the tunnel fix, install it on the emulator and switch the network twenty times in a row.\nReport how many cores stay alive after each switch, and attach the log if it is more than one.",
    worktree: true,
    context: "fork",
    model: "anthropic/sonnet",
    created: 1,
    expires: 9,
  },
  {
    id: "prop_2",
    parentID: "ses_01hzxparentparentparent1",
    title: "Write the release notes for 2.4",
    name: "release-notes",
    prompt: "Collect what changed since 2.3 from the merged requests and write the notes in docs/releases/2.4.md.",
    worktree: false,
    context: "fresh",
    model: null,
    created: 2,
    expires: 9,
  },
]

function ProposalLab() {
  const language = useLanguage()

  // SAFETY: `quietProposal` passes only literal dictionary keys (`quiet.subsessions.*`).
  const translate = (key: string, params?: Record<string, string | number>) =>
    language.t(key as Parameters<typeof language.t>[0], params)

  // The second card has already failed; the first runs for real in the page: "Start it" waits, then takes the card away.
  const [phases, setPhases] = createStore<Record<string, Phase | undefined>>({
    prop_2: { state: "failed", message: "The folder is not a git repository." },
  })

  const turns = createMemo<readonly QuietTurn[]>(() => {
    const [user, assistant] = opening

    if (assistant?.type !== "assistant" || !user) return opening

    const cards = proposalCards(proposals, phases, translate("common.requestFailed")).map(
      (card): QuietBlock => ({
        type: "proposal",
        model: quietProposal({
          card,
          t: translate,
          start: (id) => {
            setPhases(id, { state: "starting" })
            setTimeout(() => setPhases(id, { state: "gone" }), 1600)
          },
          dismiss: (id) => setPhases(id, { state: "gone" }),
        }),
      }),
    )

    return [user, { ...assistant, blocks: [...assistant.blocks, ...cards] }]
  })

  return <Session turns={turns()} />
}

export const Proposal = { render: () => <ProposalLab /> }

// --- links and notes -----------------------------------------------------------------------------------------------------

const worker = "ses_01hzxworkerworkerworker123"

const gone = "ses_01hzxgonegonegonegonegone1"

const linkedTitles = new Map([[worker, "Run the Android emulator checks"]])

const linkText = [
  "I started [android-checks](session:" + worker + ") for the emulator run. It works in its own worktree, so this conversation stays free.",
  "",
  "Earlier I also tried [a session that no longer exists](session:" + gone + ") and a [broken one](session:ses_short): both are plain text now.",
  "",
  "An ordinary link still goes out to the browser: [the changelog](https://example.com/changelog).",
].join("\n")

const linkTurns: readonly QuietTurn[] = [
  { type: "user", id: "u1", text: "Start the emulator checks in the background." },
  {
    type: "assistant",
    id: "a1",
    blocks: [{ type: "markdown", id: "a1:0", text: linkText, streaming: false }],
  },
  {
    type: "assistant",
    id: "n1",
    blocks: [
      {
        type: "note",
        id: "n1",
        label: "From another session",
        text: "android-checks: finished a turn",
        open: { label: "Open", onSelect() {} },
      },
    ],
  },
  {
    type: "assistant",
    id: "a2",
    blocks: [{ type: "text", segments: ["The checks passed on all twenty switches. Nothing else is left to do."] }],
  },
]

export const Links = {
  render: () => (
    <MarkdownProvider
      sessionTitle={(id) => linkedTitles.get(id)}
      openSession={(id) => {
        document.body.dataset.openedSession = id
      }}
    >
      <Session turns={linkTurns} />
    </MarkdownProvider>
  ),
}

// The quiet lines of the Auto mode: a model answered a permission question, so nobody was asked. A declined one is in the
// warning tone. The composer shows the permission mode picker (Shift+Tab cycles it; Bypass permissions joins after it was chosen).
const permissionTurns: readonly QuietTurn[] = [
  { type: "user", id: "u1", text: "Check the repository status and tidy the branch." },
  {
    type: "assistant",
    id: "d1",
    blocks: [{ type: "decision", id: "d1", text: "Auto allowed `git status`", tone: "allow" }],
  },
  {
    type: "assistant",
    id: "d2",
    blocks: [{ type: "decision", id: "d2", text: "Auto declined: deleting the remote branch is outside this session's task", tone: "deny" }],
  },
  {
    type: "assistant",
    id: "a1",
    blocks: [{ type: "text", segments: ["The tree is clean. I left the remote branch alone."] }],
  },
]

export const PermissionModes = {
  render: () => <Session turns={permissionTurns} permission="auto" />,
}

// --- inspector -----------------------------------------------------------------------------------------------------------

const parentInspector: QuietInspectorModel = {
  changes: {
    title: "Changes",
    link: { label: "Full diff" },
    files: [
      { path: "vpn/tunnel_controller.dart", added: 6, removed: 2 },
      { path: "test/vpn/netswitch_test.dart", added: 24 },
    ],
  },
  linked: {
    title: "Linked sessions",
    items: [
      {
        sessionID: "ses_c1",
        name: "android-checks",
        title: "Run the Android emulator checks",
        status: "working",
        label: "Working",
        branch: "molly/android-checks",
        onOpen() {},
      },
      {
        sessionID: "ses_c2",
        name: "release-notes",
        title: "Write the release notes for 2.4",
        status: "waiting",
        label: "Waiting for you",
        branch: "molly/release-notes",
        onOpen() {},
      },
      {
        sessionID: "ses_c3",
        name: "lint-pass",
        title: "Fix lint in vpn/",
        status: "idle",
        label: "Idle",
        branch: "molly/lint-pass",
        pr: "PR #412",
        onOpen() {},
      },
      {
        sessionID: "ses_c4",
        name: "migrate-core",
        title: "Move the core to sing-box 1.13",
        status: "failed",
        label: "Failed",
        branch: "molly/migrate-core",
        onOpen() {},
      },
    ],
  },
  meter: { percent: 32, left: "64k of 200k · cache 82%", right: "$0.47" },
}

const childInspector: QuietInspectorModel = {
  changes: {
    title: "Changes",
    link: { label: "Full diff" },
    files: [{ path: "test/vpn/netswitch_emulator_test.dart", added: 41 }],
  },
  linked: {
    title: "Linked sessions",
    parent: {
      label: "Started by",
      row: {
        sessionID: "ses_parent",
        name: "parent",
        title: sessionTitle,
        status: "idle",
        label: "Idle",
        onOpen() {},
      },
    },
    items: [],
  },
  meter: { percent: 12, left: "24k of 200k · cache 64%", right: "$0.08" },
}

export const Inspector = {
  render: () => <Session turns={opening} aside={() => <QuietInspector model={parentInspector} label="Session inspector" />} />,
}

// The sub-session's own inspector: one row names the session that started it.
export const InspectorChild = {
  render: () => (
    <Session
      turns={[{ type: "user", id: "u1", text: "Build arm64, install it on the emulator and switch the network twenty times." }]}
      aside={() => <QuietInspector model={childInspector} label="Session inspector" />}
    />
  ),
}

// The Inspector of a session whose sub-sessions are all gone.
export const InspectorEmpty = {
  render: () => (
    <Session
      turns={opening}
      aside={() => (
        <QuietInspector
          model={{ ...parentInspector, linked: { title: "Linked sessions", items: [], empty: "No linked sessions" } }}
          label="Session inspector"
        />
      )}
    />
  ),
}

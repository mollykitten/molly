import type { List as ProjectsList } from "./projects/client"
import { Predicate } from "effect"
import { createMemo, createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import type { PermissionRequest, SessionMessageInfo } from "@opencode/client/promise"
import { QuietDesignPanel } from "@opencode/gui-plugins/design/quiet"
import { QuietInspector, QuietReposChip, type QuietRepo } from "@opencode/gui-plugins/inspector/quiet"
import { Composer } from "@/composer/composer"
import { commentContextItem } from "@/composer/comment-note"
import { contextItemKey } from "@/composer/schema"
import { createComposerEditor } from "@/composer/editor/interaction"
import type { ComposerPersistedState } from "@/composer/types"
import { DialogLabRuntime, LAB_DIRECTORY, LAB_PROJECTS, LAB_SERVER } from "@/lab/dialog-runtime"
import type { Learn } from "@molly/plugin-learn/rpc"
import { QuietNewSession } from "@/new-session/quiet/screen"
import { DataProvider } from "@opencode/session-ui/context"
import { activePermissionRequest, editThenTestDocument, permissionPendingDocument } from "@opencode/session-ui/lab"
import { quietApproval } from "./adapter/approval"
import { learnedNotices } from "./adapter/learned-map"
import { buildQuietTurns, COUNTED_KEYS, type QuietTurnKey } from "./adapter/turns"
import { createPromptProjectController } from "@/new-session/project/selector"
import { createNewSessionWorkspaceController } from "@/new-session/workspace/controller"
import { QuietLocation } from "./location/place"
import { quietPlaceModel } from "./location/adapter"
import { useLocal } from "@/providers/models/selection"
import { useLanguage } from "@/runtime/i18n/language"
import { useDirectoryPicker } from "@/workspaces/selection/picker"
import { LocationProvider } from "@/workspaces/location"
import { homeNav, homeQuickActions, homeStatus, sessionNav, subsessionsNav } from "./fixture/mockup"
import type { QuietTurn } from "./session/model"
import type { QuietNav } from "./shell/model"
import { DesignStage, designModel, designProject, designTitle, designTurns } from "./fixture/design"
import { focusTurns, imageTurns, inspector, livePhase, liveTurns, sessionProject, sessionTitle, workingTurns, type LivePhase } from "./fixture/session"
import { installMarkdownMedia } from "@/runtime/markdown-media"
import { markdownStream, markdownStreamTurns, markdownTurns } from "./fixture/markdown"
import { QuietSessionBody } from "./session/body"
import { QuietBoard } from "./board/board"
import type { AutomationsModel, AutomationsStatus } from "./automations/model"
import { QuietAutomations, QuietInbox } from "./automations/screen"
import { board } from "./fixture/board"
import { automations, automationsNav, inbox } from "./fixture/automations"
import { Frame } from "./fixture/frame"

// The app sets the media mode when it starts (images are links); these states render its components, so they set it too.
// Only this story's page: the Lab's own providers must leave session-ui's default (images kept) for its component tests.
installMarkdownMedia()

// The Quiet shell on the mockups' sample content: no server, the real components. The fidelity suite measures these
// states (quiet-fidelity/), and `?globals=theme:dark|light` picks the scheme.

const projects = LAB_PROJECTS.map((project) => ({
  ...project,
  used: true,
  worktrees: project.sandboxes.map((directory) => ({ directory, strategy: "git" })),
}))

function useLabComposer(
  placeholder: string,
  agent = "build",
  items: ComposerPersistedState["context"]["items"] = [],
  noModel = false,
) {
  const local = useLocal()
  const [state, setState] = createStore<{ agent: string }>({ agent })
  const draft = createStore<ComposerPersistedState>({ prompt: [], cursor: 0, context: { items: [...items] } })

  const editor = createComposerEditor({
    store: draft,
    commands: () => [],
    context: () => [],
    searchContextFiles: () => [],
    view: {
      placeholder: () => placeholder,
      agent: {
        options: () => local.agent.list().map((agent) => ({ id: agent.name, label: agent.name })),
        current: () => state.agent,
        onSelect: (agent) => setState("agent", agent),
      },
      variant: {
        options: () => local.model.variant.list().map((id) => ({ id, label: id })),
        current: () => local.model.variant.current() ?? "default",
        onSelect: local.model.variant.set,
      },
      submit: { stopping: () => false, onStop() {}, onSubmit() {} },
    },
  })

  // Nothing connected: no model is selected, so the picker asks for one.
  const selection = noModel ? { ...local.model, current: () => undefined, standard: () => undefined, key: () => undefined } : local.model

  return { ...editor, model: { selection, paid: true, loading: false } }
}

export function HomeLab(props: { noModel?: boolean; directory?: string; status?: readonly string[]; worktrees?: boolean; projectSettings?: boolean }) {
  const language = useLanguage()
  const pickDirectory = useDirectoryPicker()
  const [directory, setDirectory] = createSignal(props.directory ?? LAB_DIRECTORY)
  const [state, setState] = createStore<{ worktree?: string }>({ worktree: "main" })
  const [newBranch, setNewBranch] = createSignal("")
  const [removed, setRemoved] = createSignal<readonly string[]>([])

  const controls = () => ({
    available: projects,
    directory: directory(),
    select: (next: string, _server?: string, worktree?: string) => {
      setDirectory(next)
      setState({ worktree: worktree ?? "main" })
    },
    add: (title: string) => pickDirectory({ server: LAB_SERVER, location: { directory: LAB_DIRECTORY }, title, onSelect: () => {} }),
  })

  const project = createPromptProjectController({ controls })

  const workspace = createNewSessionWorkspaceController({
    selectedWorktree: () => state.worktree,
    selectedBranch: () => undefined,
    setSelectedWorktree: (next) => setState({ worktree: next }),
    setSelectedBranch: () => {},
  })

  const composer = useLabComposer(language.t("quiet.home.placeholder"), "build", [], props.noModel)

  return (
    <QuietNewSession
      composer={composer}
      location={() => (
        <QuietLocation
          place={quietPlaceModel({
            get project() {
              return project.selected()
            },
            projects: project.projects,
            directory,
            workspace,
            newBranch: newBranch,
            setNewBranch,
            // SAFETY: Lab sample strings use the real key names, so the key is one `language.t` knows.
            t: (key, params) => language.t(key as Parameters<typeof language.t>[0], params),
            // SAFETY: as above, a key the language knows.
            plural: (key, count) => language.plural(key as Parameters<typeof language.plural>[0], count),
            moveTo: (next, server, worktree) => controls().select(next, server, worktree),
            browse: () => controls().add(language.t("command.project.open")),
            worktrees: () => props.worktrees ?? false,
            settings: props.projectSettings
              ? {
                  list: () => labProjects,
                  removed,
                  toggle: (path) => setRemoved(removed().includes(path) ? removed().filter((item) => item !== path) : [...removed(), path]),
                  reload() {},
                  save: async () => {},
                  open() {},
                }
              : undefined,
            onDone: composer.restoreFocus,
          })}
        />
      )}
      quickActions={props.noModel ? [] : homeQuickActions}
      status={props.status ?? homeStatus}
      connectModel={() => {}}
      noModel={props.noModel}
    />
  )
}

function SessionLab(props: { focus: boolean; turns?: typeof workingTurns }) {
  const language = useLanguage()
  const composer = useLabComposer(language.t("quiet.session.placeholder"))

  return (
    <QuietSessionBody
      turns={props.turns ?? (props.focus ? focusTurns : workingTurns)}
      composer={<Composer model={composer} />}
      counter={props.focus ? undefined : "64k of 200k · $0.41"}
    />
  )
}

function DesignLab() {
  const language = useLanguage()

  const chip = commentContextItem({
    type: "note",
    origin: "design",
    label: "Board: Hero, h1",
    icon: "select-element",
    subject: "an element of a Molly Design canvas",
    comment: "",
  })

  const composer = useLabComposer(language.t("quiet.design.placeholder"), "design", [{ ...chip, key: contextItemKey(chip) }])

  return <QuietSessionBody turns={designTurns} composer={<Composer model={composer} />} counter="64k of 200k · $0.41" />
}

export default {
  title: "Quiet/Shell",
  id: "quiet-shell",
  parameters: { layout: "fullscreen" },
}

export const Home = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame screen="home" topbar={{ type: "label", text: "molly" }} nav={homeNav}>
          <HomeLab />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// Where a session runs has no mockup (the fidelity suite does not measure these states): the start screen with the place
// chip, and a session in a worktree, with its branch in the top bar and its folder in the sidebar.
export const HomeWorktrees = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame screen="home" topbar={{ type: "label", text: "molly" }} nav={homeNav}>
          <HomeLab worktrees />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

const worktreeNav: QuietNav =
  sessionNav.type === "groups"
    ? {
        ...sessionNav,
        groups: sessionNav.groups.map((group, groupIndex) => ({
          ...group,
          sessions: group.sessions.map((row, index) => (groupIndex === 0 && index < 2 ? { ...row, place: index === 0 ? "fix-vpn" : "ssl-pinning" } : row)),
        })),
      }
    : sessionNav

export const SessionWorktree = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            place: { name: "fix-vpn", branch: "fix/vpn-timeout" },
            sandbox: true,
            checks: "pending",
            inspector: false,
          }}
          nav={worktreeNav}
        >
          <SessionLab focus={false} />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

const labProjects: ProjectsList = {
  projects: [
    {
      projectID: "prj_opencode",
      directory: LAB_DIRECTORY,
      settings: {
        additionalFolders: ["/Users/alex/work/acme-core", "/Users/alex/work/acme-proxy"],
        folderSettings: { "/Users/alex/work/acme-core": { worktree: true, branch: "main" } },
        worktree: true,
      },
    },
  ],
  defaults: { worktree: false },
  branchPrefix: "molly",
}

// The project part of the place popover, on made-up project settings. Not measured.
export const HomeProjects = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame screen="home" topbar={{ type: "label", text: "molly" }} nav={homeNav}>
          <HomeLab worktrees projectSettings />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

export const Session = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "pending",
            inspector: false,
          }}
          nav={sessionNav}
        >
          <SessionLab focus={false} />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// Images the person attached, in their bubbles: one beside the text, two on their own. The app renders the timeline inside
// session-ui's data provider, which reads stored images; these carry their bytes.
export const SessionImages = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <DataProvider directory={LAB_DIRECTORY} data={{ session: [], session_status: {}, session_diff: {} }}>
          <Frame
            screen="session"
            topbar={{
              type: "session",
              title: sessionTitle,
              project: sessionProject,
              sandbox: true,
              checks: "pending",
              inspector: false,
            }}
            nav={sessionNav}
          >
            <SessionLab focus={false} turns={imageTurns} />
          </Frame>
        </DataProvider>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// What the learner changed on its own, as the lines in the conversation: a fact, an improved skill, a changed support file,
// new skills (the last one belongs to a project, which the line does not say), a change already undone, one with nothing to
// undo, and one whose Undo failed. Undo answers in the page. Not measured.
const appliedChanges: readonly Learn.Applied[] = [
  { entry: "l1", ts: 1, kind: "fact", name: "The user releases from the main branch.", undoable: true, undone: false },
  { entry: "l2", ts: 2, kind: "patch", name: "release-notes", undoable: true, undone: false },
  {
    entry: "l3",
    ts: 3,
    kind: "file",
    name: "release-notes",
    file: "references/style.md",
    undoable: true,
    undone: false,
  },
  { entry: "l4", ts: 4, kind: "create", name: "android-netswitch-race", undoable: true, undone: false },
  { entry: "l5", ts: 5, kind: "create", name: "acme-kit-codegen", undoable: true, undone: false },
  { entry: "l6", ts: 6, kind: "create", name: "dart-format-on-save", undoable: true, undone: true },
  { entry: "l7", ts: 7, kind: "patch", name: "flutter-test-first", undoable: false, undone: false },
  { entry: "l8", ts: 8, kind: "fact", name: "Builds go through fvm.", undoable: true, undone: false },
]

function LearnedLab() {
  const language = useLanguage()
  const [undone, setUndone] = createSignal<readonly string[]>([])

  const turns = createMemo((): QuietTurn[] => [
    { type: "user", id: "msg_learned", text: "Cut the release and write the notes." },
    {
      type: "assistant",
      id: "msg_learned_reply",
      blocks: [{ type: "text", segments: ["The release is tagged and the notes are in the changelog."] }],
    },
    ...learnedNotices({
      changes: appliedChanges.map((change) => (undone().includes(change.entry) ? { ...change, undone: true } : change)),
      failed: "l8",
      // SAFETY: `learnedNotices` asks only for the four `quiet.learned.*` keys of its own table, which the dictionary has.
      t: (key) => language.t(key as Parameters<typeof language.t>[0]),
      undo: (entry) => {
        if (entry !== "l8") setUndone((list) => [...list, entry])
      },
      open: () => {},
    }).map(
      (notice): QuietTurn => ({
        type: "assistant",
        id: notice.id,
        blocks: [{ type: "learned", id: notice.id, notice }],
      }),
    ),
  ])

  return <SessionLab focus={false} turns={turns()} />
}

export const SessionLearned = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "pending",
            inspector: false,
          }}
          nav={sessionNav}
        >
          <LearnedLab />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// The session screen with sub-sessions nested in the sidebar. Photographed (quiet-fidelity/shots.mjs), not measured.
export const Subsessions = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "pending",
            inspector: false,
          }}
          nav={subsessionsNav}
        >
          <SessionLab focus={false} />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

export const RepliesMarkdown = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "passed",
            inspector: false,
          }}
          nav={sessionNav}
        >
          <SessionLab focus={false} turns={markdownTurns} />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// The reply of RepliesMarkdown as it streams. The page reads `window.__quietStream`: set it to a step and the text grows
// to that chunk, the way deltas arrive (the fidelity suite steps through it, cut in a fence and in a link).
function StreamLab() {
  const language = useLanguage()
  const composer = useLabComposer(language.t("quiet.session.placeholder"))
  const [step, setStep] = createSignal(0)
  const turns = createMemo(() => markdownStreamTurns(step()))

  // SAFETY: a Lab-only hook on the window, read by the fidelity suite.
  Object.assign(window, { __quietStream: setStep, __quietStreamLength: markdownStream.length })

  return <QuietSessionBody turns={turns()} composer={<Composer model={composer} />} />
}

export const RepliesStreaming = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "pending",
            inspector: false,
          }}
          nav={sessionNav}
        >
          <StreamLab />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// The live turn, one moment at a time. The page reads `window.__quietLive`: set it to a phase ("thinking", "step", "open",
// "tail", "done", "failed") to show that moment; the screenshots of the live turn step through them.
function LiveLab() {
  const language = useLanguage()
  const composer = useLabComposer(language.t("quiet.session.working"))
  const [phase, setPhase] = createSignal<LivePhase>("tail")
  const [open, setOpen] = createSignal(false)
  const startedAt = Date.now() - 12_000
  const shown = (): LivePhase => (phase() === "tail" && open() ? "open" : phase())

  // SAFETY: a Lab-only hook on the window, read by the screenshots.
  Object.assign(window, { __quietLive: setPhase })

  return (
    <QuietSessionBody
      turns={liveTurns(shown(), startedAt, () => setOpen(!open()))}
      phase={livePhase(shown())}
      working={phase() !== "done" && phase() !== "failed"}
      composer={<Composer model={composer} />}
    />
  )
}

export const LiveTurn = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "pending",
            inspector: false,
          }}
          nav={sessionNav}
        >
          <LiveLab />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

export const Inspector = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="focus"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "passed",
            inspector: true,
          }}
          nav={sessionNav}
          aside={<QuietInspector model={inspector} label="Session inspector" />}
        >
          <SessionLab focus />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// Linked repos have no mockup, so the fidelity suite does not measure this state: the Inspector fixture plus a header
// chip with its popover and a Repos section, one repo needing attention.
const linkedRepos: readonly QuietRepo[] = [
  { name: "acme-kit", role: "client", branch: "main", path: "/Users/me/dev/acme-kit" },
  { name: "acme-core", role: "core", branch: "dev", path: "/Users/me/dev/acme-core" },
  { name: "acme-app", role: "crm", path: "/Users/me/dev/acme-app", note: "Folder not found" },
]

export const LinkedRepos = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="focus"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "passed",
            inspector: true,
            status: (
              <QuietReposChip
                model={{
                  label: "+3 repos",
                  title: "Linked repos",
                  hint: "Agents read and search these. Edits ask you first. Manage with /link and /unlink.",
                  attention: true,
                  items: linkedRepos,
                }}
              />
            ),
          }}
          nav={sessionNav}
          aside={
            <QuietInspector
              model={{ ...inspector, repos: { title: "Repos", items: linkedRepos } }}
              label="Session inspector"
            />
          }
        >
          <SessionLab focus />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// The same state with the Link and Unlink controls the real app has on the desktop, and a refusal as the server words it.
const withUnlink: readonly QuietRepo[] = linkedRepos.map((repo) => ({
  ...repo,
  unlink: { label: "Unlink", description: `Unlink ${repo.name}`, onSelect() {} },
}))

export const LinkedReposControls = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="focus"
          topbar={{
            type: "session",
            title: sessionTitle,
            project: sessionProject,
            sandbox: true,
            checks: "passed",
            inspector: true,
            status: (
              <QuietReposChip
                model={{
                  label: "+3 repos",
                  title: "Linked repos",
                  hint: "Agents read and search these. Edits ask you first. Manage with /link and /unlink.",
                  attention: true,
                  items: withUnlink,
                  link: { label: "Link a repo", onSelect() {} },
                  error: 'Linked acme-core, but .molly/links.json also held entries you have not approved, so nothing in it is used yet. Check them with /link status, then run /link trust.',
                }}
              />
            ),
          }}
          nav={sessionNav}
          aside={
            <QuietInspector
              model={{ ...inspector, repos: { title: "Repos", items: withUnlink, link: { label: "Link a repo", onSelect() {} } } }}
              label="Session inspector"
            />
          }
        >
          <SessionLab focus />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

export const Design = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="focus"
          topbar={{
            type: "session",
            title: designTitle,
            project: designProject,
            sandbox: true,
            checks: "none",
            inspector: true,
          }}
          nav={sessionNav}
          split
          aside={
            <QuietDesignPanel model={designModel} stage={<DesignStage />} padded card />
          }
        >
          <DesignLab />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// Real message shapes (the session UI's own fixtures) through the same mappers the session screen uses.
function RealMessagesLab(props: {
  document: { messages: readonly SessionMessageInfo[] }
  permission?: boolean
  request?: PermissionRequest
}) {
  const language = useLanguage()
  const composer = useLabComposer(language.t("quiet.session.placeholder"))
  const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set())

  const t = (key: QuietTurnKey, params?: Record<string, string | number>) => {
    const count = params?.count

    if (!COUNTED_KEYS.has(key)) return language.t(key, params)

    // SAFETY: `COUNTED_KEYS` lists only keys that have plural forms in the dictionaries.
    return language.plural(key as Parameters<typeof language.plural>[0], Predicate.isNumber(count) ? count : 0, params)
  }

  // SAFETY: `quietApproval` passes only literal dictionary keys (`ui.permission.*`, `ui.approval.*`).
  const translate = (key: string, params?: Record<string, string | number>) =>
    language.t(key as Parameters<typeof language.t>[0], params)

  const turns = createMemo(() =>
    buildQuietTurns({
      messages: props.document.messages,
      expanded: open(),
      onToggle: (id) => setOpen((current) => new Set(current.has(id) ? [...current].filter((x) => x !== id) : [...current, id])),
      tail: props.permission
        ? [
            {
              type: "approval",
              model: quietApproval({
                // SAFETY: the session UI's fixture request carries every field of the request that the card reads.
                request: props.request ?? (activePermissionRequest as PermissionRequest),
                t: translate,
                decide() {},
                // A settings card's Apply writes nothing here.
                applySettings: async () => undefined,
              }),
            },
          ]
        : [],
      working: false,
      t,
    }),
  )

  return <QuietSessionBody turns={turns()} composer={<Composer model={composer} />} />
}

export const RealEditAndTest = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{ type: "session", title: "Update active Session status", project: "opencode", sandbox: false, checks: "none", inspector: false }}
          nav={sessionNav}
        >
          <RealMessagesLab document={editThenTestDocument} />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// The spend cap card of the routing plugin: the same card as a command, with a meter before its title and not the
// terminal prompt.
export const RealSpendCap = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{ type: "session", title: "Cap check", project: "opencode", sandbox: false, checks: "none", inspector: false }}
          nav={sessionNav}
        >
          <RealMessagesLab
            document={permissionPendingDocument}
            permission
            // SAFETY: the fixture carries every field of the request that the card reads; the rest does not affect it.
            request={
              {
                ...activePermissionRequest,
                action: "molly.routing.cap",
                resources: ["session"],
                metadata: { routing: { type: "cap", scope: "session", text: "$1.50 of $1.20" } },
              } as PermissionRequest
            }
          />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

// A change to Molly's own settings that the agent proposed with `molly_settings`: a new MCP server, its command and the
// values that are not secrets, and the secret field the person fills; and an edit of a role, as a diff.
const settingsRequest = (settings: NonNullable<PermissionRequest["metadata"]>[string], resource: string) =>
  // SAFETY: the fixture carries every field of the request that the card reads; the rest does not affect it.
  ({ ...activePermissionRequest, action: "molly.settings", resources: [resource], metadata: { settings } }) as PermissionRequest

const settingsServer = settingsRequest(
  {
    change: "mcp_save",
    subject: "docs",
    creates: true,
    server: {
      transport: "stdio",
      target: "npx -y @acme/docs-mcp --region eu",
      values: [{ name: "DOCS_REGION", value: "eu" }],
      fields: [{ name: "DOCS_API_TOKEN", kind: "env", keep: false }],
    },
    id: "lab-proposal-1",
    hash: "0".repeat(64),
  },
  "mcp_save:docs",
)

const settingsRole = settingsRequest(
  {
    change: "agent_save",
    subject: "link-checker",
    creates: false,
    before: "---\ndescription: Checks the links in the docs.\n---\nOpen every link in docs/ and list the broken ones.\n",
    after:
      "---\ndescription: Checks the links in the docs and the README.\n---\nOpen every link in docs/ and in README.md and list the broken ones,\nwith the file and the line of each.\n",
    id: "lab-proposal-2",
    hash: "0".repeat(64),
  },
  "agent_save:link-checker",
)

const settingsStory = (request: PermissionRequest) => ({
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{ type: "session", title: "Set up the docs server", project: "opencode", sandbox: false, checks: "none", inspector: false }}
          nav={sessionNav}
        >
          <RealMessagesLab document={permissionPendingDocument} permission request={request} />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
})

export const RealSettingsServer = settingsStory(settingsServer)

export const RealSettingsRole = settingsStory(settingsRole)

export const RealPermission = {
  render: () => (
    <DialogLabRuntime>
      <LocationProvider directory={LAB_DIRECTORY}>
        <Frame
          screen="session"
          topbar={{ type: "session", title: "Update active Session status", project: "opencode", sandbox: false, checks: "none", inspector: false }}
          nav={sessionNav}
        >
          <RealMessagesLab document={permissionPendingDocument} permission />
        </Frame>
      </LocationProvider>
    </DialogLabRuntime>
  ),
}

export const Kanban = {
  render: () => (
    <Frame screen="board" topbar={{ type: "title", text: "Kanban" }} nav={sessionNav} places={{ active: "kanban", waiting: 0 }}>
      <QuietBoard model={board} />
    </Frame>
  ),
}

export const Automations = {
  render: () => (
    <Frame
      screen="automations"
      topbar={{ type: "title", text: "Automations", action: { label: "New automation", onSelect() {} } }}
      nav={automationsNav}
      aside={<QuietInbox model={inbox} />}
    >
      <QuietAutomations model={automations} status={{ type: "ready" }} />
    </Frame>
  ),
}

// The panel with its way to the Inbox screen. Its own story: the fidelity suite measures `Automations` against the artboard.
export const AutomationsInboxLink = {
  render: () => (
    <Frame
      screen="automations"
      topbar={{ type: "title", text: "Automations", action: { label: "New automation", onSelect() {} } }}
      nav={automationsNav}
      aside={<QuietInbox model={inbox} onOpenInbox={() => {}} />}
    >
      <QuietAutomations model={automations} status={{ type: "ready" }} />
    </Frame>
  ),
}

const noAutomations = { ...automations, active: 0, paused: 0, next: undefined, rows: [], columns: [] }

const loadError = (retry: () => void, busy = false) => ({
  detail: "ConnectionRefused: http://127.0.0.1:47474/api/experimental/automation",
  retry: { onSelect: retry, busy },
})

function AutomationsStates(props: { status: AutomationsStatus; model?: AutomationsModel }) {
  return (
    <Frame
      screen="automations"
      topbar={{ type: "title", text: "Automations", action: { label: "New automation", onSelect() {} } }}
      nav={automationsNav}
      aside={<QuietInbox model={inbox} />}
    >
      <QuietAutomations model={props.model ?? noAutomations} status={props.status} />
    </Frame>
  )
}

export const AutomationsLoading = { render: () => <AutomationsStates status={{ type: "loading" }} /> }

export const AutomationsOffline = { render: () => <AutomationsStates status={{ type: "offline" }} /> }

export const AutomationsEmpty = { render: () => <AutomationsStates status={{ type: "ready" }} /> }

// The list failed: Try again shows the loading line, then the list, the way the screen does once the server answers.
export const AutomationsError = {
  render: () => {
    const [status, setStatus] = createSignal<AutomationsStatus>({ type: "error", failure: loadError(retry) })

    function retry() {
      setStatus({ type: "loading" })
      setTimeout(() => setStatus({ type: "ready" }), 400)
    }

    return <AutomationsStates status={status()} model={status().type === "ready" ? automations : undefined} />
  },
}

// A refresh that fails while rows are on screen keeps them and adds the notice.
export const AutomationsStale = {
  render: () => <AutomationsStates status={{ type: "ready", failure: loadError(() => {}) }} model={automations} />,
}

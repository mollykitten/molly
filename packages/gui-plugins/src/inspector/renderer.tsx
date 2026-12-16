import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { debounce } from "@solid-primitives/scheduled"
import { Learn } from "@molly/plugin-learn/rpc"
import { Sandbox } from "@molly/plugin-sandbox/rpc"
import { Team } from "@molly/plugin-team/rpc"
import { Subsessions } from "@molly/plugin-team/sessions/rpc"
import { Links } from "@opencode/schema/molly-links"
import { MollyProjects } from "@opencode/schema/molly-projects"
import { MollyPreview } from "@opencode/schema/molly-preview"
import { Browser } from "@opencode/plugin/gui/browser"
import {
  Command,
  createKeyed,
  createLatest,
  Panel,
  Slot,
  Style,
  type MountedSession,
  type Plugin,
  type SessionScreen,
} from "@opencode/plugin/gui"
import { Changes } from "@opencode/plugin/gui/review"
import type { ApprovalDecision, ApprovalRequest } from "@opencode/ui/approval-card"
import styles from "./inspector.css?inline"
import { sampleChrome } from "./mock"
import type { FolderRow, RepoRow, SessionChrome, TeamRow } from "./model"
import { judgeStatus } from "./judge"
import { onPermissionMode, type PermissionMode } from "./permission-event"
import { learnChrome } from "./learn"
import { teamRows } from "./team"
import { QuietReposChip, commandError, linkCommand, quietLinkedSection, quietReposModel, quietServersSection, unlinkCommand, type LinkCommand, type QuietLinksInput } from "./quiet"
import { quietInspectorModel } from "./quiet/map"
import { QuietInspector } from "./quiet/view"
import { HeaderStatus } from "./view"
import type definition from "./index"

/** Folds a burst of team events into one re-read. */
const REFRESH_MS = 250

/** How often the header asks the sandbox plugin again: its mode lives in a file the plugin re-reads on every command. */
const SANDBOX_POLL_MS = 15_000

/** The Team tab of the team plugin: the Details link of the section opens it. */
const TEAM_TAB = "team:main"

/** The session's project by its name, or by its folder's when it has none. */
const projectName = (project: MountedSession["project"]) =>
  project ? project.name || project.worktree.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || project.worktree : undefined

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const changes = ctx.use(Changes)
  const browser = ctx.use(Browser)

  // The team plugin reports when a role starts, ends or spends; the section re-reads for the session on screen.
  const [teamChanges, setTeamChanges] = createSignal(0)
  const refresh = debounce(() => setTeamChanges((count) => count + 1), REFRESH_MS)
  onCleanup(() => refresh.clear())

  // The learner reports a proposal, a decision or a command; the learned parts re-read.
  const [learnChanges, setLearnChanges] = createSignal(0)
  const refreshLearn = debounce(() => setLearnChanges((count) => count + 1), REFRESH_MS)
  onCleanup(() => refreshLearn.clear())

  // Links are added and removed by `/link` and `/unlink`, or by hand in the project file; the repos re-read.
  const [linkChanges, setLinkChanges] = createSignal(0)
  const refreshLinks = debounce(() => setLinkChanges((count) => count + 1), REFRESH_MS)
  onCleanup(() => refreshLinks.clear())

  // The sub-sessions plugin reports when a session starts, answers or ends one; the Linked sessions section re-reads.
  const [linkedChanges, setLinkedChanges] = createSignal(0)
  const refreshLinked = debounce(() => setLinkedChanges((count) => count + 1), REFRESH_MS)
  onCleanup(() => refreshLinked.clear())

  // The preview plugin reports when a launch file is approved or a server starts, answers or ends; the Servers section re-reads.
  const [serverChanges, setServerChanges] = createSignal(0)
  const refreshServers = debounce(() => setServerChanges((count) => count + 1), REFRESH_MS)
  onCleanup(() => refreshServers.clear())

  // Sessions seen with sub-sessions in this window: one whose children are all gone says so, any other has no section.
  const hadChildren = new Set<string>()

  createKeyed(
    () => ctx.sessions.current()?.server,
    (server) => {
      const stopLinked = server.client.rpc(Subsessions.Definition).events.on("changed", () => refreshLinked())

      const stopTeam = server.client.rpc(Team.Definition).events.on("changed", (event) => {
        if (event.data.sessionID === ctx.sessions.current()?.id) refresh()
      })

      const stopLearn = server.client.rpc(Learn.Definition).events.on("changed", () => refreshLearn())

      const stopLinks = server.client.rpc(Links.Definition).events.on("changed", () => refreshLinks())

      const preview = server.client.rpc(MollyPreview.Definition)
      const stopServers = preview.events.on("changed", () => refreshServers())

      // A server of the session on screen that starts answering opens in that session's browser pane, as the person would
      // do by hand. Where there is no pane, or the session is on another screen, the Open button in the section stays.
      const stopReady = preview.events.on("ready", (event) => {
        const session = ctx.sessions.current()

        if (!session || session.id !== event.data.session) return

        const pane = browser()

        if (pane.status === "active" && pane.value.canOpen(session)) pane.value.open(session, event.data.url)
      })

      onCleanup(() => {
        stopServers()
        stopReady()
        stopLinked()
        stopTeam()
        stopLearn()
        stopLinks()
      })
    },
  )

  /** The real Team data of a session, read from the team plugin's RPC; empty while loading or when it fails. */
  const useTeam = (session: () => MountedSession) => {
    const state = createLatest(
      () => ({ server: session().server, directory: session().directory, sessionID: session().id, changes: teamChanges() }),
      (key, signal) =>
        key.server.client
          .rpc(Team.Definition)
          .state({ sessionID: key.sessionID }, { location: { directory: key.directory }, signal })
          .then((value) => ({ sessionID: key.sessionID, value })),
    )

    // A failed read, or the last answer for another session, is no answer: nothing is shown rather than something stale.
    return createMemo(() => {
      const latest = state.latest

      return latest && !state.error && latest.sessionID === session().id ? teamRows(latest.value) : []
    })
  }

  /** What the learner knows about a session: its pending candidates and today's changes; empty while loading or when the plugin is off. */
  const useLearn = (session: () => MountedSession) => {
    const state = createLatest(
      () => ({ server: session().server, directory: session().directory, sessionID: session().id, changes: learnChanges() }),
      (key, signal) =>
        key.server.client
          .rpc(Learn.Definition)
          .state({ sessionID: key.sessionID }, { location: { directory: key.directory }, signal })
          .then((value) => ({ sessionID: key.sessionID, value })),
    )

    return createMemo(() => {
      const latest = state.latest

      return latest && !state.error && latest.sessionID === session().id ? learnChrome(latest.value, (key, params) => ctx.t(key, params)) : undefined
    })
  }

  /** The repos linked to a session, from the server's links plugin; empty while loading, when it fails, or when nothing is linked. */
  const useRepos = (session: () => MountedSession) => {
    const state = createLatest(
      () => ({ server: session().server, directory: session().directory, sessionID: session().id, changes: linkChanges() }),
      (key, signal) =>
        key.server.client
          .rpc(Links.Definition)
          .state({ sessionID: key.sessionID }, { location: { directory: key.directory }, signal })
          .then((value) => ({ sessionID: key.sessionID, value })),
    )

    return createMemo((): readonly RepoRow[] => {
      const latest = state.latest

      return latest && !state.error && latest.sessionID === session().id ? latest.value.repos : []
    })
  }

  /** The sessions linked to a session, from the sub-sessions plugin; nothing while loading, when it fails, or when the plugin is off. */
  const useLinked = (session: () => MountedSession) => {
    const state = createLatest(
      () => ({ server: session().server, directory: session().directory, sessionID: session().id, changes: linkedChanges() }),
      (key, signal) =>
        key.server.client
          .rpc(Subsessions.Definition)
          .linked({ sessionID: key.sessionID }, { location: { directory: key.directory }, signal })
          .then((value) => ({ sessionID: key.sessionID, value })),
    )

    // The mode of a session that shares its parent's folders decides what the section says of them, and the user can change it.
    const [modeTick, setModeTick] = createSignal(0)

    onCleanup(
      onPermissionMode((detail) => {
        if (detail.sessionID === session().id) setModeTick((count) => count + 1)
      }),
    )

    const mode = createLatest(
      () => ({ server: session().server, directory: session().directory, sessionID: session().id, changes: linkedChanges(), tick: modeTick() }),
      (key, signal) =>
        key.server.client
          .rpc(Sandbox.Definition)
          .status({ sessionID: key.sessionID }, { location: { directory: key.directory }, signal })
          .then((value) => ({ sessionID: key.sessionID, mode: value.permissionMode })),
    )

    return createMemo(() => {
      const latest = state.latest

      if (!latest || state.error || latest.sessionID !== session().id) return undefined

      const permission = mode.latest && !mode.error && mode.latest.sessionID === session().id ? mode.latest.mode : undefined
      const mark = `${session().server.id}\n${latest.sessionID}`

      if (latest.value.children.length > 0) hadChildren.add(mark)

      return quietLinkedSection({
        t: ctx.t,
        family: latest.value,
        hadChildren: hadChildren.has(mark),
        permission,
        project: projectName(session().project),
        onOpen: (id) => ctx.tabs.open({ server: session().server.id, id }, { focus: true }),
      })
    })
  }

  /** The launch files of the project and the servers that run; nothing while loading, when it fails, or when the plugin is off. */
  const useServers = (session: () => MountedSession) => {
    const state = createLatest(
      () => ({ server: session().server, directory: session().directory, sessionID: session().id, changes: serverChanges() }),
      (key, signal) =>
        key.server.client
          .rpc(MollyPreview.Definition)
          .state({}, { location: { directory: key.directory }, signal })
          .then((value) => ({ sessionID: key.sessionID, value })),
    )

    const approve = (hash: string) =>
      void session()
        .server.client.rpc(MollyPreview.Definition)
        .approve({ hash }, { location: { directory: session().directory } })
        .then(refreshServers, refreshServers)

    const stop = (id: string) =>
      void session()
        .server.client.rpc(MollyPreview.Definition)
        .stop({ id }, { location: { directory: session().directory } })
        .then(refreshServers, refreshServers)

    /**
     * The pane opens `http://localhost:<port>` where the server is (it browses through the server's network when the server
     * is on another machine). The system browser does not: `localhost` there is this machine, which is the server only when
     * the server is local. So for a remote server without a pane there is no Open button at all.
     */
    const reachable = () => {
      const pane = browser()

      return (pane.status === "active" && pane.value.canOpen(session())) || session().server.local
    }

    const open = (url: string) => {
      const pane = browser()

      if (pane.status === "active" && pane.value.canOpen(session())) return pane.value.open(session(), url)

      if (session().server.local) ctx.system.openExternal(url)
    }

    return createMemo(() => {
      const latest = state.latest

      if (!latest || state.error || latest.sessionID !== session().id) return undefined

      return quietServersSection({
        t: ctx.t,
        state: latest.value,
        onApprove: approve,
        onOpen: reachable() ? open : undefined,
        onStop: stop,
      })
    })
  }

  /**
   * The buttons of the Repos views. They run `/link` and `/unlink` through the session's command endpoint, as the composer
   * does: the links plugin lets only the user reach that, and the approval (`/link trust`) stays a command the user types.
   * The list updates on the plugin's `changed` event; a refusal is kept as the server worded it until the next try.
   */
  const useLinks = (session: () => MountedSession): QuietLinksInput => {
    const [busy, setBusy] = createSignal(false)
    const [error, setError] = createSignal<string>()

    // `target` is the session the click was made in: the folder dialog stays open while the window moves on.
    const send = async (command: LinkCommand, target = session()) => {
      if (!command.ok) {
        setError(ctx.t(command.error === "quote" ? "repos.error.quote" : "repos.error.failed"))

        return
      }

      try {
        await target.server.client.session.command({ sessionID: target.id, name: command.name, text: command.text })
      } catch (cause) {
        setError(commandError(cause) ?? ctx.t("repos.error.failed"))
      }
    }

    // One command at a time; the flag also covers the folder dialog, so a second click cannot open a second one.
    const run = async (work: () => Promise<void>) => {
      if (busy()) return

      // A disabled button drops focus, which would close the popover the buttons sit in: the focus goes back after.
      const origin = document.activeElement instanceof HTMLElement ? document.activeElement : undefined

      setError(undefined)
      setBusy(true)

      try {
        await work()
      } finally {
        setBusy(false)

        if (origin?.isConnected) origin.focus()

        // The plugin reports a change by itself; reading again also covers a missed event and a refused command.
        refreshLinks()
      }
    }

    const pick = async () => {
      const target = session()
      const desktop = ctx.desktop

      if (!desktop) return

      const picked = await desktop.pick({ directory: true, title: ctx.t("repos.link.pick") }).catch((cause: unknown) => {
        setError(commandError(cause) ?? ctx.t("repos.error.failed"))
      })

      // Cancelling the dialog is an empty answer, not an error.
      const folder = picked?.[0]

      if (folder !== undefined) await send(linkCommand(folder), target)
    }

    return {
      get busy() {
        return busy()
      },
      get error() {
        return error()
      },
      get onLink() {
        return ctx.desktop ? () => void run(pick) : undefined
      },
      onUnlink: (repo) => void run(() => send(unlinkCommand(repo))),
    }
  }

  ctx.add(Style, styles)

  const review = createMemo(() => {
    const live = changes()

    return live.status === "active" ? live.value : undefined
  })

  // The sample state is for development builds only, behind a stored switch.
  const mock = () => import.meta.env.DEV && ctx.stores.dev.value.mock

  // The sample state is for development builds; everything else comes from the real backends. What has no backend
  // yet (the judge, the sandbox, the plan, the context meter) stays absent and its section is left out.
  /** The folders of a session that got extra folders from its project's settings, with the branch checked out in each. */
  const useFolders = (session: () => MountedSession) => {
    const state = createLatest(
      () => ({ server: session().server, directory: session().directory, sessionID: session().id }),
      async (key, signal) => {
        // SAFETY: a failed read means no folders; the empty array only fixes the element type.
        const bound = await key.server.client
          .rpc(MollyProjects.Definition)
          .folders({ sessionID: key.sessionID }, { location: { directory: key.directory }, signal })
          .then((value) => value.folders)
          .catch(() => [] as readonly string[])

        if (bound.length === 0) {
          // SAFETY: an empty list; the cast only fixes the element type.
          return { sessionID: key.sessionID, rows: [] as readonly FolderRow[] }
        }

        const row = async (path: string, main: boolean): Promise<FolderRow> => ({
          path,
          main,
          name: path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || path,
          branch: await key.server.client.vcs
            .get({ location: { directory: path } }, { signal })
            .then((value) => value.data.branch.current)
            .catch(() => undefined),
        })

        return {
          sessionID: key.sessionID,
          rows: await Promise.all([row(key.directory, true), ...bound.map((path) => row(path, false))]),
        }
      },
    )

    return createMemo((): readonly FolderRow[] => {
      const latest = state.latest

      return latest && !state.error && latest.sessionID === session().id ? latest.rows : []
    })
  }

  const chrome = (team: readonly TeamRow[], learn?: ReturnType<typeof learnChrome>, repos: readonly RepoRow[] = [], folders: readonly FolderRow[] = []): SessionChrome => {
    if (mock()) return sampleChrome

    const real: { -readonly [Key in keyof SessionChrome]: SessionChrome[Key] } = {}

    if (team.length > 0) real.team = team

    if (repos.length > 0) real.repos = repos

    if (folders.length > 0) real.folders = folders

    if (learn?.waiting.length) real.waiting = learn.waiting

    if (learn?.learned?.length) real.learned = learn.learned

    return real
  }

  // A component of its own, so the reads below have a stable owner for as long as the panel shows the session.
  const Live = (props: { session: MountedSession; screen: SessionScreen }) => {
    // The Changes section lists what the review loaded. The review loads only for a view that asks, and a side region
    // restored open asks of nobody, so the inspector asks for as long as it is shown.
    createKeyed(review, (changes) => onCleanup(changes.watch(props.screen, "tree")))

    const team = useTeam(() => props.session)
    const learn = useLearn(() => props.session)
    const repos = useRepos(() => props.session)
    const linked = useLinked(() => props.session)
    const servers = useServers(() => props.session)
    const folders = useFolders(() => props.session)
    const links = useLinks(() => props.session)

    // A refusal (a locked skill, a candidate that changed) leaves the card where it is; the server already says why.
    const decide = (request: ApprovalRequest, decision: ApprovalDecision) => {
      // The sample cards are not candidates; a click on one decides nothing.
      const id = !mock() && request.type === "learn" ? request.ref : undefined

      if (!id) return

      const approve = decision === "remember"

      if (!approve && decision !== "forget") return

      void props.session.server.client
        .rpc(Learn.Definition)
        .decide({ id, decision: approve ? "approve" : "reject" }, { location: { directory: props.session.directory } })
        .then(refreshLearn, refreshLearn)
    }

    const undo = (entry: string) =>
      void props.session.server.client
        .rpc(Learn.Definition)
        .undo({ entry }, { location: { directory: props.session.directory } })
        .then(refreshLearn, refreshLearn)

    const changes = () => review()?.diffs(props.session) ?? []
    const onFullDiff = () => review()?.open(props.session)
    const onTeamDetails = () => ctx.layout.open(TEAM_TAB, props.session, { tab: "select" })

    return (
      <QuietInspector
        label={ctx.t("title")}
        model={quietInspectorModel({
          t: ctx.t,
          chrome: chrome(team(), learn(), repos(), folders()),
          // The sample state has no server behind it: its buttons would send real commands.
          links: mock() ? undefined : links,
          changes: changes(),
          onFullDiff,
          onTeamDetails,
          onDecide: decide,
          onUndo: undo,
          linked: mock() ? undefined : linked(),
          servers: mock() ? undefined : servers(),
        })}
      />
    )
  }

  ctx.add(Command, () => ({
    id: "mock",
    title: ctx.t("command.mock"),
    description: ctx.t("command.mock.description"),
    enabled: import.meta.env.DEV,
    run: () => ctx.stores.dev.update((draft) => void (draft.mock = !draft.mock)),
  }))

  // The sandbox plugin's resolved mode for this session's agent. Absent while loading, or when the plugin is not loaded.
  const Header = (props: { session: MountedSession }) => {
    const [tick, setTick] = createSignal(0)
    const timer = setInterval(() => setTick((count) => count + 1), SANDBOX_POLL_MS)
    onCleanup(() => clearInterval(timer))

    const sandbox = createLatest(
      () => ({ server: props.session.server, directory: props.session.directory, sessionID: props.session.id, tick: tick() }),
      (key, signal) =>
        key.server.client
          .rpc(Sandbox.Definition)
          .status({ sessionID: key.sessionID }, { location: { directory: key.directory }, signal })
          .then((value) => ({ sessionID: key.sessionID, value })),
    )

    // The composer announces a mode it has just set: the header shows it now, until a read that began after it answers (the
    // announcement remembers the answer it replaced, and the next answer is another object).
    const [announced, setAnnounced] = createSignal<{ sessionID: string; mode: PermissionMode; replaced: unknown }>()

    onCleanup(
      onPermissionMode((detail) => {
        if (detail.sessionID !== props.session.id) return
        setAnnounced({ ...detail, replaced: sandbox.latest })
        setTick((count) => count + 1)
      }),
    )

    const header = createMemo(
      (): SessionChrome => {
        if (mock()) return sampleChrome

        const real: { -readonly [Key in keyof SessionChrome]: SessionChrome[Key] } = {}
        const latest = sandbox.latest

        // A failed read, or an answer for another session, shows nothing: an indicator of safety must not go stale.
        if (latest && !sandbox.error && latest.sessionID === props.session.id) {
          real.sandbox = latest.value.mode === "off" ? "off" : "on"
          const said = announced()

          real.permission =
            said && said.sessionID === latest.sessionID && said.replaced === latest ? said.mode : latest.value.permissionMode
        }

        const checks = judgeStatus(props.session.server.data.session.message.list(props.session.id))

        if (checks) real.checks = checks

        return real
      },
    )

    return (
      <Show when={header().sandbox || header().permission || header().checks}>
        <HeaderStatus t={ctx.t} chrome={header()} />
      </Show>
    )
  }

  ctx.add(Slot, {
    at: "session.header",
    order: 30,
    render: (input) => <Header session={input.session} />,
  })

  // "+2 repos" next to the other header marks; nothing at all while the project links nothing.
  const ReposHeader = (props: { session: MountedSession }) => {
    const repos = useRepos(() => props.session)
    const links = useLinks(() => props.session)
    const model = createMemo(() => quietReposModel({ t: ctx.t, repos: repos(), links }))

    return <Show when={model()}>{(value) => <QuietReposChip model={value()} />}</Show>
  }

  ctx.add(Slot, {
    at: "session.header",
    order: 40,
    render: (input) => <ReposHeader session={input.session} />,
  })

  const panel: Panel = {
    id: "main",
    region: "side",
    list: () => [
      {
        get title() {
          return ctx.t("title")
        },
        id: "inspector",
        pinned: true,
        // With no other tab open the inspector is the one shown, not an empty file pane.
        fallback: true,
        closable: false,
      },
    ],
    render: (props) => <Live session={props.session} screen={props.screen} />,
  }

  ctx.add(Panel, () => {
    const session = ctx.sessions.current()

    if (!session?.project) return

    return panel
  })
}

export default setup

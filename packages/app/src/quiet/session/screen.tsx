import { Predicate } from "effect"
import {
  createEffect,
  createMemo,
  createRenderEffect,
  createResource,
  createSignal,
  on,
  onCleanup,
  Show,
  type Accessor,
  type JSX,
} from "solid-js"
import { createStore } from "solid-js/store"
import type { MountedSession, SessionScreen } from "@opencode/plugin/gui"
import { displayName } from "@opencode/ui/project-avatar"
import { useDialog } from "@opencode/ui/context/dialog"
import { useNavigate } from "@solidjs/router"
import { Mono, showConfirm, Stack, Text } from "@molly/quiet-kit"
import { PluginSlot } from "@/runtime/plugin/render"
import { useLanguage } from "@/runtime/i18n/language"
import { useServers } from "@/runtime/server/registry"
import { useData, useServer } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { ServerSandboxNotice } from "@/quiet/sandbox-consent/server-notice"
import { createSessionInbox } from "@/shell/titlebar/inbox-model"
import { MollyProjects } from "@opencode/schema/molly-projects"
import { MollyExtensions } from "@opencode/schema/molly-extensions"
import { Sandbox } from "@molly/plugin-sandbox/rpc"
import { announcePermissionMode, onPermissionMode } from "@opencode/gui-plugins/inspector/permission-event"
import type { PermissionMode } from "@/composer/permission-mode"
import { sessionPlace } from "@/new-session/workspace/plan"
import { useTabs } from "@/shell/tabs/tabs"
import type { SessionModel } from "@/session/model"
import type { SessionTimelineInteraction } from "@/session/timeline/interaction"
import { quietApproval } from "../adapter/approval"
import { PLAN_APPROVE } from "@/session/requests/approval-request"
import { planModel, sessionPlan } from "../adapter/plan"
import { createSubsessionProposals } from "../adapter/proposals"
import { quietProposal } from "../adapter/proposals-map"
import { createLearnedChanges } from "../adapter/learned"
import { learnedNotices } from "../adapter/learned-map"
import { statusOf } from "../adapter/subsessions"
import { buildQuietTurns, buildTurnPhase, COUNTED_KEYS, type QuietTurnKey } from "../adapter/turns"
import { createShellOutputs } from "./outputs"
import { createReader } from "./reader"
import { messageElement } from "./jump"
import { rewindAsk, rewindBlocked, rewoundLines, undoneNotice } from "../adapter/rewind"
import { showToast } from "@/shell/notifications/toast"
import { GitHeader } from "../git/chip"
import { createdPrIn, wrapUpOf } from "../git/view"
import { usePlatform } from "@/runtime/platform/platform"
import { useQuietScreen, useQuietTopbar } from "../shell/layout"
import { QuietSessionBody, selectedQuote, type QuietQuote } from "./body"
import { createSessionFind, inFindScope } from "./find"
import { QuietFindBar } from "./find-bar"
import { useCommand } from "@/shell/commands/command"
import "./real.css"
import type { QuietBlock } from "./model"

/** Where the plan keeps its open state among the groups the reader has opened (a group is keyed by its first tool call). */
const PLAN_KEY = "plan"

/** How many times a pull request the agent opened is tried to be tied: a refusal that is for good would otherwise repeat on every update. */
const TRIES = 3

type Requests = {
  permissionRequest: () => Parameters<typeof quietApproval>[0]["request"] | undefined
  permissionResponding: () => boolean
  decide: (response: "once" | "always" | "reject", message?: string) => void
}

/**
 * The conversation of a session on real data, in the mockups' column: collapsed tool-call summaries, diff and shell
 * cards, the live permission request as an inline approval card, and the composer below. It publishes the top bar (title,
 * project, the header slot of the plugins, the inspector toggle) and the screen (the open inspector is the focus screen)
 * to the shell.
 */
export function QuietSessionPanel(props: {
  session: SessionModel
  view: Accessor<MountedSession>
  screen: SessionScreen
  requests: Requests
  /** What the session's page shares with its transcript: who is at the end, and paging older messages. */
  timeline: Pick<SessionTimelineInteraction, "follow" | "view">
  /** Rewinding the conversation to one of the person's messages, and the way back while that rewind is staged. */
  rewind: { to: (messageID: string) => Promise<void>; undo: () => Promise<void>; busy: () => boolean }
  /** The composer region of the session, docks and all. */
  composer: JSX.Element
  /** Quoting text selected in a reply into that composer. */
  quote?: QuietQuote
  ready: Accessor<boolean>
  sideOpen: Accessor<boolean>
  toggleSide: () => void
}) {
  const language = useLanguage()
  const server = useServer()
  const servers = useServers()
  const tabs = useTabs()
  const session = props.session

  // A counted key picks its singular or plural form by the count: "read 1 file", "read 2 files".
  const t = (key: QuietTurnKey, params?: Record<string, string | number>) => {
    const count = params?.count

    if (!COUNTED_KEYS.has(key)) return language.t(key, params)

    // SAFETY: `COUNTED_KEYS` lists only keys that have plural forms in the dictionaries.
    return language.plural(key as Parameters<typeof language.plural>[0], Predicate.isNumber(count) ? count : 0, params)
  }

  // SAFETY: `quietApproval` passes only literal dictionary keys (`ui.permission.*`, `ui.approval.*`).
  const translate = (key: string, params?: Record<string, string | number>) =>
    language.t(key as Parameters<typeof language.t>[0], params)

  const [state, setState] = createStore<{ open: Record<string, boolean | undefined> }>({ open: {} })

  const expanded = createMemo(() => new Set(Object.entries(state.open).flatMap(([id, open]) => (open ? [id] : []))))

  const project = createMemo(() => {
    const info = session.data.info()

    return info ? server.ctx.projects.forSession(info) : undefined
  })

  // The sessions the brain suggested on its own wait under the last message until the user answers them.
  const proposals = createSubsessionProposals({
    sessionID: session.identity.sessionID,
    directory: session.workspace.directory,
    refreshOn: session.data.working,
    fallbackError: () => language.t("common.requestFailed"),
  })

  const proposalBlocks = createMemo<readonly QuietBlock[]>(() =>
    proposals.cards().map((card) => ({
      type: "proposal",
      model: quietProposal({ card, t: translate, start: proposals.start, dismiss: proposals.dismiss }),
    })),
  )

  // What the learner changed on its own because of this session, each with its Undo.
  const learned = createLearnedChanges({
    sessionID: session.identity.sessionID,
    directory: session.workspace.directory,
    refreshOn: session.data.working,
  })

  const navigate = useNavigate()

  const learnedLines = createMemo(() =>
    learnedNotices({
      changes: learned.changes(),
      failed: learned.failed(),
      t: translate,
      undo: learned.undo,
      open: () => navigate("/memory"),
    }),
  )

  // The worktree the session runs in, with the branch checked out there. Only this session's directory is read: the
  // branch of every worktree would boot each one on the server.
  const data = useData()

  const worktree = createMemo(() => {
    const info = session.data.info()
    const root = project()?.worktree

    return info
      ? { directory: info.location.directory, name: sessionPlace({ directory: info.location.directory, root }) }
      : undefined
  })

  // The branch is shown for every session (the header's git chip), so the session's own folder is read, and only that one.
  const directory = createMemo(() => worktree()?.directory)

  createEffect(() => {
    const current = directory()

    if (current) void data.location.vcs.sync({ directory: current }).catch(() => undefined)
  })

  const branch = createMemo(() => {
    const current = worktree()

    return current ? data.location.vcs.info({ directory: current.directory })?.branch.current : undefined
  })

  const place = createMemo(() => {
    const current = worktree()

    if (!current?.name) return undefined

    return { name: current.name, branch: data.location.vcs.info({ directory: current.directory })?.branch.current }
  })

  // The extra folders a session got from its project's settings (the server records them for the sandbox).
  const serverSDK = useServerSDK()

  const [bound] = createResource(
    () => {
      const info = session.data.info()

      return info ? { id: info.id, directory: info.location.directory } : undefined
    },
    (key) =>
      serverSDK.api
        .rpc(MollyProjects.Definition)
        .folders({ sessionID: key.id }, { location: { directory: key.directory } })
        .then((result) => result.folders)
        .catch((): readonly string[] => []),
  )

  // The plan card's approvals put the session in a mode through the sandbox plugin's RPC, as the picker does, and announce it
  // so the picker and the header's badge follow at once. A refusal throws: the card then answers nothing.
  const setMode = async (mode: PermissionMode) => {
    const sessionID = session.identity.sessionID()

    if (!sessionID) throw new Error("No session")

    const result = await serverSDK.api
      .rpc(Sandbox.Definition)
      .setPermissionMode({ sessionID, mode }, { location: { directory: session.workspace.directory() } })

    announcePermissionMode(sessionID, result.permissionMode)
  }

  // Apply on a settings card writes the change through the extensions RPC, the one Settings uses; the values the person
  // typed go from the card to this call and nowhere else. A refusal throws: the card then answers nothing.
  const applySettings = async (card: { id: string; hash: string }, values: Record<string, string>) => {
    await serverSDK.api
      .rpc(MollyExtensions.Definition)
      .settingsApply({ id: card.id, hash: card.hash, values }, { location: { directory: session.workspace.directory() } })
  }

  // The plan sits under the last message, first among the blocks that wait there: what the agent is doing comes before
  // what it asks of the user. A step that a sub-session does shows that session's live state.
  const inbox = createSessionInbox()

  const plan = createMemo(() =>
    planModel({
      plan: sessionPlan({
        messages: session.history.messages(),
        session: session.data.info(),
        boundary: session.data.revertMessageID(),
      }),
      open: !!state.open[PLAN_KEY],
      onToggle: () => setState("open", PLAN_KEY, (open) => !open),
      // A sub-session's state reads as it does in the sidebar.
      t: (key, params) =>
        language.t(
          // SAFETY: both prefixes are literal dictionary keys (`quiet.plan.*`, `quiet.subsessions.status.*`).
          (key.startsWith("child.")
            ? `quiet.subsessions.status.${key.slice("child.".length)}`
            : `quiet.plan.${key}`) as Parameters<typeof language.t>[0],
          params,
        ),
      childStatus: (sessionID) => {
        const entry = inbox.entries().find((item) => item.session.id === sessionID)

        return entry ? statusOf(entry.status) : undefined
      },
    }),
  )

  const planBlocks = createMemo<readonly QuietBlock[]>(() => {
    const model = plan()

    return model ? [{ type: "plan", model }] : []
  })

  // Git and pull requests: the header chip, the pull request an agent just opened, and the next-step box.
  const git = server.ctx.git
  const platform = usePlatform()
  const sessionID = () => session.identity.sessionID()
  const [mergeAsk, setMergeAsk] = createSignal(0)

  const gitHeader = (
    <GitHeader
      sessionID={sessionID() ?? ""}
      git={git}
      branch={branch}
      place={() => worktree()?.name}
      mergeRequest={mergeAsk}
      openExternal={(url) => platform.openExternal(url)}
    />
  )

  // A pull request the agent opened with `gh pr create` / `glab mr create` becomes the session's, when it is in the repository
  // the session's folder pushes to: a link in a command that is not that (or a repository of somebody else) is not. Asked once
  // per link; the person can unlink it.
  const tried = new Map<string, number>()

  createEffect(() => {
    const id = sessionID()
    const found = !session.data.working() ? createdPrIn(session.history.visibleMessages()) : undefined

    const onBranch = branch()

    // Never over a pull request the session has (the person's own link, or an earlier one), and only on a branch that is known:
    // the server also refuses a pull request from another branch.
    if (!id || !found || !onBranch || !git.loaded() || git.binding(id)) return
    const times = tried.get(found.url) ?? 0

    if (times >= TRIES) return
    tried.set(found.url, times + 1)

    void git
      .detect(id)
      .then(({ remote }) => {
        if (remote && remote.hostname === found.hostname && remote.repo.toLowerCase() === found.repo.toLowerCase()) return git.bind(id, found.url, onBranch)
      })
      // A look that failed (not signed in yet, the pull request not visible yet) may be tried again, a few times.
      .catch(() => undefined)
  })

  // The box of the agent's `wrap_up`. Its buttons are the person's: an app action runs the same thing the header's button
  // does (Merge only opens the confirmation), a reply goes back as their own message. An action that makes no sense for the
  // pull request as it is now is not offered.
  const wrapUp = createMemo<Extract<QuietBlock, { type: "wrapup" }> | undefined>(() => {
    const id = sessionID()

    if (!id || session.data.working()) return undefined
    const box = wrapUpOf(session.history.visibleMessages(), git.available(id))

    if (!box) return undefined

    return {
      type: "wrapup",
      model: {
        label: language.t("quiet.git.wrapup"),
        recap: box.recap,
        ask: box.ask,
        buttons: box.buttons.map((button) => {
          if (button.kind === "reply") return { label: button.label, onSelect: () => void git.reply(id, button.label).catch(() => undefined) }
          const action = button.action

          return {
            label: language.t(`quiet.git.action.${action}`),
            action,
            onSelect: () => (action === "merge" ? setMergeAsk((count) => count + 1) : void git.run(id, action).catch(() => undefined)),
          }
        }),
      },
    }
  })

  // Rewinding to one of the person's messages. The question says what comes back; "Rewind" runs it, and the machine behind
  // `props.rewind` stops a running turn, puts the files back, restores the text to the composer and offers the way back.
  const dialog = useDialog()
  const say = { t: language.t, plural: language.plural }

  const filesOf = (caption: string | undefined, files: readonly string[], more: string | undefined) =>
    files.length ? (
      <Stack gap={1} quiet="rewindFiles">
        {caption ? <Text size="small" tone="muted">{caption}</Text> : undefined}
        {files.map((file) => (
          <Mono clip>{file}</Mono>
        ))}
        {more ? <Mono tone="muted">{more}</Mono> : undefined}
      </Stack>
    ) : undefined

  // A sub-session that is done but left a task running in the background (a dev server, a watcher) keeps the rewind blocked
  // until it stops, and nothing else in the window stops it: the question lists the tasks and offers to stop them.
  const askStop = async (messageID: string, blocked: { sessionID: string; title?: string; background?: boolean }) => {
    const why = rewindBlocked({ title: blocked.title, background: blocked.background }, say)

    const jobs = blocked.background
      ? await serverSDK.api.experimental.job
          .list({ sessionID: blocked.sessionID, status: "running" })
          .then((list) => list.filter((job) => job.kind !== "subagent"))
          .catch(() => [])
      : []

    if (!why.stop || !jobs.length) return showToast({ title: why.title, description: why.description, duration: 10_000 })

    showConfirm(dialog, {
      title: why.title,
      description: why.description,
      confirmLabel: why.stop,
      cancelLabel: language.t("common.cancel"),
      quiet: "rewindStopBackground",
      confirmQuiet: "rewindStopBackgroundButton",
      children: filesOf(
        why.caption,
        jobs.map((job) => (job.kind === "shell" ? job.command : (job.title ?? job.kind))),
        undefined,
      ),
      onConfirm: async () => {
        const stopped = await Promise.all(jobs.map((job) => serverSDK.api.experimental.job.cancel({ id: job.id }).then(() => true, () => false)))

        if (stopped.includes(false)) showToast({ title: language.t("common.requestFailed") })
        else void askRewind(messageID)
      },
    })
  }

  const askRewind = async (messageID: string) => {
    const id = sessionID()

    if (!id) return

    // The server says which files go back and which stay, so the question and the line after the rewind give one count.
    const preview = await serverSDK.api.session.revert.preview({ sessionID: id, messageID }).catch(() => undefined)

    if (!preview) return showToast({ title: language.t("common.requestFailed") })

    // A sub-session of the same folder that is still writing would have its file overwritten: no question, only why.
    if (preview.blocked) return askStop(messageID, preview.blocked)

    const ask = rewindAsk(
      { files: preview.files, kept: preview.kept, edited: preview.edited, working: session.data.working() },
      say,
    )

    showConfirm(dialog, {
      title: ask.title,
      description: ask.description,
      confirmLabel: language.t("quiet.rewind.confirm"),
      cancelLabel: language.t("common.cancel"),
      quiet: "rewindConfirm",
      confirmQuiet: "rewindConfirmButton",
      children:
        ask.back.files.length || ask.stays.files.length || ask.edited.files.length ? (
          <Stack gap={3}>
            {filesOf(ask.back.caption, ask.back.files, ask.back.more)}
            {filesOf(ask.stays.caption, ask.stays.files, ask.stays.more)}
            {filesOf(ask.edited.caption, ask.edited.files, ask.edited.more)}
          </Stack>
        ) : undefined,
      onConfirm: () => props.rewind.to(messageID),
    })
  }

  // A child's conversation is its parent's to rewind, and a prompt that is not delivered yet has nothing to rewind to.
  const rewindOf = (messageID: string) => {
    const id = sessionID()

    if (!id || session.data.isChild() || data.session.input.has(id, messageID)) return undefined

    return () => askRewind(messageID)
  }

  // Undo leaves a file alone that the person changed after the rewind; the notice says which, since the Rewound line is gone.
  onCleanup(
    data.on("session.revert.cleared", (event) => {
      if (event.data.sessionID !== sessionID() || !event.data.kept?.length) return
      showToast({ ...undoneNotice(event.data.kept, say), duration: 10_000 })
    }),
  )

  // The line a staged rewind leaves where the rewound messages were. The server state decides, so it also shows a rewind
  // that came from elsewhere or from before a reload.
  const rewound = createMemo<Extract<QuietBlock, { type: "rewound" }> | undefined>(() => {
    const revert = session.data.info()?.revert

    if (!revert) return undefined

    return {
      type: "rewound",
      model: {
        title: language.t("quiet.rewound.title"),
        lines: rewoundLines(
          { files: revert.files?.length, kept: revert.kept?.length, edited: revert.edited?.length },
          say,
        ),
        undo: {
          label: language.t("quiet.rewound.undo"),
          busy: props.rewind.busy(),
          onSelect: () => void props.rewind.undo(),
        },
      },
    }
  })

  // The session's permission mode, read only while a subagent of it asks: the card then says why Bypass permissions did not
  // answer. A change made in this window is announced and read again.
  const [subagentMode, { refetch: refetchMode }] = createResource(
    () => {
      const request = props.requests.permissionRequest()
      const id = sessionID()

      return request && id && request.sessionID !== id ? { id, request: request.id, directory: session.workspace.directory() } : undefined
    },
    (key) =>
      serverSDK.api
        .rpc(Sandbox.Definition)
        .status({ sessionID: key.id }, { location: { directory: key.directory } })
        .then((status) => status.permissionMode)
        .catch(() => undefined),
  )

  onCleanup(
    onPermissionMode((detail) => {
      if (detail.sessionID === sessionID()) void refetchMode()
    }),
  )

  // Read only once loaded, so the card never suspends on it. The mode is the open session's, whichever request is read.
  const modeOfSession = () =>
    subagentMode.state === "ready" || subagentMode.state === "refreshing" ? subagentMode.latest : undefined

  const tail = createMemo<readonly QuietBlock[]>(() => {
    const staged = rewound()

    // Everything below the rewind is gone: nothing to approve, wait for or wrap up until the person sends the next message.
    if (staged) return [staged]

    const request = props.requests.permissionRequest()

    if (request) {
      const approval: QuietBlock = {
        type: "approval",
        model: quietApproval({
          request,
          t: translate,
          decide: props.requests.decide,
          setMode,
          applySettings,
          responding: props.requests.permissionResponding(),
          sessionID: sessionID(),
          agentOf: (id) => data.session.get(id)?.agent,
          mode: modeOfSession(),
        }),
      }

      // A plan waiting for approval comes first: it is what the agent asks now, and the task list below it is what it will do once
      // it is approved. Any other question comes after what the agent is doing.
      return request.action === PLAN_APPROVE
        ? [approval, ...planBlocks(), ...proposalBlocks()]
        : [...planBlocks(), ...proposalBlocks(), approval]
    }

    const last = session.history.visibleMessages().at(-1)

    if (!session.data.working() && last?.type === "assistant") {
      const box = wrapUp()

      // A turn that ends with a next-step box is the agent asking for the person's decision, so it does not also say it waits.
      return [...planBlocks(), ...proposalBlocks(), ...(box ? [box] : [{ type: "waiting" as const, label: language.t("quiet.reply.waiting") }])]
    }

    return [...planBlocks(), ...proposalBlocks()]
  })

  // A note names a session of this server, written by the plugin (only it sets the note's source), and the session page
  // loads it by id: the window need not hold it already, which the sidebar's list does not guarantee.
  const openSession = (sessionID: string) => () => tabs.select(tabs.addSessionTab({ server: server.key, sessionId: sessionID }))

  // What the running commands print: the server streams no output for them, so the screen follows each running shell.
  const outputs = createShellOutputs({
    messages: () => session.history.visibleMessages(),
    working: session.data.working,
    directory: () => session.workspace.directory(),
    load: (input) => serverSDK.api.shell.output(input),
  })

  const turns = createMemo(() =>
    buildQuietTurns({
      messages: session.history.visibleMessages(),
      learned: learnedLines(),
      expanded: expanded(),
      onToggle: (id) => setState("open", id, (open) => !open),
      outputs: outputs(),
      directory: session.workspace.directory(),
      tail: tail(),
      buttonMark: language.t("quiet.git.reply.mark"),
      rewind: { label: language.t("quiet.rewind.action"), of: rewindOf },
      openLink: (href) => platform.openExternal(href),
      working: session.data.working(),
      sessions: {
        label: language.t("quiet.subsessions.fromSession"),
        openLabel: language.t("quiet.subsessions.open"),
        open: openSession,
      },
      t,
    }),
  )

  // What a screen reader hears of the turn: working, writing the reply, then how it ended. Nothing of it is on screen.
  const phase = createMemo(() =>
    buildTurnPhase({
      messages: session.history.visibleMessages(),
      expanded: expanded(),
      onToggle: () => {},
      outputs: outputs(),
      directory: session.workspace.directory(),
      working: session.data.working(),
      t,
    }),
  )

  useQuietScreen(() => (props.sideOpen() ? "focus" : "session"))

  useQuietTopbar(() => ({
    type: "session",
    title: session.data.info()?.title?.trim() || "",
    project: project() ? [displayName(project()!), servers.tag(server.conn)].filter(Boolean).join(" · ") : "",
    place: place(),
    git: gitHeader,
    folders: bound.latest?.length
      ? { count: bound.latest.length, names: bound.latest.map((path) => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1)).join(", ") }
      : undefined,
    sandbox: false,
    checks: "none",
    inspector: props.sideOpen(),
    status: (
      <PluginSlot
        at="session.header"
        input={{ session: props.view(), screen: props.screen, active: true, compact: false }}
      />
    ),
    onInspector: props.toggleSide,
  }))

  // Find in the session: the text on screen, marked, with the history loaded for it. The bar sits over the conversation.
  const find = createSessionFind({
    id: sessionID,
    more: (id) => data.session.message.more(id),
    loadAll: async (id, signal) => {
      await data.session.message.loadMore(id, { all: true, signal })
    },
    fallback: (page) => page?.querySelector<HTMLElement>('[data-component="composer-editor"]'),
  })

  // The reader's place: the end while they are there, the line they read once they scroll up, older messages near the top.
  const reader = createReader(props.timeline, (column, messageID) =>
    messageElement(column, session.history.visibleMessages(), messageID),
  )

  // The body stays mounted from one loaded session to the next, and where the reader was in the last is not theirs in
  // this one. A render effect, so it comes before anything that takes them somewhere here.
  createRenderEffect(on(session.identity.sessionKey, () => reader.reset(), { defer: true }))

  // A link to a message (a search result in the sidebar) is followed by the page's cursor: it pages the history toward it
  // and asks the reader to bring it in. While that runs, the end of the conversation is not where the reader is.
  createEffect(on(props.timeline.view.seeking, (seeking) => (seeking ? reader.leave() : reader.back()), { defer: true }))

  // An older page is on the page by the time this runs, and the history machine has not looked at the position again yet:
  // unmoved, a reader still near the top would load page after page.
  createEffect(on(() => session.history.visibleMessages()[0]?.id, () => reader.settle(), { defer: true }))

  // A jump to a match moves the reader: what the column grows by before the scroll event says so must not pull them back.
  onCleanup(find.onJump(reader.jumped))

  // The conversation makes room for the bar above its first message (`session.css`): the line being read stays where it is.
  createEffect(on(find.open, () => reader.settle(), { defer: true }))

  // The key that quotes text selected in a reply, for a person who selected it with the keyboard or does not want to reach
  // for the bar. Without such a selection the key is not this command's: it goes on to whatever else has it.
  const command = useCommand()

  command.register("quiet-quote", () => [
    {
      id: "session.quote.selection",
      title: language.t("command.session.quote.selection"),
      category: language.t("command.category.session"),
      keybind: "mod+shift+e",
      // A key for the selection in front of the person: the palette's field would take that selection away first.
      hidden: true,
      disabled: !props.quote?.available(),
      onSelect: () => {
        const text = selectedQuote()

        if (!text || !props.quote) return false
        props.quote.add(text)
        document.getSelection()?.removeAllRanges()
      },
    },
  ])

  // The key that opens the find, from anywhere in the conversation or its composer (a text field too); in a side panel, the
  // terminal or the browser it is theirs. Pressed again, it selects the query.
  command.register("quiet-find", () => [
    {
      id: "session.find",
      title: language.t("command.session.find"),
      category: language.t("command.category.session"),
      section: "session",
      keybind: "mod+f",
      editable: true,
      disabled: !props.ready(),
      when: (event) => inFindScope(event.target),
      onSelect: () => find.show(),
    },
  ])

  const quote = (): QuietQuote | undefined =>
    props.quote && { ...props.quote, shortcut: () => command.keybind("session.quote.selection") }

  return (
    <Show when={props.ready()}>
      <QuietSessionBody
        turns={turns()}
        phase={phase()}
        working={session.data.working()}
        composer={props.composer}
        notice={<ServerSandboxNotice directory={session.workspace.directory()} />}
        quote={quote()}
        scrollRef={(element) => {
          reader.ref(element)
          find.attach(element)
        }}
        find={
          <Show when={find.open()}>
            <QuietFindBar find={find} />
          </Show>
        }
      />
    </Show>
  )
}

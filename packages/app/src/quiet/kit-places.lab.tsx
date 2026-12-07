import { Match } from "effect"
import { createSignal, onMount, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { DialogLabRuntime } from "@/lab/dialog-runtime"
import { Frame } from "./fixture/frame"
import { homeNav, sessionNav } from "./fixture/mockup"
import { sessionProject, sessionTitle } from "./fixture/session"
import { safetyNav } from "./fixture/settings"
import { GitHeader, type GitControls } from "./git/chip"
import type { MollyReview } from "@opencode/schema/molly-review"
import type { QuietPr } from "./git/view"
import { QuietLocation } from "./location/place"
import type { QuietPlaceModel } from "./location/model"
import { Inline, OptionList, SettingsPage, Stack, Text } from "@molly/quiet-kit"
import { ForgeIcon } from "@molly/quiet-kit/icons"

// The places a person chooses from and the pull request's popover: the place chip with its popover (the kit's `Popover` panel
// above the chip, the recent folders as an `OptionList` with hints, `ChoiceList` rows that choose on a click, fields, the list of bases), the git chip of the top bar with its
// popover (no pull request, a pull request with checks and reviews, the confirmation before a merge), and the option list.
// One popover is open per story where the story opens it; the place chip opens on a click. `?globals=theme:dark|light`.

export default {
  title: "Quiet/Kit/Places",
  id: "quiet-kit-places",
  parameters: { layout: "fullscreen" },
}

const BRANCHES = ["main", "dev", "release-2", "fix/vpn-timeout", "feature/split-tunnel", "chore/deps"]

const RECENT = [
  { id: "acme-kit", name: "acme-kit", hint: "~/dev/work/clients/acme-kit/acme-kit", clip: "start" as const },
  { id: "fix-vpn", name: "fix-vpn", hint: "Worktree of acme-kit" },
  { id: "ssl-pinning", name: "ssl-pinning", hint: "Worktree of acme-kit" },
  { id: "molly", name: "molly", hint: "~/dev/molly", clip: "start" as const },
  { id: "acme-app", name: "acme-app", hint: "~/dev/work/acme-app", clip: "start" as const },
  { id: "acme-core", name: "acme-core", hint: "~/dev/acme-core", clip: "start" as const },
  { id: "acme-proxy", name: "acme-proxy", hint: "~/dev/vendor/acme-proxy", clip: "start" as const },
  { id: "dotfiles", name: "dotfiles", hint: "~/dotfiles", clip: "start" as const },
  { id: "notes", name: "notes", hint: "~/Documents/notes", clip: "start" as const },
]

function placeModel(overrides: Partial<QuietPlaceModel> & { withEnvironments?: boolean; count?: number } = {}): QuietPlaceModel {
  const [state, setState] = createStore<{ mode: QuietPlaceModel["mode"]; folder: string; newBranch: string; base?: string; existing: string; env: string }>({
    mode: overrides.mode ?? "folder",
    folder: "acme-kit",
    newBranch: "",
    base: undefined,
    existing: "fix-vpn",
    env: "",
  })

  const environments = [
    { id: "env-1", name: "acme-kit connect", hint: "acme-kit · Worktree · +2 folders" },
    { id: "env-2", name: "acme-app", hint: "acme-app · Local" },
  ]

  // `mode` only seeds the state: spreading it over the model would replace the getter with its start value.
  const { withEnvironments, count = 4, mode: _start, ...rest } = overrides

  return {
    get label() {
      return Match.value(state.mode).pipe(
        Match.when("environment", () => environments.find((row) => row.id === state.env)?.name ?? ""),
        Match.when("existing", () => state.existing),
        Match.orElse(() => state.folder),
      )
    },
    get tail() {
      return Match.value(state.mode).pipe(
        Match.when("new", () => (state.newBranch.trim() ? state.newBranch.trim() : "new worktree")),
        Match.when("environment", () => "acme-kit"),
        Match.orElse(() => "main"),
      )
    },
    get mode() {
      return state.mode
    },
    copy: {
      title: "Where to work",
      trigger: "Where the session runs",
      recent: "Recent folders",
      search: "Search folders",
      searchEmpty: "No folders found",
      browse: "Choose folder\u2026",
      worktree: "Worktree",
      fresh: "New worktree",
      existing: "Existing worktree",
      branchLabel: "Branch",
      branchPlaceholder: "Named from your task",
      baseLabel: "From",
      baseCurrent: "Current branch",
      baseSearch: "Search branches",
      baseEmpty: "No branches found",
      baseLoading: "Loading branches",
      existingEmpty: "No worktrees yet",
      get problem() {
        return /\s/.test(state.newBranch) ? "A branch name cannot have spaces." : undefined
      },
    },
    get recent() {
      const here = Match.value(state.mode).pipe(
        Match.when("folder", () => state.folder),
        Match.when("existing", () => state.existing),
        Match.orElse(() => undefined),
      )

      return RECENT.slice(0, count).map((row) => ({ ...row, selected: row.id === here }))
    },
    onRecent: (id) => {
      const worktree = id === "fix-vpn" || id === "ssl-pinning"

      setState(worktree ? { mode: "existing", existing: id, env: "" } : { mode: "folder", folder: id, env: "" })
    },
    onBrowse() {},
    get newBranch() {
      return state.newBranch
    },
    get base() {
      return state.base
    },
    get existing() {
      return [
        { id: "fix-vpn", name: "fix-vpn", selected: state.mode === "existing" && state.existing === "fix-vpn" },
        { id: "ssl-pinning", name: "ssl-pinning", selected: state.mode === "existing" && state.existing === "ssl-pinning" },
      ]
    },
    runIn: true,
    environments: withEnvironments
      ? {
          title: "Environments",
          get rows() {
            return environments.map((row) => ({ ...row, selected: row.id === state.env }))
          },
          onSelect: (id: string) => setState({ env: id, mode: "environment" }),
          get summary() {
            return state.env === "env-1" ? "acme-kit, acme-core (acme-kit-core), acme-proxy" : undefined
          },
          get hasWorktree() {
            return state.env === "env-1"
          },
          get worktree() {
            return state.env === "env-1" ? { label: "Worktree from dev", skipped: false, toggle: "Skip it", onToggle() {} } : undefined
          },
          save: { label: "Save current as environment\u2026", namePlaceholder: "Name", suggested: "acme-kit", confirm: "Save", cancel: "Cancel", busy: false, onSave() {} },
          manage: { label: "Manage environments\u2026", onSelect() {} },
        }
      : undefined,
    onNew: () => setState({ mode: "new", env: "" }),
    onExisting: (id) => setState({ mode: "existing", existing: id, env: "" }),
    onNewBranch: (name) => setState("newBranch", name),
    branches: async (search) => {
      await new Promise((done) => setTimeout(done, 200))

      return BRANCHES.filter((branch) => branch.includes(search))
    },
    onBase: (branch) => setState("base", branch),
    ...rest,
  }
}

function PlaceLab(props: { environments?: boolean; mode?: QuietPlaceModel["mode"]; low?: boolean; recent?: number }) {
  const place = placeModel({ withEnvironments: props.environments, mode: props.mode, count: props.recent })

  return (
    <DialogLabRuntime>
      <Frame screen="home" topbar={{ type: "label", text: "molly" }} nav={homeNav}>
        <div style={{ display: "flex", "flex-direction": "column", "justify-content": "flex-end", height: "100%", padding: "24px" }}>
          <div style={{ "padding-bottom": props.low ? "0px" : "120px" }}>
            <QuietLocation place={place} />
          </div>
        </div>
      </Frame>
    </DialogLabRuntime>
  )
}

/** The place chip, closed. Click it: the popover opens above it with the recent folders, the worktree choices and the way to any folder. */
export const Place = { render: () => <PlaceLab /> }

/** More recent folders than fit: the list asks for a search, and rows carry where they are. */
export const PlaceManyFolders = { render: () => <PlaceLab recent={9} environments /> }

/** With "New worktree" chosen: the branch field, the base and its list. */
export const PlaceNewWorktree = { render: () => <PlaceLab mode="new" /> }

/** With saved environments at the foot: each names its repository; choosing one shows its folders, the worktree line, the branch. */
export const PlaceEnvironments = { render: () => <PlaceLab environments /> }

/** A chip low in a short window: the popover scrolls inside the room above it. */
export const PlaceLow = { render: () => <PlaceLab environments mode="new" low /> }

// ---- the git chip ----

const PR: QuietPr = {
  number: 57,
  url: "https://github.com/molly/molly/pull/57",
  host: "github",
  mark: "#57",
  state: "open",
  ci: "failing",
  failed: 2,
  pending: 0,
  merge: "mergeable",
  review: undefined,
  title: "Fix the tunnel drop when the network changes between Wi-Fi and LTE",
  headSha: "abc123",
  head: "fix/vpn-timeout",
  base: "dev",
  checks: [
    { name: "build / android", state: "pass", link: "https://example.com/1" },
    { name: "test / unit", state: "fail", link: "https://example.com/2" },
    { name: "lint", state: "pending", link: "" },
  ],
  remarks: [
    { author: "alina", kind: "review", verdict: "changes_requested", at: "2026-12-01T09:00:00Z", text: "Could you add a test for the empty case?" },
    { author: "reviewer", kind: "comment", verdict: undefined, at: "2026-12-01T09:30:00Z", text: "Looks good to me, one nit about the debounce." },
  ],
  comments: 2,
  threads: undefined,
  approvals: undefined,
  mergeMethods: ["squash", "merge", "rebase"],
  blockReason: undefined,
  failedJobs: [],
  partial: false,
  autoFix: false,
  error: undefined,
}

/** A merge request on a self-hosted GitLab: a failing pipeline by stage, open threads, approvals and the methods the project allows. */
const MR: QuietPr = {
  number: 212,
  url: "https://gitlab.example.com:8443/team/tunnel/-/merge_requests/212",
  host: "gitlab",
  mark: "!212",
  state: "open",
  ci: "failing",
  failed: 1,
  pending: 1,
  merge: "blocked",
  review: undefined,
  title: "Keep the tunnel up when the network changes between Wi-Fi and LTE",
  headSha: "def456",
  head: "fix/vpn-timeout",
  base: "main",
  checks: [
    { name: "assemble", group: "build", id: "9001", state: "pass", link: "https://gitlab.example.com:8443/team/tunnel/-/jobs/9001" },
    { name: "unit", group: "test", id: "9002", state: "fail", link: "https://gitlab.example.com:8443/team/tunnel/-/jobs/9002" },
    { name: "lint", group: "test", id: "9003", state: "pending", link: "" },
  ],
  remarks: [
    { author: "alina", kind: "review", verdict: undefined, at: "2026-12-01T09:00:00Z", text: "Could you add a test for the empty case?", resolved: false, inline: true },
    { author: "reviewer", kind: "comment", verdict: undefined, at: "2026-12-01T09:30:00Z", text: "The debounce looks fine to me now.", resolved: true, inline: true },
  ],
  comments: 2,
  threads: { open: 1, total: 2 },
  approvals: { required: 2, given: 1 },
  mergeMethods: ["squash", "merge"],
  blockReason: "ci",
  failedJobs: ["9002"],
  partial: false,
  autoFix: false,
  error: undefined,
}

function fakeGit(pr: QuietPr | undefined, problem?: { readonly forge: "github" | "gitlab" }, review?: MollyReview.Entry): GitControls {
  const [current, setCurrent] = createSignal(pr)
  const [entry, setEntry] = createSignal(review)

  return {
    pr: () => current(),
    detect: async () => (problem ? { problem: { kind: "port" as const, ...problem } } : {}),
    find: async () => undefined,
    refresh: async () => ({ changed: false, failed: false }),
    run: async () => {},
    merge: async () => {},
    bind: async () => {
      setCurrent(PR)
    },
    unbind: async () => {
      setCurrent(undefined)
    },
    setAutoFix: async (_id: string, value: boolean) => {
      setCurrent((now) => (now ? { ...now, autoFix: value } : now))
    },
    review: () => entry(),
    reviewNow: async () => {},
    reviewDismiss: async (_id: string, ids: readonly string[]) => {
      setEntry((now) => (now ? { ...now, dismissed: [...now.dismissed, ...ids] } : now))
    },
    reviewPost: async (_id: string, ids: readonly string[]) => {
      setEntry((now) => (now ? { ...now, posted: [...now.posted, ...ids] } : now))
    },
    reviewFix: () => {},
  }
}

function GitLab(props: { pr?: QuietPr; confirm?: boolean; problem?: { readonly forge: "github" | "gitlab" }; review?: MollyReview.Entry; open?: boolean }) {
  const [ask, setAsk] = createSignal(0)
  const git = fakeGit(props.pr, props.problem, props.review)

  onMount(() => props.confirm && queueMicrotask(() => setAsk(1)))

  // One header, built once: JSX written inside the `topbar` object is re-evaluated on every read and would mount a header per read.
  const header = <GitHeader sessionID="lab" git={git} branch={() => "fix/vpn-timeout"} place={() => undefined} mergeRequest={ask} openExternal={() => {}} />

  return (
    <DialogLabRuntime>
      <Frame
        screen="session"
        topbar={{
          type: "session",
          title: sessionTitle,
          project: sessionProject,
          sandbox: true,
          checks: "pending",
          mode: "chat",
          inspector: false,
          git: header,
        }}
        nav={sessionNav}
      >
        <div />
      </Frame>
    </DialogLabRuntime>
  )
}

/** A branch and no pull request: Commit, Create PR and linking one. Click the chip. */
export const GitNoPr = { render: () => <GitLab /> }

/** A remote on a port of a GitHub host: molly cannot follow it and says so above the link field. Click the chip. */
export const GitRemotePort = { render: () => <GitLab problem={{ forge: "github" }} /> }

/** A pull request with its checks and reviews, the actions that fit, Auto-fix and the footer. Click the chip. */
export const GitPr = { render: () => <GitLab pr={PR} /> }

/** The popover opened on the confirmation before a merge (what the next-step box's Merge button does). */
export const GitMergeConfirm = { render: () => <GitLab pr={{ ...PR, ci: "passing", failed: 0 }} confirm /> }

/** A merge request on GitLab: the fox mark, "!212", the pipeline by stage, open threads and approvals. Click the chip. */
export const GitMr = { render: () => <GitLab pr={MR} /> }

/** The confirmation before merging a merge request: only the methods the project allows. */
export const GitMrMergeConfirm = { render: () => <GitLab pr={{ ...MR, ci: "passing", failed: 0, pending: 0, merge: "mergeable", blockReason: undefined, threads: { open: 0, total: 2 }, approvals: { required: 2, given: 2 } }} confirm /> }

// ---- the background review of the pull request ----

const reviewEntry = (patch: Partial<MollyReview.Review>, rest: Partial<MollyReview.Entry> = {}): MollyReview.Entry => ({
  sessionID: "lab",
  review: { url: PR.url, headSha: "abc123def456", status: "done", model: "deepseek/deepseek-chat", startedAt: 1, finishedAt: 2, findings: [], ...patch },
  dismissed: [],
  posted: [],
  ...rest,
})

const NOTES: MollyReview.Finding[] = [
  { id: "f1", severity: "important", file: "src/tunnel/reconnect.ts", line: 48, title: "The retry loop never stops when the network stays down", body: "attempts is reset on every failure, so the backoff stays at its first step and the loop retries for ever." },
  { id: "f2", severity: "important", file: "src/tunnel/state.ts", line: 12, title: "A switch between Wi-Fi and LTE drops the open session", body: "The old socket is closed before the new one is ready, so the next packet is lost." },
  { id: "f3", severity: "nit", file: "src/tunnel/log.ts", title: "The debug line names the user's address", body: "" },
]

/** The review found notes: a count in the chip, the notes with their ticks, Fix, Post and Dismiss. Click the chip. */
export const GitReviewFound = { render: () => <GitLab pr={{ ...PR, headSha: "abc123def456" }} review={reviewEntry({ findings: NOTES })} /> }

/** The review is reading the last commit. */
export const GitReviewRunning = { render: () => <GitLab pr={{ ...PR, headSha: "abc123def456" }} review={reviewEntry({ status: "running", model: undefined })} /> }

/** The review read the changes and found nothing. */
export const GitReviewClean = { render: () => <GitLab pr={{ ...PR, headSha: "abc123def456" }} review={reviewEntry({})} /> }

/** The review did not run, and says why in a sentence: no model of another family is connected. */
export const GitReviewSkipped = { render: () => <GitLab pr={{ ...PR, headSha: "abc123def456" }} review={reviewEntry({ status: "skipped", reason: "no-model", model: undefined })} /> }

/** A commit was pushed after the review read: the notes are of the earlier one, so posting waits. */
export const GitReviewStale = { render: () => <GitLab pr={PR} review={reviewEntry({ findings: NOTES, partial: true }, { posted: ["f3"] })} /> }

// ---- the option list ----

const shell = (title: string, children: () => JSX.Element) => (
  <Frame screen="settings" page="appearance" topbar={{ type: "title", text: "Settings", suffix: "Places" }} nav={safetyNav}>
    <SettingsPage page="places" title={title}>
      {children()}
    </SettingsPage>
  </Frame>
)

/** An option list in a panel: a search field, a listbox, the chosen option, a note when empty. */
export const Options = {
  render: () => {
    const [search, setSearch] = createSignal("")
    const [chosen, setChosen] = createSignal("main")
    const shown = () => BRANCHES.filter((branch) => branch.includes(search()))

    return shell("Option list", () => (
      <Stack gap={4}>
        <Text tone="muted" size="small">
          The base of a new worktree: search by name, pick one.
        </Text>
        <OptionList
          label="Branches"
          search={{ label: "Search branches", value: search(), onInput: setSearch }}
          options={shown().map((branch) => ({ label: branch, mono: true, selected: chosen() === branch, onSelect: () => setChosen(branch) }))}
          note={shown().length === 0 ? "No branches found" : undefined}
        />
      </Stack>
    ))
  },
}

/** Options with a hint at the right edge: the label is cut first, the hint stays muted (and takes the chosen color). */
export const OptionsWithHints = {
  render: () => {
    const [chosen, setChosen] = createSignal("molly")

    return shell("Option list with hints", () => (
      <Stack gap={4}>
        <Text tone="muted" size="small">
          Recent folders: a project by where it is, a worktree by its repository.
        </Text>
        <OptionList
          label="Recent folders"
          options={RECENT.map((row) => ({
            label: row.name,
            hint: row.hint,
            hintClip: row.clip,
            selected: chosen() === row.id,
            onSelect: () => setChosen(row.id),
          }))}
        />
      </Stack>
    ))
  },
}

/** The two marks of the forge a change lives on, at the sizes of the chip (13), the popover header (14) and a button (16). `?globals=theme:dark|light` for both themes. */
export const ForgeIcons = {
  render: () =>
    shell("Forge icons", () => (
      <Stack gap={4}>
        {(["pull-request", "fox"] as const).map((icon) => (
          <Inline gap={4} align="baseline">
            <Text tone="muted" size="small">
              {icon === "fox" ? "fox (GitLab)" : "pull-request (GitHub)"}
            </Text>
            <ForgeIcon icon={icon} size={13} />
            <ForgeIcon icon={icon} size={14} />
            <ForgeIcon icon={icon} size={16} />
          </Inline>
        ))}
      </Stack>
    )),
}

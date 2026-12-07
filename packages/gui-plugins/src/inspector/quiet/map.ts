import type { ApprovalDecision, ApprovalRequest } from "@opencode/ui/approval-card"
import type { ChangeRow, RepoRow, SessionChrome } from "../model"
import type { Translate } from "../view"
import type { QuietInspectorModel, QuietRepo, QuietRepoControls, QuietReposModel } from "./model"

/** What the Repos buttons need: the state of the command they run and the handlers behind them. Absent, the repos are read-only. */
export type QuietLinksInput = {
  busy: boolean
  error?: string
  /** Absent where no folder can be picked. */
  onLink?: () => void
  onUnlink: (repo: { name: string; path: string }) => void
}

/** The real data the old inspector already reads, and the handlers it calls. */
export type QuietInspectorInput = {
  t: Translate
  chrome: SessionChrome
  changes: readonly ChangeRow[]
  /** Makes the Repos section show up empty too, with its buttons. */
  links?: QuietLinksInput
  onFullDiff?: () => void
  onTeamDetails?: () => void
  onDecide?: (request: ApprovalRequest, decision: ApprovalDecision) => void
  /** Rolls back one ledger entry of the learner. */
  onUndo?: (entry: string) => void
  /** The Linked sessions section, from `quietLinkedSection`; absent for a session with no links. */
  linked?: QuietInspectorModel["linked"]
  /** The Servers section, from `quietServersSection`; absent for a project with no launch file. */
  servers?: QuietInspectorModel["servers"]
}

/** Why a repo cannot be used yet, in a sentence; absent for a repo that works. */
function repoNote(t: Translate, repo: RepoRow): string | undefined {
  if (repo.state === "ok") return undefined

  if (repo.state === "unapproved") return t("repos.unapproved")

  if (repo.state === "missing") return t("repos.missing")

  return repo.problem ?? t("repos.invalid")
}

function repoRow(t: Translate, repo: RepoRow, links?: QuietLinksInput): QuietRepo {
  return {
    name: repo.name,
    role: repo.role,
    branch: repo.branch,
    path: repo.path,
    note: repoNote(t, repo),
    unlink: links && {
      label: t("repos.unlink"),
      description: t("repos.unlink.name", { name: repo.name }),
      onSelect: () => links.onUnlink({ name: repo.name, path: repo.path }),
    },
  }
}

function repoControls(t: Translate, links?: QuietLinksInput): QuietRepoControls {
  if (!links) return {}

  const onLink = links.onLink

  return {
    link: onLink && { label: t("repos.link"), onSelect: onLink },
    busy: links.busy,
    error: links.error,
  }
}

/** The header chip and its popover. Absent when nothing is linked, so a project without links shows no trace of them. */
export function quietReposModel(input: { t: Translate; repos: readonly RepoRow[] | undefined; links?: QuietLinksInput }): QuietReposModel | undefined {
  const repos = input.repos ?? []

  if (repos.length === 0) return undefined

  return {
    label: input.t(repos.length === 1 ? "repos.chip.one" : "repos.chip.many", { count: repos.length }),
    title: input.t("repos.popover"),
    hint: input.t("repos.hint"),
    attention: repos.some((repo) => repo.state !== "ok"),
    items: repos.map((repo) => repoRow(input.t, repo, input.links)),
    ...repoControls(input.t, input.links),
  }
}

/** The Team marks the Quiet view draws; every other state of a role reads as "idle". */
const memberState = (state: NonNullable<SessionChrome["team"]>[number]["state"]) =>
  state === "waiting" || state === "done" ? state : "idle"

/**
 * The Quiet inspector's model from the session chrome and the change list. A section without data is left out
 * (absent, never empty). The Quiet view only knows learn candidates as questions, so other waiting requests are not shown.
 */
export function quietInspectorModel(input: QuietInspectorInput): QuietInspectorModel {
  const { t, chrome } = input
  const model: { -readonly [Key in keyof QuietInspectorModel]: QuietInspectorModel[Key] } = {}

  const candidates = (chrome.waiting ?? []).flatMap((request) => (request.type === "learn" ? [request] : []))

  if (candidates.length > 0) {
    model.waiting = {
      title: t("waiting.title"),
      items: candidates.map((request) => ({
        ask: request.summary ? `${request.name} · ${request.summary}` : request.name,
        flags: request.flags,
        primary: { label: t("learned.remember"), onSelect: () => input.onDecide?.(request, "remember") },
        secondary: { label: t("learned.forget"), onSelect: () => input.onDecide?.(request, "forget") },
      })),
    }
  }

  if (input.changes.length > 0) {
    model.changes = {
      title: t("changes.title"),
      link: { label: t("changes.full"), onSelect: input.onFullDiff },
      files: input.changes.map((diff) => ({
        path: diff.file,
        added: diff.additions,
        removed: diff.deletions > 0 ? diff.deletions : undefined,
      })),
    }
  }

  if (chrome.folders?.length) {
    model.folders = {
      title: t("folders.title"),
      items: chrome.folders.map((folder) => ({
        name: folder.name,
        role: folder.main ? t("folders.main") : undefined,
        branch: folder.branch,
        path: folder.path,
      })),
    }
  }

  if (chrome.checkRows?.length) {
    model.checks = {
      title: t("checks.title"),
      link: { label: t("checks.run") },
      items: chrome.checkRows.map((row) => ({
        name: row.name,
        state: row.state === "done" ? "passed" : "pending",
        note: row.result,
      })),
    }
  }

  if (chrome.plan?.length) {
    model.plan = {
      title: t("plan.title"),
      labels: { done: t("plan.done"), notDone: t("plan.notDone") },
      items: chrome.plan.map((item) => ({ text: item.text, done: item.done })),
    }
  }

  if (chrome.team?.length) {
    model.team = {
      title: t("team.title"),
      link: { label: t("team.details"), onSelect: input.onTeamDetails },
      members: chrome.team.map((row) => ({
        name: row.name,
        role: row.role,
        state: memberState(row.state),
        label: t(`team.${row.word}`),
      })),
    }
  }

  // With the buttons wired the section stays when nothing is linked, since it is where a repo gets linked.
  if (chrome.repos?.length || input.links) {
    const repos = chrome.repos ?? []

    model.repos = {
      title: t("repos.title"),
      items: repos.map((repo) => repoRow(t, repo, input.links)),
      empty: repos.length === 0 ? t("repos.empty") : undefined,
      ...repoControls(t, input.links),
    }
  }

  if (chrome.learned?.length) {
    model.learned = {
      title: [t("learned.title"), t("learned.accent")],
      items: chrome.learned.map((item) => ({
        name: item.name,
        summary: item.summary,
        primary:
          item.undoable && !item.undone ? { label: t("learned.undo"), onSelect: () => input.onUndo?.(item.entry) } : undefined,
      })),
    }
  }

  if (input.linked) model.linked = input.linked

  if (input.servers) model.servers = input.servers

  if (chrome.context) {
    model.meter = {
      percent: chrome.context.share,
      left: t("context.line", { used: chrome.context.used, limit: chrome.context.limit, cache: chrome.context.cache }),
      right: chrome.context.cost,
    }
  }

  return model
}

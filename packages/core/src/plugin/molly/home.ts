export * as MollyHome from "./home.js"

import { mollyHome } from "@molly/plugin-sandbox/paths"
import path from "node:path"

/**
 * Where molly keeps its own data. `MOLLY_HOME` (trimmed, a leading `~` expanded), or `~/.molly`. It is never OpenCode's
 * config directory, so a molly run does not read or write what an installed OpenCode keeps. The sandbox plugin resolves
 * the same directory with the same function, so the two never disagree about where the files are.
 */
export function dir(env: Record<string, string | undefined> = process.env): string {
  return mollyHome(env)
}

/** Linked repos: the user's groups and the approvals of project link files live here. */
export function links(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "links")
}

/** The settings of each project, the defaults and the branch prefix live in this one file. Agents may never write here. */
export function projects(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "projects.json")
}

/** What the one-time move from environments to projects carried over and left out, and whether the window showed it. */
export function projectsMigration(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "projects-migration.json")
}

/** The file of the environments that came before project settings; only the move to projects reads it, once. */
export function legacyEnvironments(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "environments.json")
}

/** Which pull request each session is tied to (one file, written only by the git plugin). Agents may never write here. */
export function git(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "git", "prs.json")
}

/** The self-hosted forge hosts the person added in Settings (one file, written only by the git plugin). Agents may never write here. */
export function gitHosts(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "git", "hosts.json")
}

/** The PR review's settings and what it found (`settings.json`, `reviews.json`). Written only by the git plugin. Agents may never write here. */
export function review(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "review")
}

/** The routing rules, spend ledger and caps live here. */
export function routing(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "routing")
}

/** The judge's settings and the profiles the user has approved live here. */
export function judge(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "judge")
}

/** The board's ideas and inbox live here, in one file. */
export function board(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "board")
}

/** The sidebar's sections, pins and manual unread marks live here, in one file. Agents may never write here. */
export function sidebar(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "sidebar")
}

/** The model profiles the user has approved for projects (`profiles/trust.json`). Agents may never write here. */
export function profiles(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "profiles")
}

/** The user's own MCP servers and the approvals of a project's servers live here. Agents may never write here. */
export function mcp(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "mcp")
}

/** The plugins and skills the user switched off in Settings live here. Agents may never write here. */
export function extensions(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "extensions")
}

/** The user's global instructions (`AGENTS.md`), loaded for every session. Agents may never write here (it is inside `$MOLLY_HOME`). */
export function instructions(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "AGENTS.md")
}

/** The user's own agents, one markdown file each, for example the ones imported from Claude Code. */
export function agents(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "agents")
}

/** The user's own skills, one folder each with a `SKILL.md`. */
export function skills(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "skills")
}

/** What was imported from other tools and when (`claude.json`), so an import can be repeated and the difference seen. */
export function imports(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "imports")
}

/** Whether the first-run setup was done (`onboarding.json`). */
export function onboarding(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "onboarding.json")
}

/** The approval of a project's launch files (`trust.json`), for the preview servers. Agents may never write here. */
export function preview(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "preview")
}

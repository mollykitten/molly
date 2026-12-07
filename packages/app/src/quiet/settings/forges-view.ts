import { MollyGit } from "@opencode/schema/molly-git"

// What Settings, Forges shows: the two public hosts and the ones the person added, each with the answer of the last sign-in check.
// Presentational: no solid, no server calls, so the page and its tests run on plain objects.

export type Forge = MollyGit.ForgeHost["forge"]

/** What `checkHost` answers. */
export type Auth = "signed-in" | "signed-out" | "missing"

/** The last look at a host's sign-in: running, answered, or failed (the call itself, not the sign-in). */
export type Check = { readonly type: "checking" } | { readonly type: "done"; readonly auth: Auth } | { readonly type: "failed"; readonly message: string }

export type ForgeStatus = "checking" | Auth | "failed"

export type ForgeLine = {
  readonly hostname: string
  readonly forge: Forge
  /** github.com and gitlab.com: always there, so they cannot be removed. */
  readonly builtin: boolean
  readonly status: ForgeStatus
  /** Why the check failed, when it did. */
  readonly message?: string
}

/** The two hosts the server always knows. They are not in the server's list. */
export const BUILTIN_HOSTS: readonly MollyGit.ForgeHost[] = [
  { hostname: "github.com", forge: "github" },
  { hostname: "gitlab.com", forge: "gitlab" },
]

/** Where each forge's tool is installed from, besides Homebrew. */
const INSTALL_PAGE: Record<Forge, string> = {
  github: "https://cli.github.com",
  gitlab: "https://gitlab.com/gitlab-org/cli#installation",
}

const isBuiltin = (hostname: string) => BUILTIN_HOSTS.some((host) => host.hostname === hostname.toLowerCase())

/** The key a host's check is kept under: the forge is part of it, so changing a host's forge asks again. */
export const checkKey = (host: Pick<MollyGit.ForgeHost, "hostname" | "forge">) => `${host.forge}:${host.hostname.toLowerCase()}`

/** `checks` without the answers about a host that was removed, whatever forge it was set to. */
export function forgetHost(checks: Readonly<Record<string, Check | undefined>>, hostname: string): Record<string, Check | undefined> {
  const tail = `:${hostname.toLowerCase()}`

  return Object.fromEntries(Object.entries(checks).filter(([key]) => !key.endsWith(tail)))
}

/** The two public hosts first, then the person's own in the order the server keeps them. */
export function allHosts(configured: readonly MollyGit.ForgeHost[]): readonly MollyGit.ForgeHost[] {
  return [...BUILTIN_HOSTS, ...configured.filter((host) => !isBuiltin(host.hostname))]
}

export function forgeLines(configured: readonly MollyGit.ForgeHost[], checks: Readonly<Record<string, Check | undefined>>): readonly ForgeLine[] {
  return allHosts(configured).map((host) => {
    // A host not asked about yet reads as being asked: the page asks for every host when it opens.
    const check = checks[checkKey(host)] ?? { type: "checking" as const }
    const status: ForgeStatus = check.type === "done" ? check.auth : check.type
    const line: ForgeLine = { hostname: host.hostname, forge: host.forge, builtin: isBuiltin(host.hostname), status }

    return check.type === "failed" ? { ...line, message: check.message } : line
  })
}

/** `GitHub` or `GitLab`: the site's name, which is never translated. */
export const siteOf = (forge: Forge) => MollyGit.terms(forge).site

/** `gh` or `glab`. */
export const toolOf = (forge: Forge) => MollyGit.terms(forge).tool

/**
 * The command that signs the tool in on a host, as the person types it in a terminal. A name the server's own check would refuse is
 * never put into a command the person copies, and neither is a GitHub host with a port: `gh` has no way to be told one.
 */
export function loginCommand(forge: Forge, hostname: string): string | undefined {
  if (!MollyGit.validHostname(hostname)) return undefined

  const tool = toolOf(forge)

  if (!hostname.includes(":")) return `${tool} auth login --hostname ${hostname}`

  // `glab` refuses `--hostname host:port` and takes the port in `GITLAB_HOST` (checked on glab 1.82).
  return forge === "gitlab" ? `GITLAB_HOST=${hostname} ${tool} auth login` : undefined
}

/** How to get the forge's tool: the Homebrew command and the page that lists the other ways. */
export function installHelp(forge: Forge) {
  return { command: `brew install ${toolOf(forge)}`, page: INSTALL_PAGE[forge] }
}

/** What goes under a host's row: how to sign in, how to install the tool, or why the check failed. Nothing for a host that is fine. */
export type ForgeHint =
  | { readonly type: "login"; readonly tool: string; readonly command: string | undefined }
  | { readonly type: "install"; readonly tool: string; readonly command: string; readonly page: string }
  | { readonly type: "failed"; readonly message: string }

export function hintOf(line: ForgeLine): ForgeHint | undefined {
  if (line.status === "signed-out") return { type: "login", tool: toolOf(line.forge), command: loginCommand(line.forge, line.hostname) }

  if (line.status === "missing") return { type: "install", tool: toolOf(line.forge), ...installHelp(line.forge) }

  if (line.status === "failed") return { type: "failed", message: line.message ?? "" }

  return undefined
}

/** The host field holds something to send. The server judges what the name is worth. */
export const hostReady = (text: string) => text.trim() !== ""

/** A GitHub host with a port: refused before it is sent, because `gh` cannot sign in on one. GitLab takes a port. */
export const githubPort = (text: string, forge: Forge) => forge === "github" && text.includes(":")

/** The tone of a status's badge. */
const TONES = { checking: "muted", "signed-in": "ok", "signed-out": "warn", missing: "warn", failed: "danger" } as const satisfies Record<ForgeStatus, string>

export const statusTone = (status: ForgeStatus) => TONES[status]

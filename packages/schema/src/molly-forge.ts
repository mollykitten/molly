export * as MollyForge from "./molly-forge.js"

/**
 * What a forge (GitHub, GitLab, the next one) says about itself, in one object, and nothing else about it lives in the
 * schema's pure code: `molly-git.ts` asks the registry (`molly-forges.ts`) for the spec of a host and never names a forge.
 * The IO half of a forge, the calls through its CLI, is `ForgeProvider` in `packages/core/src/plugin/molly/forge/`.
 *
 * Adding a forge: one spec file next to `molly-forge-github.ts`, one line in `SPECS` (`molly-forges.ts`) and one in core's registry, the i18n keys
 * the spec lists in `words`, and an icon in the kit when it has none of the existing marks (`terms.icon`).
 */

/** What the window and the prompts call things on a forge. */
export type Terms = {
  /** The CLI molly runs first for this forge. */
  readonly tool: string
  /** `pull request` / `merge request`, for the agent's prompts (English: they are sent to the agent, not shown). */
  readonly change: string
  /** `pr create` / `mr create`: the command that opens one. */
  readonly create: string
  /** The sign before a number: `#57`, `!212`. */
  readonly sign: string
  /** The name of the site, `GitHub`, `GitLab`: a product name, never translated. */
  readonly site: string
  /** The mark the window draws for the forge: a pull-request graph, or the fox. A new forge picks one or adds one to the kit. */
  readonly icon: "pull-request" | "fox"
}

/** What a link to a change says, before molly has checked it. */
export type LinkParts = { readonly hostname: string; readonly repo: string; readonly number: number }

/** The fixed sentences of the action prompts that differ between forges. The rest of a prompt is the same everywhere. */
export type Prompts = {
  /** Open a draft change for the pushed branch (Create PR / Create MR), told to the agent. `protect` is the shared closing sentence. */
  readonly createDraft: (protect: string) => string
  /** How the agent reads the failed checks: the command and what to do with its output. `jobs` are ids the server checked. */
  readonly failedChecks: (number: number | undefined, jobs: readonly string[]) => string
  /** How the agent reads the comments of a change. */
  readonly readComments: (number: number | undefined) => string
}

export type ForgeSpec<Id extends string = string> = {
  readonly id: Id
  readonly terms: Terms
  /** The forge's own public host (`github.com`), which needs no entry in the list and is always trusted. */
  readonly publicHost?: string
  /** A host with no entry that this says is this forge's (a name that contains `gitlab`). */
  readonly guess?: (bare: string) => boolean
  /** The forge a host is read as when no entry and no guess says otherwise: exactly one spec has it. */
  readonly fallback?: true
  /** Whether a port of the web address is part of the host's name (GitLab's self-hosted `host:port`). */
  readonly portInHostname: boolean
  /**
   * Whether a change whose checks were all skipped or not run (a pipeline of manual jobs) may be merged when the forge itself says
   * it is mergeable. GitLab decides that by the project's rule ("pipelines must succeed"), so its verdict stands; GitHub's skipped
   * checks are not a pass here.
   */
  readonly skippedCiMerges: boolean
  /** The command that signs the forge's CLI in on a host, as a person types it (`hostname` passed `validHostname`; it has a port only if `portInHostname`). */
  readonly login: (hostname: string) => string
  /** Where the CLI is installed from, besides Homebrew. */
  readonly installPage: string
  /** The parts of a link of this forge's shape (`/pull/12`, `/-/merge_requests/5`), or undefined for any other text. */
  readonly parseLink: (text: string) => LinkParts | undefined
  /** The canonical address of a change. */
  readonly webUrl: (ref: LinkParts) => string
  /** The text the CLI wants for `--repo`, always naming the host. */
  readonly repoArg: (ref: Pick<LinkParts, "hostname" | "repo">) => string
  /** The window's i18n keys that this forge says differently (`<key>.<id>` exists for each). */
  readonly words: ReadonlySet<string>
  readonly prompts: Prompts
}

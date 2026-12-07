export * as ForgeRegistry from "./registry.js"

import type { MollyGit } from "@opencode/schema/molly-git"
import { GithubForge } from "./github.js"
import { GitlabForge } from "./gitlab.js"
import type { ForgeProvider } from "./provider.js"

/**
 * Every forge molly can talk to, by id. The next one (Gitea or Forgejo, Bitbucket) is its adapter in this folder, its spec in
 * `@opencode/schema` (`molly-forge-<id>.ts` and a line in `SPECS`), and one line here: a forge in `SPECS` with no provider here does not compile.
 */
const PROVIDERS: Record<MollyGit.Host, ForgeProvider.Provider> = {
  github: GithubForge.provider,
  gitlab: GitlabForge.provider,
}

export const provider = (host: MollyGit.Host): ForgeProvider.Provider => PROVIDERS[host]

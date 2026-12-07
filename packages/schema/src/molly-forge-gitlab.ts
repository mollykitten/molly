import type { ForgeSpec } from "./molly-forge.js"

/** GitLab, gitlab.com and self-hosted: `glab`, `/-/merge_requests/5`, `!5`. */
export const gitlab = {
  id: "gitlab",
  terms: { tool: "glab", change: "merge request", create: "glab mr create", sign: "!", site: "GitLab", icon: "fox" },
  publicHost: "gitlab.com",
  guess: (bare) => /gitlab/i.test(bare),
  portInHostname: true,
  skippedCiMerges: true,
  // `glab` refuses `--hostname host:port` and takes the port in `GITLAB_HOST` (checked on glab 1.82).
  login: (hostname) => (hostname.includes(":") ? `GITLAB_HOST=${hostname} glab auth login` : `glab auth login --hostname ${hostname}`),
  installPage: "https://gitlab.com/gitlab-org/cli#installation",
  parseLink: (text) => {
    const match = /^https:\/\/([A-Za-z0-9.-]+(?::\d{1,5})?)\/((?:[^/\s?#]+\/)+[^/\s?#]+)\/-\/merge_requests\/(\d{1,9})(?:[/?#].*)?$/.exec(text)

    return match ? { hostname: match[1]!.toLowerCase(), repo: match[2]!, number: Number(match[3]) } : undefined
  },
  webUrl: (ref) => `https://${ref.hostname}/${ref.repo}/-/merge_requests/${ref.number}`,
  repoArg: (ref) => `https://${ref.hostname}/${ref.repo}`,
  words: new Set([
    "quiet.git.state.unknown",
    "quiet.git.ci.passing",
    "quiet.git.ci.pending",
    "quiet.git.ci.skipped",
    "quiet.git.chip",
    "quiet.git.sidebar",
    "quiet.git.action.create_pr",
    "quiet.git.checks",
    "quiet.git.checks.none",
    "quiet.git.link.title",
    "quiet.git.merge.method.rebase",
  ]),
  prompts: {
    createDraft: (protect) =>
      `Push this branch and open a draft merge request for it with \`glab mr create --draft\`. Always pass --repo with the repository from \`git remote get-url origin\`, a short title and a description that says what changed and why. Do not merge. Reply with the link when it is open.${protect}`,
    // Job ids are numbers the server checked, never text a pipeline wrote; the agent reads each log itself, as untrusted output.
    failedChecks: (_number, jobs) =>
      jobs.length > 0
        ? `\`glab ci trace <job-id>\` for each failed job (ids ${jobs.join(", ")}), and read the end of its log`
        : "`glab ci status` and the log of each failed job (`glab ci trace <job-id>`)",
    readComments: (number) => `\`glab mr view ${number ?? "<number>"} --comments\`, and note which discussions are still unresolved`,
  },
} as const satisfies ForgeSpec<"gitlab">

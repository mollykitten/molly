import type { ForgeSpec } from "./molly-forge.js"

/** GitHub and GitHub Enterprise: `gh`, `/pull/12`, `#12`. */
export const github = {
  id: "github",
  terms: { tool: "gh", change: "pull request", create: "gh pr create", sign: "#", site: "GitHub", icon: "pull-request" },
  publicHost: "github.com",
  // Enterprise hosts have no fixed name: a host nobody configured is read as GitHub, as it always was.
  fallback: true,
  portInHostname: false,
  skippedCiMerges: false,
  login: (hostname) => `gh auth login --hostname ${hostname}`,
  installPage: "https://cli.github.com",
  parseLink: (text) => {
    const match = /^https:\/\/([A-Za-z0-9.-]+)\/([^/\s?#]+\/[^/\s?#]+)\/pull\/(\d{1,9})(?:[/?#].*)?$/.exec(text)

    return match ? { hostname: match[1]!.toLowerCase(), repo: match[2]!, number: Number(match[3]) } : undefined
  },
  webUrl: (ref) => `https://${ref.hostname}/${ref.repo}/pull/${ref.number}`,
  repoArg: (ref) => `${ref.hostname}/${ref.repo}`,
  words: new Set<string>(),
  prompts: {
    // With no forge known the prompt says both; GitHub's own is the one text there has always been.
    createDraft: (protect) =>
      `Push this branch and open a draft pull request for it with \`gh pr create --draft\` (use \`glab mr create --draft\` when the origin remote is a GitLab host). Always pass --repo with the repository from \`git remote get-url origin\`, a short title and a body that says what changed and why. Do not merge. Reply with the link when it is open.${protect}`,
    failedChecks: (number) => `\`gh pr checks ${number ?? "<number>"}\` and the failed run's log`,
    readComments: (number) => `\`gh pr view ${number ?? "<number>"} --comments\``,
  },
} as const satisfies ForgeSpec<"github">

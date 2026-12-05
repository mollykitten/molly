import { execFileSync } from "node:child_process"
import path from "node:path"
import { segments } from "./rules.js"

// A commit, a stash pop, a checkout, a reset, a merge or a rebase can bring a file that runs code later (`.husky/pre-push`,
// `.envrc`) into the worktree without a command ever naming it: `git hash-object -w` and `git update-index --cacheinfo` put it in the
// index, `git checkout <branch>` brings it from the branch. The profile stops the write into the worktree (and the tool now says so);
// this finds it before the command runs, so the person is asked. A tripwire that asks git what would change, not a parser.

/** Subcommands that take the files of a commit, the index or a stash into the worktree or into history. */
const REF_COMMANDS = new Set(["checkout", "switch", "reset", "merge", "rebase", "cherry-pick", "pull", "revert", "restore"])

const git = (cwd: string, args: string[]): string | undefined => {
  try {
    return execFileSync("git", ["-C", cwd, "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args], {
      timeout: 2000,
      maxBuffer: 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
    }).toString()
  } catch {
    return undefined
  }
}

const lines = (text: string | undefined) => (text ?? "").split("\n").map((line) => line.trim()).filter(Boolean)

/** The paths, among those a git command in `raw` would change, that `isCodeLoading` names. Empty when git says nothing or is not there. */
export function gitCodeLoading(raw: string, cwd: string, isCodeLoading: (name: string) => boolean): string[] {
  if (!/\bgit\b/.test(raw)) return []
  const found = new Set<string>()
  for (const segment of segments(raw)) {
    if (segment.words[0] !== "git") continue
    let where = cwd
    let i = 1
    while (i < segment.words.length && segment.words[i].startsWith("-")) {
      if (segment.words[i] === "-C" && segment.words[i + 1]) where = path.resolve(where, segment.words[i + 1])
      i += segment.words[i] === "-C" || segment.words[i] === "-c" ? 2 : 1
    }
    const sub = segment.words[i]
    const rest = segment.words.slice(i + 1)
    const add = (names: string[]) => names.filter(isCodeLoading).forEach((name) => found.add(name))
    if (sub === "commit") {
      add(lines(git(where, ["diff", "--cached", "--name-only"])))
      // `-a` takes the tracked files' changes too.
      if (rest.some((word) => /^-[A-Za-z]*a/.test(word) || word === "--all")) add(lines(git(where, ["diff", "--name-only", "HEAD"])))
    } else if (sub === "stash" && (rest[0] === "pop" || rest[0] === "apply" || rest[0] === "branch")) {
      add(lines(git(where, ["stash", "show", "--name-only"])))
    } else if (sub !== undefined && REF_COMMANDS.has(sub)) {
      // What each argument that names a commit would change relative to where HEAD is now.
      for (const word of rest.filter((item) => !item.startsWith("-") && item !== "--").slice(0, 3)) {
        if (git(where, ["rev-parse", "--verify", "--quiet", `${word}^{commit}`]) === undefined) continue
        add(lines(git(where, ["diff", "--name-only", "HEAD", word])))
      }
      // A plain `reset` or `checkout -- <path>` restores from the index or HEAD: nothing new comes in.
    }
  }
  return [...found]
}

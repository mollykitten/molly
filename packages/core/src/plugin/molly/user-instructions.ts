export * as MollyUserInstructions from "./user-instructions.js"

import { realpathSync } from "node:fs"
import path from "node:path"
import { MollyBrand } from "./brand.js"
import { MollyHome } from "./home.js"

/**
 * The user's own standing instructions, `$MOLLY_HOME/AGENTS.md`. Settings can fill it with a copy of what the user
 * wrote for Claude Code, so it may name tools, agents, plugins and a model that Molly does not have. The file is the
 * user's and is never edited: it is shown between clear start and end tags, followed by a short note on reading it.
 */

const NOTE = `How to read the instructions above: they are the user's own and they apply, but they may have been written for another agent app (Claude Code, for example) and brought into Molly. Where they name that app's tools or places, use what Molly has for the same job:
- Bash, or a command with \`run_in_background\`: the shell tool, \`tools.shell\` with \`background\` through \`execute\` in Code Mode;
- \`start_session\` or another way to start a separate session: \`session_start\`;
- Read, Edit, Write and the search tools: Molly's file tools, called through \`execute\` in Code Mode;
- agents in \`~/.claude/agents/\`: Molly's team roles, started with \`subagent\`.
The model you run on is the one the system information names, whatever model the instructions mention. A plugin, MCP server, skill or command they name may not exist here: check your tools and the skill listing before you rely on one, and tell the user when it is missing.`

/** Whether `file` is the user's own instructions file (only in the packaged Molly app, where it is read at all). */
export function owns(file: string, env: Record<string, string | undefined> = process.env) {
  if (!MollyBrand.active()) return false
  const own = MollyHome.instructions(env)
  return same(file, own)
}

function same(a: string, b: string) {
  if (path.resolve(a) === path.resolve(b)) return true
  try {
    return realpathSync(a) === realpathSync(b)
  } catch {
    return false
  }
}

/** The user's instructions between start and end tags, with the note after them. */
export function render(file: { readonly path: string; readonly content: string }) {
  return [
    "# The user's own instructions",
    `<user_instructions source="${file.path}">`,
    file.content.trim(),
    "</user_instructions>",
    "",
    NOTE,
  ].join("\n")
}

export * as LinksPlugin from "./links.js"

import fs from "node:fs"
import path from "node:path"
import { define } from "@opencode/plugin/effect/plugin"
import { Links } from "@opencode/schema/molly-links"
import { Tool } from "@opencode/schema/tool"
import { Effect, Option, Schema } from "effect"
import { Environment } from "../../environment/index.js"
import { Reference } from "../../reference.js"
import { AbsolutePath } from "../../schema.js"
import { PermissionPolicy } from "../../permission/policy.js"
import { Wildcard } from "../../util/wildcard.js"
import { ExtensionsStore } from "./extensions-store.js"
import { JudgeTrust } from "./judge-trust.js"
import { LinksInherit } from "./links-inherit.js"
import { LinksConfig } from "./links-config.js"
import { MollyHome } from "./home.js"

export const PLUGIN_ID = "molly.links"

/** The file tools that may read a trusted linked repo without asking: nothing they do there writes. */
const READ_TOOLS: ReadonlySet<string> = new Set(["read", "grep", "glob", "list"])

/**
 * Whether a shell request (a command line, or the `opencode api <method> <path>` a Code Mode fetch asks as) would reach
 * the slash-command endpoint of the API. It does not parse the command: it reads the text with quoting, `%xx` escapes
 * and a trailing slash undone, and looks for the endpoint's path or its operation name (`opencode api session.command`)
 * anywhere in it, in any order of flags.
 *
 * A second line, not the boundary: it reads text, and text can be built after this check (`cur''l`, a variable, a script
 * file). What keeps an agent away from the API is that its processes have no secret and no route to the port; see
 * docs/molly/security-boundary.md. Do not widen this expecting it to protect anything on its own.
 */
export function reachesCommandApi(resource: string): boolean {
  const texts = [resource]
  try {
    texts.push(decodeURIComponent(resource))
  } catch {}
  return texts.some((text) => {
    const plain = text.replace(/\\\r?\n/g, " ").replace(/["'`\\]/g, " ").toLowerCase()
    // The path is refused whoever speaks it (`curl` to the server too); the operation name only beside `opencode`.
    return /\/api\/session\/[^/\s?#]+\/command(?:[/\s?#]|$)/.test(plain) || (/\bopencode\b/.test(plain) && /\bsession\.command\b/.test(plain))
  })
}

/** The agents that read the rule: the brain and the scout. The others still see the reference list. */
const GUIDED: ReadonlySet<string> = new Set(["molly", "scout"])

const USAGE = [
  "Usage:",
  "  /link <path> [--name <name>] [--role <role>] [--ref <branch>]   link a repo (read access for agents; edits still ask)",
  "  /link <group>                                                   link every repo of a group from ~/.molly/links/groups.json",
  "  /link status                                                    what is linked and whether the file is approved",
  "  /link trust <code>                                              approve .molly/links.json as /link status showed it",
  "  /unlink <name|path|group|all>                                   remove links",
].join("\n")

/** Words of a command line; a pair of quotes keeps a path with spaces together. */
export function words(text: string): string[] {
  return Array.from(text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g), (match) => match[1] ?? match[2] ?? match[3] ?? "")
}

/** The value of `--flag value` or `--flag=value`, and the words left over. */
function flags(list: string[]): { readonly rest: string[]; readonly name?: string; readonly role?: string; readonly ref?: string; readonly error?: string } {
  const out: { name?: string; role?: string; ref?: string } = {}
  const rest: string[] = []
  for (let index = 0; index < list.length; index++) {
    const word = list[index]!
    const match = /^--(name|role|ref)(?:=(.*))?$/.exec(word)
    if (!match) {
      if (word.startsWith("--")) return { rest, error: `Unknown option ${word}.\n${USAGE}` }
      rest.push(word)
      continue
    }
    const key = match[1] as "name" | "role" | "ref"
    const value = match[2] ?? list[++index]
    if (value === undefined || value === "") return { rest, error: `--${key} needs a value.` }
    out[key] = value
  }
  return { rest, ...out }
}

const pathLike = (word: string) => /^[~./\\]/.test(word) || /[\\/]/.test(word)

const label = (repo: Links.Repo) =>
  `${repo.name}${repo.role ? ` (${repo.role})` : ""}  ${repo.path}${repo.branch ? `  @${repo.branch}` : ""}${repo.ref && repo.ref !== repo.branch ? `  pinned ${repo.ref}` : ""}${repo.state === "ok" ? "" : `  [${repo.state}${repo.problem ? `: ${repo.problem}` : ""}]`}`

/** `/link status`, as plain text. */
export function statusText(loaded: LinksConfig.Loaded, groups: ReadonlyArray<string>): string {
  const state = LinksConfig.view(loaded)
  const lines: string[] = []
  if (loaded.file === "none") lines.push(`No linked repos. ${LinksConfig.PROJECT_FILE} does not exist yet; /link <path> creates it.`)
  else if (loaded.file === "invalid") lines.push(loaded.error ?? `${LinksConfig.PROJECT_FILE} is not valid.`)
  else {
    lines.push(`${state.repos.length} linked repo${state.repos.length === 1 ? "" : "s"} (${LinksConfig.PROJECT_FILE}):`)
    for (const repo of state.repos) lines.push(`  ${label(repo)}`)
    if (loaded.trust !== "trusted") {
      const code = (loaded.fingerprint ?? "").slice(0, LinksConfig.CODE_LENGTH)
      lines.push(
        loaded.trust === "changed"
          ? `${LinksConfig.PROJECT_FILE} changed since you approved it, so none of it is used.`
          : `${LinksConfig.PROJECT_FILE} has not been approved, so none of it is used.`,
        `If the list above is what you want, run /link trust ${code}. The code is for this exact text and these exact places: a later change to either needs a new one.`,
      )
    }
  }
  if (groups.length > 0) lines.push(`Groups: ${groups.join(", ")}`)
  return lines.join("\n")
}

export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn("MollyLinksPlugin")(function* (ctx) {
    const directory = ctx.location.directory as string

    const read = () => LinksConfig.load({ directory })

    // What the references and the prompt were last built from, to know when a re-read changes anything.
    let signature = ""
    let active: ReadonlyArray<LinksConfig.Resolved> = []

    const sign = (loaded: LinksConfig.Loaded) => JSON.stringify(loaded.active)

    const rpc = yield* ctx.rpc
      .register(Links.Definition, {
        state: () =>
          Effect.sync(() => {
            const loaded = read()
            const groups = LinksConfig.readGroups()
            return { ...LinksConfig.view(loaded), groups: groups.ok ? Object.keys(groups.groups) : [] }
          }),
      })
      .pipe(Effect.orDie)

    // The references are rebuilt from `active`, the repos of an approved file that are really there.
    yield* ctx.reference.transform((editor) => {
      for (const repo of active)
        editor.add(
          repo.name,
          Reference.LocalSource.make({
            type: "local",
            path: AbsolutePath.make(repo.path),
            description: LinksConfig.describe(repo),
          }),
        )
    })

    /** Re-reads the files; when the usable set (or a branch) changed, rebuilds the references and tells the window. */
    const refresh = Effect.fn("MollyLinksPlugin.refresh")(function* (force = false) {
      const loaded = read()
      const next = sign(loaded)
      if (next === signature && !force) return
      signature = next
      active = loaded.active
      yield* ctx.reference.reload()
      yield* rpc.events.emit("changed", {}).pipe(Effect.ignore)
    })

    yield* refresh(true)

    // A prompt is the moment to notice an edit made since the last one: a new branch, a link added by hand.
    yield* ctx.session.hook("prompt", (event) =>
      Effect.gen(function* () {
        // A call cut short never reports its end; a new prompt starts the session's bookkeeping over.
        for (const [id, call] of calls) if (call.sessionID === String(event.sessionID)) calls.delete(id)
        yield* refresh()
      }).pipe(Effect.ignore),
    )

    // The short rule for the model, only while something is linked. The list itself is in `available_references`.
    yield* ctx.session.hook("context", (event) =>
      Effect.sync(() => {
        if (active.length === 0 || !GUIDED.has(String(event.agent))) return
        const last = event.system.length - 1
        if (last < 0) return
        const part = event.system[last]!
        if (part.text.includes(LinksConfig.GUIDANCE)) return
        event.system[last] = { ...part, text: `${part.text}\n\n${LinksConfig.GUIDANCE}` }
      }),
    )

    // Which file tool asked: a permission request carries the call id, not the tool name. The evaluation event also
    // carries the id of the call that really asked, so a call made from Code (`execute`) is told apart from its
    // neighbours in the same message: each nested call has its own ID, and only its own tool decides.
    const calls = new Map<string, { readonly tool: string; readonly sessionID: string; readonly messageID: string }>()

    const callerOf = (event: { readonly call?: string; readonly source?: { readonly type: string; readonly id?: unknown } }) => {
      const id = event.call ?? (event.source?.type === "tool" ? String(event.source.id) : undefined)
      return id === undefined ? undefined : calls.get(id)?.tool
    }

    /** The directory relative paths are read from: the session's own (after a `cd`), else the project's. */
    const sessionDirectory = Effect.map(Environment.CurrentWorkingDirectory, (cwd) =>
      cwd !== undefined && cwd.environment.local ? String(cwd.absolute) : directory,
    )

    // The repos a write or a move is judged against: the approved list now, and the one the references were built from,
    // so deleting or rewriting the file in the middle of a session does not switch the guard off.
    const guarded = () => {
      const now = read().active
      return [...now, ...active.filter((repo) => !now.some((item) => item.path === repo.path))]
    }

    const isMove = (tool: string) => tool === "cd" || tool.endsWith("session_move") || tool.endsWith("session.move")

    /** What a file tool call points at, in the words of its input; relative paths are read from the project directory. */
    const decodeTarget = Schema.decodeUnknownOption(
      Schema.Struct({ path: Schema.optionalKey(Schema.NullOr(Schema.String)), directory: Schema.optionalKey(Schema.String) }),
    )

    const targetOf = (tool: string, input: unknown, base: string): string | undefined => {
      const fields = Option.getOrUndefined(decodeTarget(input))
      if (fields === undefined) return undefined
      const given = isMove(tool) && tool !== "cd" ? fields.directory : tool === "cd" || tool === "edit" || tool === "write" || READ_TOOLS.has(tool) ? fields.path : undefined
      const written = given?.trim()
      // A path on another machine (`gpu:/work`, `local:/x`) is not one this plugin can judge.
      if (!written || /^[A-Za-z0-9_-]+:[\\/]/.test(written)) return undefined
      return LinksConfig.expand(written, base)
    }

    yield* ctx.tool.hook("execute.before", (event) =>
      Effect.gen(function* () {
        const id = String(event.id)
        calls.set(id, { tool: event.tool, sessionID: String(event.sessionID), messageID: String(event.messageID) })
        // A call this hook refuses never reaches `execute.after`, so it forgets the call itself.
        const refuse = (message: string) => {
          calls.delete(id)
          return new Tool.Error({ message })
        }
        const target = targetOf(event.tool, event.input, yield* sessionDirectory)
        if (target === undefined) return
        const repos = guarded()
        if (repos.length === 0) return
        // Moving the session into a linked repo would turn it into the session's own: its paths become relative, and the
        // edit card would no longer see them. A session for that repo is the way to work in it.
        if (isMove(event.tool)) {
          const hit = LinksConfig.touches(repos, target)
          if (hit)
            return yield* refuse(
              `${hit.name} is a linked repo, read-only context for this session. Moving here into it is not allowed; start a session in that repo to work there.`,
            )
          return
        }
        const { written, actual } = LinksConfig.lead(repos, target)
        // A write that reaches a linked repo through an alias (a symlink in the worktree, another spelling of the path).
        if ((event.tool === "edit" || event.tool === "write") && actual && !written)
          return yield* refuse(
            `${target} leads into ${actual.name}, a linked repo that is read-only for this session. Write in the current repo, or start a session in that repo.`,
          )
        // A read that starts inside a linked repo and leaves it (a symlink to a file elsewhere).
        if (READ_TOOLS.has(event.tool) && written && !actual)
          return yield* refuse(
            `${target} is a link that leads out of ${written.name}. Linked repos are read for what they hold; open the real path with its own approval.`,
          )
      }),
    )
    yield* ctx.tool.hook("execute.after", (event) => Effect.sync(() => void calls.delete(String(event.id))))

    /**
     * Reads inside a trusted linked repo by the file tools need no card. Everything that could write there asks, with
     * a message that says why: editing, and `cd` (after it, paths in the repo are relative and look like the project's).
     * Never loosens a deny, and never lets anything but the read tools through; the sandbox and the classifier run after
     * this hook and still tighten what they must. An `ask` the user wrote for a named path stays an ask.
     *
     * Every resource of an edit, from any tool (edit, write, patch, the generate tools), is read from the session's own
     * directory and followed to where it really leads, so a symlink in the worktree or a path relative to a directory
     * the session has moved to does not hide a linked repo. The files that hold the user's approvals are never written.
     */
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.gen(function* () {
        if (event.effect === "deny") return
        // A slash command is the user's: `/link trust` approves what an agent may read. The code is not a secret an agent
        // lacks, so the way to the command through the API (a Code Mode `opencode://` fetch, or `opencode api` in a shell)
        // is refused here as well, whatever the body says. This catches the plain cases and tells the agent why; the API
        // itself is closed to agent processes by the launch secret and the sandbox's port rule.
        if (event.action === "shell" && event.resources.some(reachesCommandApi)) {
          event.effect = "deny"
          event.message = "Slash commands are run by the user, not through the API by an agent."
          return
        }
        // Settings > Extensions is the user's too: adding an MCP server starts any command at once and keeps it across
        // restarts, and approving a project's servers is what lets a repository run its own.
        if (event.action === "shell" && event.resources.some((resource) => ExtensionsStore.reachesRpc(resource) || ExtensionsStore.reachesMcpApi(resource))) {
          event.effect = "deny"
          event.message = "Extensions (MCP servers, plugins, skills) are changed by the user, from Settings, not through the API by an agent."
          return
        }
        if (event.action !== "external_directory" && event.action !== "edit") return
        const base = yield* sessionDirectory
        if (event.action === "edit") {
          const store = event.resources.map((resource) => LinksConfig.protectedStore(resource, base)).find((hit) => hit !== undefined)
          if (store) {
            event.effect = "deny"
            event.message = `${store} is molly's own data: your approvals, settings and spend caps. Only you change it, from Settings, with the slash commands or by hand.`
            return
          }
        }
        const repos = event.action === "edit" ? guarded() : read().active
        if (repos.length === 0) return
        if (event.action === "edit") {
          const reached = event.resources.map((resource) => LinksConfig.lead(repos, LinksConfig.expand(resource.replace(/\/\*{1,2}$/, ""), base)))
          const first = reached.map((item) => item.written ?? item.actual).find((hit) => hit !== undefined)
          if (!first) return
          // Through an alias the path is not the repo's own spelling: the call is refused before it runs, and a request
          // that still gets here is denied for the same reason.
          if (reached.some((item) => item.actual && !item.written)) {
            event.effect = "deny"
            event.message = `This path leads into ${first.name}, a linked repo that is read-only for this session. Write in the current repo, or start a session in that repo.`
            return
          }
          event.effect = "ask"
          event.message = `This edits ${first.name}${first.role ? ` (${first.role})` : ""}, a linked repo outside this session's worktree. Linked repos are read-only unless you allow it.`
          return
        }
        const hits = event.resources.map((resource) => LinksConfig.owner(repos, resource))
        const first = hits.find((hit) => hit !== undefined)
        if (!first || !hits.every((hit) => hit !== undefined)) return
        const tool = callerOf(event)
        if (tool !== undefined && READ_TOOLS.has(tool) && event.effect === "ask") {
          // A rule the user wrote for a path or a glob is theirs; only the agent's blanket default is relaxed.
          const named = (event.scoped ?? []).some(
            (rule) => rule.effect === "ask" && event.resources.some((resource) => Wildcard.match(resource, rule.resource, PermissionPolicy.ignoresCase(event.action, resource))),
          )
          if (!named) event.effect = "allow"
        } else if (tool === "cd" && event.effect === "allow") {
          // Working in a linked repo moves the session's own directory there; the user decides that.
          event.effect = "ask"
          event.message = `Moving this session into ${first.name}, a linked repo. Files there are outside this session's worktree.`
        }
      }),
    )

    // --- commands -----------------------------------------------------------------------------------------------
    const fail = (text: string) => Effect.fail(new Error(text))

    // A command that changes what may be read (`/link`, `/unlink`, `/link trust`) is the user's. An agent can reach the
    // endpoint through a tool (a fetch with the server's password, a program that outlives its call is the sandbox's to
    // stop), and a tool call is always in flight when it does. So these wait for the project to be idle.
    const busy = () =>
      calls.size > 0
        ? fail(
            "An agent is running a tool in this project, so this waits: commands that change what it may read run only when it is idle. Try again when it has stopped (a prompt or an interrupt clears a call that never ended).",
          )
        : undefined

    const writeFile = (file: string, text: string) =>
      Effect.try({
        try: () => {
          fs.mkdirSync(path.dirname(file), { recursive: true })
          fs.writeFileSync(file, text)
        },
        catch: (error) => new Error(`Could not write ${file}: ${error instanceof Error ? error.message : String(error)}`),
      })

    /** The file as it stands now, or an error that stops the command: a file that cannot be read is never overwritten. */
    const current = () => {
      const loaded = read()
      return loaded.file === "invalid"
        ? ({ ok: false, error: loaded.error ?? `${LinksConfig.PROJECT_FILE} is not valid.` } as const)
        : ({ ok: true, loaded } as const)
    }

    // Approves a file the user just wrote through a command, unless it already held entries they had not approved.
    const store = (before: LinksConfig.Loaded, repos: ReadonlyArray<LinksConfig.Entry>) =>
      Effect.gen(function* () {
        const text = LinksConfig.render(repos)
        yield* writeFile(path.join(directory, LinksConfig.PROJECT_FILE), text)
        if (before.file === "none" || before.trust === "trusted")
          yield* approve(read().fingerprint ?? "")
        yield* refresh(true)
      })

    // Approves the file as it is on the disk now: its text and where its entries lead.
    const approve = (fingerprint: string) =>
      writeFile(
        LinksConfig.trustFile(),
        JudgeTrust.render(JudgeTrust.approve(LinksConfig.readTrust(), directory, fingerprint)),
      )

    const link = Effect.fn("MollyLinksPlugin.link")(function* (list: string[]) {
      const wait = busy()
      if (wait) return yield* wait
      const first = current()
      if (!first.ok) return yield* fail(first.error)
      const before = first.loaded
      const groups = LinksConfig.readGroups()
      const options = flags(list)
      if (options.error) return yield* fail(options.error)
      const target = options.rest[0]
      if (target === undefined || options.rest.length > 1) return yield* fail(USAGE)

      let added: LinksConfig.Entry[]
      if (!pathLike(target)) {
        if (!groups.ok) return yield* fail(groups.error)
        const group = Object.hasOwn(groups.groups, target) ? groups.groups[target] : undefined
        if (!group)
          return yield* fail(
            `No group "${target}" in ${path.join(MollyHome.links(), LinksConfig.GROUPS_FILE)}${Object.keys(groups.groups).length ? ` (groups: ${Object.keys(groups.groups).join(", ")})` : ""}. For a directory, write a path such as ./${target} or ~/dev/${target}.`,
          )
        added = [...group]
      } else {
        const written = LinksConfig.tilde(LinksConfig.expand(target, directory))
        const made = LinksConfig.make({ path: written, name: options.name, role: options.role, ref: options.ref })
        if (!made.ok) return yield* fail(made.error)
        added = [made.entry]
      }

      // Every repo is checked on the disk before anything is written.
      const problems = added.flatMap((item) => {
        const result = LinksConfig.resolve(item, { directory })
        return result.state === "ok" ? [] : [result.problem ?? `${item.path} cannot be linked.`]
      })
      if (problems.length > 0) return yield* fail(`Nothing was linked.\n${problems.map((line) => `  ${line}`).join("\n")}`)

      const existing = before.file === "ok" ? (LinksConfig.parseProject(before.text ?? "") as { ok: true; repos: ReadonlyArray<LinksConfig.Entry> }).repos : []
      const addedPaths = new Set(added.map((item) => LinksConfig.resolve(item, { directory }).path))
      // A repo linked again replaces its old entry, under the same name or the same directory.
      const kept = existing.filter(
        (item) => !added.some((next) => next.name === item.name) && !addedPaths.has(LinksConfig.resolve(item, { directory }).path),
      )
      const merged = [...kept, ...added]
      if (merged.length > LinksConfig.MAX_REPOS)
        return yield* fail(`At most ${LinksConfig.MAX_REPOS} repos can be linked. Remove one with /unlink first.`)
      yield* store(before, merged)
      if (before.file !== "none" && before.trust !== "trusted")
        return yield* fail(
          `Linked ${added.map((item) => item.name).join(", ")}, but ${LinksConfig.PROJECT_FILE} also held entries you have not approved, so nothing in it is used yet. Check them with /link status, then run /link trust.`,
        )
    })

    const unlink = Effect.fn("MollyLinksPlugin.unlink")(function* (list: string[]) {
      const wait = busy()
      if (wait) return yield* wait
      const first = current()
      if (!first.ok) return yield* fail(first.error)
      const before = first.loaded
      const target = list[0]
      if (target === undefined || list.length > 1) return yield* fail(USAGE)
      if (before.file === "none") return yield* fail("Nothing is linked.")
      const existing = (LinksConfig.parseProject(before.text ?? "") as { ok: true; repos: ReadonlyArray<LinksConfig.Entry> }).repos
      let drop: (item: LinksConfig.Entry) => boolean
      if (target === "all") drop = () => true
      else if (pathLike(target)) {
        const wanted = LinksConfig.realish(LinksConfig.expand(target, directory))
        drop = (item) => LinksConfig.realish(LinksConfig.expand(item.path, directory)) === wanted
      } else {
        const groups = LinksConfig.readGroups()
        const group = groups.ok && Object.hasOwn(groups.groups, target) ? groups.groups[target] : undefined
        if (existing.some((item) => item.name === target)) drop = (item) => item.name === target
        else if (group) drop = (item) => group.some((member) => member.name === item.name || LinksConfig.realish(LinksConfig.expand(member.path, directory)) === LinksConfig.realish(LinksConfig.expand(item.path, directory)))
        else return yield* fail(`"${target}" is not linked. Linked: ${existing.map((item) => item.name).join(", ") || "none"}.`)
      }
      const kept = existing.filter((item) => !drop(item))
      if (kept.length === existing.length) return yield* fail(`"${target}" is not linked. Linked: ${existing.map((item) => item.name).join(", ") || "none"}.`)
      if (kept.length === 0) {
        yield* Effect.try({
          try: () => fs.rmSync(path.join(directory, LinksConfig.PROJECT_FILE), { force: true }),
          catch: (error) => new Error(`Could not remove ${LinksConfig.PROJECT_FILE}: ${error instanceof Error ? error.message : String(error)}`),
        })
        // The approval goes with the file: the same text written again later is not the user's.
        yield* writeFile(LinksConfig.trustFile(), JudgeTrust.render(JudgeTrust.forget(LinksConfig.readTrust(), directory)))
        yield* refresh(true)
        return
      }
      yield* store(before, kept)
    })

    /** `/link trust <code>`: approves the file only if it still has the text `/link status` showed (its code is the start of the hash). */
    const trust = Effect.fn("MollyLinksPlugin.trust")(function* (code: string | undefined) {
      const wait = busy()
      if (wait) return yield* wait
      const loaded = read()
      if (loaded.file === "none") return yield* fail(`No ${LinksConfig.PROJECT_FILE} to approve.`)
      if (loaded.file === "invalid") return yield* fail(loaded.error ?? `${LinksConfig.PROJECT_FILE} is not valid.`)
      const current = loaded.fingerprint ?? ""
      if (code === undefined || code.length < LinksConfig.CODE_LENGTH || !current.startsWith(code.toLowerCase()))
        return yield* fail(
          code === undefined
            ? `Read the file first: /link status shows what it lists and its code. Then run /link trust <code>.`
            : `The code does not match ${LinksConfig.PROJECT_FILE} as it is now (it may have changed since you read it). Run /link status again.`,
        )
      yield* approve(current)
      yield* refresh(true)
    })

    /** A sub-session in a worktree of its own takes its parent's links; they are changed in the parent, and approved there. */
    const owned = () =>
      LinksInherit.parentOf(directory) === undefined
        ? undefined
        : fail("The links of this session are its parent session's: change them there. Nothing was written here.")

    const status = () => {
      const groups = LinksConfig.readGroups()
      return fail(statusText(read(), groups.ok ? Object.keys(groups.groups) : []))
    }

    yield* ctx.command.transform((editor) => {
      editor.add({
        name: "link",
        description: "link another repo so agents can read it [<path>|<group>|status|trust]",
        execute: (input) => {
          const list = words(input.prompt.text.trim())
          const verb = list[0]?.toLowerCase()
          if (verb === undefined || verb === "status" || verb === "list") return status()
          if (verb === "trust") return owned() ?? trust(list[1])
          return owned() ?? link(list)
        },
      })
      editor.add({
        name: "unlink",
        description: "remove a linked repo [<name>|<path>|<group>|all]",
        execute: (input) => owned() ?? unlink(words(input.prompt.text.trim())),
      })
    })
  }),
})

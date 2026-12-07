export * as SidebarPlugin from "./sidebar.js"

import { define } from "@opencode/plugin/effect/plugin"
import { MollySidebar } from "@opencode/schema/molly-sidebar"
import { inArray } from "drizzle-orm"
import { Effect, Semaphore, Stream } from "effect"
import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Database } from "../../database/database.js"
import { Flag } from "../../flag.js"
import { Session } from "../../session.js"
import { SessionSearch } from "../../session/search.js"
import { SessionSearchIndex } from "../../session/search-index.js"
import { SessionTable } from "../../session/sql.js"
import { MollyHome } from "./home.js"
import { SidebarSearch } from "./sidebar-search.js"
import { SidebarStore } from "./sidebar-store.js"

export const PLUGIN_ID = "molly.sidebar"
export const FILE = "state.json"

/** `$MOLLY_HOME/sidebar/state.json`, resolved on every call so a changed `MOLLY_HOME` is picked up. */
export const stateFile = () => path.join(MollyHome.sidebar(), FILE)

/**
 * Whether a shell request would reach this plugin's RPC. Text, not a boundary (`docs/molly/security-boundary.md`): it
 * turns a plain attempt into a refusal with a reason. What keeps an agent from the RPC is that the API is out of its
 * reach, and that the RPC route is not on Code Mode's list.
 */
export function reachesApi(resource: string): boolean {
  const texts = [resource]
  try {
    texts.push(decodeURIComponent(resource))
  } catch {}
  return texts.some((text) => {
    const plain = text
      .replace(/\\\r?\n/g, " ")
      .replace(/["'`\\]/g, " ")
      .replace(/\/{2,}/g, "/")
      .toLowerCase()
    return (
      /\/api\/rpc\/molly\.sidebar\/[a-z]/.test(plain) ||
      (/\bopencode\b/.test(plain) && /\brpc\.call\b/.test(plain) && plain.includes("molly.sidebar"))
    )
  })
}

export interface Result<A> {
  readonly value: A
  /** Whether the call wrote the file; a no-op leaves it alone and needs no `changed` event. */
  readonly changed: boolean
}

// A missing file is an empty sidebar; any other read error (permissions, a directory in the way) is not, because the
// next write would replace what could not be read.
const load = (target: string) =>
  Effect.tryPromise(() =>
    readFile(target, "utf8").catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined
      throw error
    }),
  ).pipe(Effect.map(SidebarStore.decodeState), Effect.orDie)

const save = (target: string, state: SidebarStore.State) =>
  Effect.tryPromise(async () => {
    await mkdir(path.dirname(target), { recursive: true })
    const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, SidebarStore.encodeState(state), { mode: 0o600 })
      await rename(temporary, target)
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined)
      throw error
    }
  }).pipe(Effect.orDie)

// One lock for the file, whichever folder a session runs in: the plugin starts once per location, and they all write one file.
const lock = Semaphore.makeUnsafe(1)

/**
 * The sidebar's file. Every change reads the file, applies a pure step from `SidebarStore` and writes the result back,
 * all under one lock, so concurrent calls do not overwrite each other. Reads take no lock: the file is always replaced
 * whole.
 */
export function make(target: () => string = stateFile) {
  const change = <A>(step: (state: SidebarStore.State) => SidebarStore.Created<A>) =>
    Effect.gen(function* () {
      const file = target()
      const state = yield* load(file)
      const next = step(state)
      const changed = next.state !== state
      if (changed) yield* save(file, next.state)
      return { value: next.value, changed } satisfies Result<A>
    }).pipe(Semaphore.withPermit(lock))

  const only = (step: (state: SidebarStore.State) => SidebarStore.State) =>
    change((state) => ({ state: step(state), value: true }))

  return {
    state: () => load(target()),
    createSection: (name: string) => change((state) => SidebarStore.createSection(state, name, `sec_${randomUUID()}`)),
    renameSection: (id: string, name: string) => change((state) => SidebarStore.renameSection(state, id, name)),
    collapseSection: (id: string, collapsed: boolean) =>
      change((state) => SidebarStore.collapseSection(state, id, collapsed)),
    removeSection: (id: string) => change((state) => SidebarStore.removeSection(state, id)),
    reorderSections: (ids: ReadonlyArray<string>) => only((state) => SidebarStore.reorderSections(state, ids)),
    move: (sessionIDs: ReadonlyArray<string>, sectionID: string | null) =>
      change((state) => SidebarStore.move(state, sessionIDs, sectionID)),
    pin: (sessionIDs: ReadonlyArray<string>, pinned: boolean) =>
      only((state) => SidebarStore.pin(state, sessionIDs, pinned)),
    setUnread: (sessionIDs: ReadonlyArray<string>, unread: boolean) =>
      only((state) => SidebarStore.setUnread(state, sessionIDs, unread)),
    forget: (sessionIDs: ReadonlyArray<string>) => only((state) => SidebarStore.forget(state, sessionIDs)),
    archived: (sessionIDs: ReadonlyArray<string>) => only((state) => SidebarStore.archived(state, sessionIDs)),
  }
}

/**
 * The search behind the `search` method: the index's answer for the query, each match with the words to highlight, and
 * how far the index has got. The index is upstream's `SessionSearch`; it lists at most 20 sessions, up to 3 matches each, and
 * ranks by relevance.
 */
export const findIn = (deps: {
  readonly search: SessionSearch.Interface
  readonly db: Database.Interface["db"]
  readonly enabled: () => boolean
}) => {
  const { search, db } = deps
  return (input: MollySidebar.Search): Effect.Effect<MollySidebar.SearchOutput> =>
    Effect.gen(function* () {
      const expression = SidebarSearch.expression(input.query)
      if (!expression || !deps.enabled())
        return { status: "off", results: [], truncated: false } satisfies MollySidebar.SearchOutput

      const state = yield* SessionSearchIndex.state(db)
      const ready = SessionSearchIndex.current(state) ? state : undefined
      // No state yet: the flag is on and the build has not made its first write.
      const building = ready === undefined || ready.status === "building"
      if (ready?.status === "failed")
        return { status: "off", results: [], truncated: false } satisfies MollySidebar.SearchOutput
      const progress = building
        ? ready && ready.total > 0
          ? Math.min(1, ready.processed / ready.total)
          : 0
        : undefined

      const limit = Math.max(1, Math.min(LIMIT, Math.floor(input.limit ?? LIMIT)))
      const found = yield* search
        .search({
          query: expression,
          limit,
          ...(input.directory === undefined ? {} : { directory: input.directory }),
          subagents: input.subagents ?? false,
        })
        .pipe(Effect.catchTag("SessionSearch.IndexUnavailableError", () => Effect.succeed(undefined)))
      if (!found) return { status: "off", results: [], truncated: false } satisfies MollySidebar.SearchOutput

      const rows = found.results ?? []
      const archived =
        rows.length === 0
          ? new Set<string>()
          : new Set(
              (yield* db
                .select({ id: SessionTable.id, archived: SessionTable.time_archived })
                .from(SessionTable)
                .where(
                  inArray(
                    SessionTable.id,
                    rows.map((row) => row.sessionID),
                  ),
                )
                .all()
                .pipe(Effect.orDie))
                .filter((row) => row.archived !== null)
                .map((row) => String(row.id)),
            )

      return {
        status: building ? "building" : "ready",
        ...(progress === undefined ? {} : { progress }),
        results: rows.map((row) => ({
          sessionID: String(row.sessionID),
          title: row.title,
          directory: row.directory,
          updated: row.updated,
          ...(row.parentID === undefined ? {} : { parentID: String(row.parentID) }),
          archived: archived.has(String(row.sessionID)),
          matches: row.matches.map((match) => ({
            ...(match.messageID === undefined ? {} : { messageID: String(match.messageID) }),
            type: match.type,
            time: match.time,
            snippet: match.snippet,
            ranges: SidebarSearch.ranges(match.snippet, input.query),
          })),
        })),
        truncated: rows.length >= limit,
      } satisfies MollySidebar.SearchOutput
    })
}

/** The most sessions a search lists: the cap of the index's own search. */
const LIMIT = MollySidebar.MAX_RESULTS

/**
 * Molly's sidebar for many sessions: sections, pins and manual unread marks in one local file under `MOLLY_HOME`, a bulk
 * archive, and a search over the transcripts that Core's session search index answers (the index is upstream's; this adds
 * nothing to it). Everything is behind the `molly.sidebar` RPC, for the window.
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const sessions = yield* Session.Service
    const search = yield* SessionSearch.Service
    const flags = yield* Flag.Service
    const db = (yield* Database.Service).db
    const sidebar = make()

    // The handlers are registered before the emitter exists, so they reach it through this reference.
    let publish: Effect.Effect<void> = Effect.void
    const after = <A>(result: Result<A>) => (result.changed ? publish : Effect.void).pipe(Effect.as(result.value))

    const refuse = <E>(
      call: { readonly error: (type: "invalid", message: string, data: { readonly message: string }) => E },
      message: string,
    ) => Effect.fail(call.error("invalid", message, { message }))

    // A session that is deleted takes its section, pin and mark with it; an archived one keeps its section but loses the other two.
    yield* ctx.event.subscribe({ types: ["session.deleted", "session.archived"] }).pipe(
      Stream.runForEach((event) =>
        (event.type === "session.deleted"
          ? sidebar.forget([String(event.data.sessionID)])
          : sidebar.archived([String(event.data.sessionID)])
        ).pipe(
          Effect.flatMap(after),
          Effect.catchCause((cause) =>
            Effect.logWarning("could not update the sidebar after a session changed", { cause }),
          ),
        ),
      ),
      Effect.forkScoped,
    )

    // The permission hook: an agent's plain attempt at this RPC is refused with a reason. (A text check, not the boundary.)
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.sync(() => {
        if (event.action === "shell" && event.effect !== "deny" && event.resources.some(reachesApi)) {
          event.effect = "deny"
          event.message =
            "The sidebar's sections, pins and marks are the user's to change in the app, not through the API by an agent."
        }
      }).pipe(Effect.ignore),
    )

    const find = findIn({ search, db, enabled: () => flags.current().sqlite_fts.enabled })

    const rpc = yield* ctx.rpc
      .register(MollySidebar.Definition, {
        state: () => sidebar.state(),
        "section.create": ({ name }, call) =>
          sidebar.createSection(name).pipe(
            Effect.flatMap(after),
            Effect.flatMap((section) =>
              section ? Effect.succeed(section) : refuse(call, `At most ${MollySidebar.MAX_SECTIONS} sections.`),
            ),
          ),
        "section.rename": ({ id, name }) =>
          sidebar.renameSection(id, name).pipe(
            Effect.flatMap(after),
            Effect.map((ok) => ({ ok })),
          ),
        "section.collapse": ({ id, collapsed }) =>
          sidebar.collapseSection(id, collapsed).pipe(
            Effect.flatMap(after),
            Effect.map((ok) => ({ ok })),
          ),
        "section.remove": ({ id }) =>
          sidebar.removeSection(id).pipe(
            Effect.flatMap(after),
            Effect.map((removed) => ({ removed })),
          ),
        "section.reorder": ({ ids }) =>
          sidebar.reorderSections(ids).pipe(
            Effect.flatMap(after),
            Effect.map((ok) => ({ ok })),
          ),
        "session.move": ({ sessionIDs, sectionID }, call) =>
          sidebar.move(sessionIDs, sectionID).pipe(
            Effect.flatMap(after),
            Effect.flatMap((ok) => (ok ? Effect.succeed({ ok }) : refuse(call, "No such section."))),
          ),
        "session.pin": ({ sessionIDs, pinned }) =>
          sidebar.pin(sessionIDs, pinned).pipe(
            Effect.flatMap(after),
            Effect.map((ok) => ({ ok })),
          ),
        "session.unread": ({ sessionIDs, unread }) =>
          sidebar.setUnread(sessionIDs, unread).pipe(
            Effect.flatMap(after),
            Effect.map((ok) => ({ ok })),
          ),
        "session.archive": ({ sessionIDs }) =>
          Effect.forEach(
            sessionIDs.filter((id, index) => sessionIDs.indexOf(id) === index),
            (sessionID) =>
              sessions.archive(sessionID as never).pipe(
                Effect.as({ sessionID, ok: true } satisfies MollySidebar.ArchiveOutcome),
                Effect.catchCause((cause) =>
                  Effect.logWarning("could not archive a session", { sessionID, cause }).pipe(
                    Effect.as({
                      sessionID,
                      ok: false,
                      message: "The session could not be archived.",
                    } satisfies MollySidebar.ArchiveOutcome),
                  ),
                ),
              ),
            { concurrency: 1 },
          ).pipe(Effect.map((outcomes) => ({ outcomes }))),
        search: (input) => find(input),
      })
      .pipe(Effect.orDie)

    publish = rpc.events
      .emit("changed", {})
      .pipe(Effect.catchCause((cause) => Effect.logWarning("failed to publish a sidebar change", { cause })))
  }),
})

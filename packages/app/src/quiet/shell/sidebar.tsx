import { Key } from "@solid-primitives/keyed"
import { createEffect, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js"
import { relativeTime } from "@/automations/format"
import { useLanguage } from "@/runtime/i18n/language"
import { parseProjectKey } from "../adapter/project-key"
import { requestProjectSettings } from "../projects/open"
import {
  Button,
  IconButton,
  Menu,
  NavGroup,
  NavMore,
  NavNote,
  NavResults,
  NavScroll,
  NavSearch,
  NavSection,
  SearchResult,
  SelectionBar,
  TextField,
} from "@molly/quiet-kit"
import { MoreIcon } from "@molly/quiet-kit/icons"
import type { QuietArchive, QuietNav, QuietNavActions, QuietNavGroup, QuietSearch, QuietSidebarActions } from "./model"
import { ArchivedRow, SessionBranch, SessionRow } from "./sessions"

type Groups = Extract<QuietNav, { type: "groups" }>

const GROUP_QUIET = { pinned: "pinned", section: "section", project: "group" } as const

/** An inline name field: a section's new name, or a new section's. Enter keeps it, Escape or an empty name drops it. */
function NameField(props: { initial: string; onDone: (name: string | undefined) => void }) {
  const language = useLanguage()
  const [value, setValue] = createSignal(props.initial)

  return (
    <TextField
      variant="underline"
      width="fill"
      label={language.t("quiet.sidebar.section.name")}
      placeholder={language.t("quiet.sidebar.section.name")}
      value={value()}
      onInput={setValue}
      autofocus
      autoselect
      maxLength={80}
      quiet="sectionName"
      onCommit={(name) => props.onDone(name.trim() || undefined)}
      onCancel={() => props.onDone(undefined)}
    />
  )
}

/** The rows of one group: a session, or a session with the sub-sessions it started. */
function Rows(props: { group: QuietNavGroup; nav: Groups; actions: QuietNavActions }) {
  const side = () => props.actions.sidebar

  return (
    <>
      {/* Keyed by session, so a fold or a status change updates a row instead of remounting it (and its focus). */}
      <Key each={props.group.sessions} by={(session) => session.key}>
        {(session) => (
          <Show
            when={session().children?.length ? session().children : undefined}
            fallback={<SessionRow session={session()} actions={props.actions} sections={props.nav.sections} />}
          >
            {(rows) => <SessionBranch session={session()} rows={rows()} actions={props.actions} sections={props.nav.sections} />}
          </Show>
        )}
      </Key>
      <Show when={(props.group.hidden ?? 0) > 0 || props.group.expanded}>
        <NavMore onClick={() => side()?.expandGroup(props.group.key)}>
          <MoreLabel group={props.group} />
        </NavMore>
      </Show>
    </>
  )
}

function MoreLabel(props: { group: QuietNavGroup }) {
  const language = useLanguage()

  return <>{props.group.expanded ? language.t("quiet.sidebar.less") : language.t("quiet.sidebar.more", { count: props.group.hidden ?? 0 })}</>
}

/** One group of the list: a heading that folds (a section's with a menu), or, for a list that cannot fold, the plain heading. */
function GroupBlock(props: { group: QuietNavGroup; nav: Groups; actions: QuietNavActions; renaming: string | undefined; onRename: (key: string | undefined) => void }) {
  const language = useLanguage()
  const side = () => props.actions.sidebar

  // A project's settings, in Settings → Projects. Not for the legacy shared `global` group nor for the group of sessions
  // whose project is gone; a folder without git has a project of its own and gets the item.
  const projectSettings = () => {
    const named = parseProjectKey(props.group.key)

    if (!named || named.projectID === "global" || named.server === "missing") return []

    return [
      {
        label: language.t("quiet.projects.place.settings"),
        onSelect: () => {
          requestProjectSettings(named.projectID)
          props.actions.settings("projects")
        },
      },
    ]
  }

  const title = () => [props.group.name, props.group.host].filter(Boolean).join(" · ")

  // A section is renamed or removed; a project starts a session in it (what Home's list of projects did before).
  const menu = (actions: QuietSidebarActions) => {
    const label = language.t("quiet.sidebar.section.menu")

    if (props.group.kind === "section")
      return {
        label,
        items: [
          { label: language.t("quiet.sidebar.section.rename"), onSelect: () => props.onRename(props.group.key) },
          { label: language.t("quiet.sidebar.section.remove"), tone: "danger" as const, onSelect: () => actions.removeSection(props.group.key) },
        ],
      }

    if (props.group.kind === "project")
      return { label, items: [{ label: language.t("quiet.sidebar.project.new"), onSelect: () => props.actions.openProject(props.group.key) }, ...projectSettings()] }

    return undefined
  }

  return (
    <Show
      when={props.group.collapsed !== undefined && side()}
      fallback={
        <NavGroup label={title()}>
          <Rows group={props.group} nav={props.nav} actions={props.actions} />
        </NavGroup>
      }
    >
      {(actions) => (
        <NavSection
          quiet={GROUP_QUIET[props.group.kind ?? "project"]}
          title={title()}
          count={props.group.total}
          expanded={!props.group.collapsed}
          onToggle={() => actions().toggleGroup(props.group.key)}
          listLabel={language.t("quiet.sidebar.list", { name: title() })}
          menu={menu(actions())}
          edit={
            props.renaming === props.group.key ? (
              <NameField
                initial={props.group.name}
                onDone={(name) => {
                  props.onRename(undefined)

                  if (name && name !== props.group.name) actions().renameSection(props.group.key, name)
                }}
              />
            ) : undefined
          }
        >
          <Rows group={props.group} nav={props.nav} actions={props.actions} />
        </NavSection>
      )}
    </Show>
  )
}

/**
 * The Archive section at the foot of the list, folded by default. Open, it lists every server's archived sessions, newest
 * archived first; a row opens its session, and its menu brings it back to its project.
 */
function ArchiveSection(props: { archive: QuietArchive; actions: QuietNavActions }) {
  const language = useLanguage()

  return (
    // The outer scope: when the last row leaves, the focus goes to the section's heading, not the page.
    <div style={{ display: "contents" }} data-focus-scope="">
      <NavSection
        quiet="archive"
        title={language.t("quiet.sidebar.archive.title")}
        expanded={props.archive.open}
        onToggle={() => props.actions.sidebar?.toggleArchive()}
        listLabel={language.t("quiet.sidebar.archive.list")}
      >
        <Switch>
          <Match when={props.archive.note === "loading"}>
            <NavNote>{language.t("quiet.sidebar.archive.loading")}</NavNote>
          </Match>
          <Match when={props.archive.note === "failed"}>
            <NavNote tone="warn">{language.t("quiet.sidebar.archive.failed")}</NavNote>
          </Match>
          <Match when={props.archive.note === "empty"}>
            <NavNote>{language.t("quiet.sidebar.archive.empty")}</NavNote>
          </Match>
          <Match when={true}>
            {/* A row that is unarchived leaves; the focus goes to the next one. */}
            <div style={{ display: "contents" }} data-focus-scope="">
              <Key each={props.archive.rows} by={(row) => row.key}>
                {(row) => <ArchivedRow row={row()} actions={props.actions} />}
              </Key>
            </div>
          </Match>
        </Switch>
      </NavSection>
    </div>
  )
}

/** What a search found, or why it found nothing. The rows open the session at the message the words were found in. */
function SearchPanel(props: { search: QuietSearch; actions: QuietNavActions }) {
  const language = useLanguage()
  let field: HTMLInputElement | undefined

  return (
    <NavScroll quiet="searchResults">
      <Switch>
        <Match when={props.search.status === "off"}>
          <NavNote>{language.t("quiet.sidebar.search.off")}</NavNote>
        </Match>
        <Match when={props.search.status === "failed"}>
          <NavNote tone="warn">{language.t("quiet.sidebar.search.failed")}</NavNote>
        </Match>
        <Match when={props.search.results.length === 0 && props.search.status === "searching"}>
          <NavNote>{language.t("quiet.sidebar.search.searching")}</NavNote>
        </Match>
        <Match when={props.search.results.length === 0 && props.search.status !== "building"}>
          <NavNote>{language.t("quiet.sidebar.search.empty", { query: props.search.query.trim() })}</NavNote>
        </Match>
        <Match when={true}>
          <Show when={props.search.status === "building"}>
            <NavNote tone="warn">
              {language.t("quiet.sidebar.search.building", { percent: Math.round((props.search.progress ?? 0) * 100) })}
            </NavNote>
          </Show>
          <NavResults label={language.t("quiet.sidebar.search.results")} onExit={() => field?.focus()}>
            {/* Keyed by session, so a hit that is unarchived updates in place and keeps the focus. */}
            <Key each={props.search.results} by={(row) => row.key}>
              {(row) => (
                <SearchResult
                  quiet="searchResult"
                  title={row().title}
                  titleRanges={row().titleRanges}
                  snippet={row().snippet}
                  snippetRanges={row().snippetRanges}
                  dim={row().archived}
                  meta={[row().project, relativeTime(row().time, language), row().archived ? language.t("quiet.sidebar.search.archived") : undefined]
                    .filter(Boolean)
                    .join(" · ")}
                  action={
                    row().archived && props.actions.sidebar
                      ? {
                          label: language.t("quiet.sidebar.row.unarchive"),
                          busy: row().busy,
                          onClick: () => props.actions.sidebar?.unarchive(row().key),
                        }
                      : undefined
                  }
                  onClick={() => props.actions.sidebar?.openResult(row())}
                />
              )}
            </Key>
          </NavResults>
          <Show when={props.search.truncated}>
            <NavNote>{language.t("quiet.sidebar.search.truncated", { count: props.search.results.length })}</NavNote>
          </Show>
        </Match>
      </Switch>
    </NavScroll>
  )
}

/**
 * The body of the session sidebar under "New session": the search field and the list's options, then either the groups (pins,
 * sections, projects) or what a search found, and in select mode the bar of what the chosen sessions can do.
 */
export function QuietSessionList(props: { nav: Groups; actions: QuietNavActions }) {
  const language = useLanguage()
  const [renaming, setRenaming] = createSignal<string>()
  const [adding, setAdding] = createSignal(false)
  let field: HTMLInputElement | undefined

  const side = () => props.actions.sidebar
  const query = () => props.nav.search?.query ?? ""
  const searching = () => query().trim() !== ""

  // Escape leaves select mode, unless something above the list (a menu, a dialog) already took the key.
  createEffect(() => {
    if (!props.nav.selecting) return

    const leave = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return

      side()?.select.cancel()
    }

    document.addEventListener("keydown", leave)
    onCleanup(() => document.removeEventListener("keydown", leave))
  })

  return (
    <>
      <Show when={side()}>
        {(actions) => (
          <NavSearch
            quiet="sidebarSearch"
            ref={(element) => (field = element)}
            label={language.t("quiet.sidebar.search.label")}
            placeholder={language.t("quiet.sidebar.search.placeholder")}
            clearLabel={language.t("quiet.sidebar.search.clear")}
            value={query()}
            onInput={(value) => actions().setQuery(value)}
            onEscape={() => field?.blur()}
            onSubmit={() => {
              // Enter opens the first match of an answer that is in, not of the one before it while the next is still coming.
              if (props.nav.search?.status !== "ready") return

              const first = props.nav.search.results[0]

              if (first) actions().openResult(first)
            }}
            onArrowDown={() => document.querySelector<HTMLElement>("[data-quiet='searchResult']")?.focus()}
            // The list's own menu ends the search row, where the sections' and the sessions' dots are; select mode has its bar.
            end={
              <Show when={!props.nav.selecting}>
                <Menu
                  label={language.t("quiet.sidebar.tools")}
                  anchor="trigger"
                  align="end"
                  items={[
                    { label: language.t("quiet.sidebar.section.new"), onSelect: () => setAdding(true) },
                    {
                      label: language.t("quiet.sidebar.select"),
                      onSelect: () => {
                        actions().setQuery("")
                        actions().select.start()
                      },
                    },
                  ]}
                  trigger={(state) => (
                    <IconButton size={24} quiet="sidebarTools" label={language.t("quiet.sidebar.tools")} expanded={state.open} onClick={state.toggle}>
                      <MoreIcon size={14} />
                    </IconButton>
                  )}
                />
              </Show>
            }
          />
        )}
      </Show>

      <Show
        when={searching() && props.nav.search}
        fallback={
          <NavScroll quiet="sessionList">
            <Show when={adding()}>
              <NameField
                initial=""
                onDone={(name) => {
                  setAdding(false)

                  if (name) side()?.createSection(name)
                }}
              />
            </Show>
            <For each={props.nav.groups}>
              {(group) => <GroupBlock group={group} nav={props.nav} actions={props.actions} renaming={renaming()} onRename={setRenaming} />}
            </For>
            <Show when={props.nav.archive}>{(archive) => <ArchiveSection archive={archive()} actions={props.actions} />}</Show>
          </NavScroll>
        }
      >
        {(search) => <SearchPanel search={search()} actions={props.actions} />}
      </Show>

      <Show when={props.nav.selecting && side()}>
        {(actions) => {
          const selecting = () => props.nav.selecting!
          const targets = () => (props.nav.sections ?? []).filter((section) => section.server === selecting().server)

          return (
            <SelectionBar
              quiet="selectionBar"
              label={language.t("quiet.sidebar.selection.label")}
              count={language.plural("quiet.sidebar.selection.count", selecting().count)}
              end={
                <Button size="sm" variant="ghost" onClick={() => actions().select.cancel()}>
                  {language.t("quiet.sidebar.selection.done")}
                </Button>
              }
            >
              <Button size="sm" disabled={selecting().count === 0} onClick={() => actions().select.pin()}>
                {language.t(selecting().pinned ? "quiet.sidebar.selection.unpin" : "quiet.sidebar.selection.pin")}
              </Button>
              <Show when={targets().length > 0}>
                <Menu
                  label={language.t("quiet.sidebar.selection.move")}
                  anchor="trigger"
                  align="start"
                  placement="top"
                  items={[
                    ...targets().map((section) => ({
                      label: language.t("quiet.sidebar.row.move", { name: section.name }),
                      onSelect: () => actions().select.move(section.key),
                    })),
                    "divider" as const,
                    { label: language.t("quiet.sidebar.row.unsection"), onSelect: () => actions().select.move(undefined) },
                  ]}
                  trigger={(state) => (
                    <Button size="sm" disabled={selecting().count === 0} aria-expanded={state.open} onClick={state.toggle}>
                      {language.t("quiet.sidebar.selection.move")}
                    </Button>
                  )}
                />
              </Show>
              <Button size="sm" disabled={selecting().count === 0} onClick={() => actions().select.archive()}>
                {language.t("quiet.sidebar.selection.archive")}
              </Button>
            </SelectionBar>
          )
        }}
      </Show>
    </>
  )
}

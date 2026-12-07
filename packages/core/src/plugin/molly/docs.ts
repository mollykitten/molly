export * as MollyDocsPlugin from "./docs.js"

import os from "node:os"
import { define, type Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { AbsolutePath } from "../../schema.js"
import { Skill } from "../../skill.js"
import { bundled } from "./docs-bundle.js"
import { MollyDocsIndex } from "./docs-index.js"

/**
 * Molly Docs inside Molly: the `molly_docs` tool searches and reads the user documentation that ships with the build,
 * and the `molly-guide` skill tells the model to answer questions about Molly from it. Read-only and offline: no
 * files outside the bundle, no network, no permission prompt, nothing for the sandbox to confine.
 *
 * The same plugin gives the two skills upstream registers a Molly face: `opencode` becomes the reference for the
 * OpenCode engine Molly is built on (its id, content and files stay upstream's), and `report` files issues against
 * `mollykitten/molly`.
 */

export const name = "molly_docs"

export const NOT_INSTALLED =
  "Molly Docs are not installed in this build, so there is nothing to search. Tell the user you cannot look this up and answer only what you know for certain, saying that it is not from the docs."

export const Input = Schema.Struct({
  action: Schema.Literals(["search", "read"]).annotate({
    description: '"search" finds pages for a question; "read" returns one page (or, without path, the table of contents).',
  }),
  query: Schema.optionalKey(Schema.String).annotate({
    description: "For search: the user's question or its key words, in the user's language.",
  }),
  path: Schema.optionalKey(Schema.String).annotate({
    description: 'For read: a page path from search results or the table of contents, such as "guides/rewind".',
  }),
  section: Schema.optionalKey(Schema.String).annotate({
    description: "For read: a heading of the page, to read only that section.",
  }),
  language: Schema.optionalKey(Schema.Literals(["en", "ru"])).annotate({
    description:
      'Docs language: the language the user writes in or the app shows ("ru" for Russian). Default: Russian for a Cyrillic query, else English.',
  }),
})
export type Input = typeof Input.Type

export const Output = Schema.Struct({ text: Schema.String })

export const description = [
  "Search and read Molly Docs, the user documentation of the Molly app you run in: features, settings, modes, permission modes, sandbox, sessions, memory, models, git, keyboard shortcuts and how-to guides.",
  "",
  "Use it before answering any question about Molly herself instead of guessing. First `search` with the question, then `read` the best page (or one `section` of it) and answer from it, naming the page. Works offline; the docs ship with the app.",
].join("\n")

const MAX_READ = 24_000

/** What the tool answers, given the docs this build carries. Pure, so tests can feed it a fixture bundle. */
export function answer(bundle: MollyDocsIndex.Bundle | undefined, input: Input): string {
  if (!bundle) return NOT_INSTALLED
  const language = MollyDocsIndex.pick(input.language, input.query ?? input.path)
  const has = (lang: MollyDocsIndex.Language) => bundle.pages.some((page) => page.language === lang)
  // A language the build has no pages for falls back to English.
  const primary = has(language) ? language : "en"

  if (input.action === "search") {
    const query = input.query?.trim()
    if (!query) return 'Pass a query to search, or use action "read" without a path for the table of contents.'
    let hits = MollyDocsIndex.search(bundle, query, primary)
    let note = ""
    if (hits.length === 0 && primary !== "en") {
      hits = MollyDocsIndex.search(bundle, query, "en")
      if (hits.length > 0) note = "Nothing matched in the Russian docs; these are English pages.\n\n"
    }
    if (hits.length === 0)
      return `No page of Molly Docs matches "${query}". Try other words, or read the table of contents (action "read" without a path). If the docs do not cover it, tell the user so instead of guessing.`
    return (
      note +
      hits
        .map(
          (hit, index) =>
            `${index + 1}. ${hit.title}${hit.section !== hit.title ? ` › ${hit.section}` : ""}\n   path: ${hit.path} (${hit.language})\n   ${hit.snippet}`,
        )
        .join("\n\n") + '\n\nRead a page with action "read" and its path before answering.'
    )
  }

  if (!input.path?.trim()) {
    return [`Molly Docs (${primary}), table of contents:`, ...MollyDocsIndex.contents(bundle, primary)].join("\n")
  }
  const page = MollyDocsIndex.find(bundle, input.path, primary) ?? MollyDocsIndex.find(bundle, input.path, "en")
  if (!page)
    return [`No page "${input.path}" in Molly Docs. Pages:`, ...MollyDocsIndex.contents(bundle, primary)].join("\n")
  const text = MollyDocsIndex.excerpt(page, input.section)
  const body = text.length > MAX_READ ? `${text.slice(0, MAX_READ)}\n\n[Truncated; read one section with "section".]` : text
  const fallback = page.language !== primary ? " (no Russian version of this page; English shown)" : ""
  return `Molly Docs › ${page.path} (${page.language})${fallback}\n\n${body}`
}

export const GUIDE_DESCRIPTION =
  "Use for any question about Molly herself: what she can do, settings, modes and permission modes, the sandbox, sessions and rewind, memory, models, git, extensions, keyboard shortcuts, and how to do something in Molly. Answers come from Molly Docs through the molly_docs tool."

export const GUIDE = `# Molly Guide

You answer questions about Molly, the desktop agent harness by kitten.software that you run in, from Molly Docs.

1. Call \`molly_docs\` with action "search" and the user's question. Pass \`language: "ru"\` when the user writes in Russian or the app is in Russian.
2. Read the best match with action "read" and its path; pass \`section\` to read one heading of a long page.
3. Answer from what the page says, in the user's language, and name the page (for example "Settings › Models"). Quote menu items and keys as the docs spell them.
4. If the docs do not cover the question, say so plainly. Do not fill the gap from general knowledge about other tools: Molly's settings and shortcuts are her own.
5. If the tool says the docs are not installed, tell the user, and only add what you know for certain from your own instructions.

For the config files and server API Molly inherits from the OpenCode engine it is built on (\`opencode.json\`, plugins, the SDK), the \`opencode\` skill has the reference.
`

export const ENGINE_NAME = "OpenCode engine"
export const ENGINE_DESCRIPTION =
  "Reference for the OpenCode engine Molly is built on: the config files Molly reads (opencode.json and .opencode/), the server API and SDK, plugins, and the CLI. For Molly's own features, settings and shortcuts use molly-guide instead."

export const REPORT_DESCRIPTION =
  "Use when the user wants to report a Molly bug. Collect diagnostics, add reproduction details, and file the issue in mollykitten/molly with GitHub CLI after the user confirms it."

export const report = (app: Context["app"]) => `# Report a Molly issue

Use this skill when the user wants to report a bug in Molly, the desktop agent harness by kitten.software. Turn their problem into an issue the maintainers can reproduce.

## Workflow

1. Check that it is a bug: look the behavior up in Molly Docs with \`molly_docs\`. If Molly works as documented, tell the user instead of filing an issue.
2. Search for an existing issue: \`gh issue list --repo mollykitten/molly --state all --search "<keywords>"\`. If one matches, give the user its URL and offer to add their details there.
3. Collect the diagnostics below. Ask only for details that are missing and needed to reproduce the problem.
4. Draft the issue: a short title, then **What happened**, **What I expected**, **Steps to reproduce**, **Diagnostics**.
5. Show the user the title and body. File it with \`gh issue create --repo mollykitten/molly\` only after they confirm.

Never file without the user's confirmation. The repository is private: if GitHub CLI is missing, not signed in, or has no access to it, explain that and give the user the title and body to file themselves. Leave out secrets, tokens and private paths.

## Diagnostics

- Molly version: ${app.version} (channel ${app.channel})
- Operating system: ${os.type()} ${os.release()} (${os.platform()} ${os.arch()})
- Client: the desktop app, the terminal UI, or a server; ask if it is not clear.
- Model and provider in use when it happened, if the problem involves a model.
- Active extensions and plugins, if they could be involved.

If a value is unavailable, write "Unavailable" and why instead of guessing.
`

export const makePlugin = (load: () => MollyDocsIndex.Bundle | undefined) =>
  define({
    id: "molly.docs",
    effect: Effect.fn("MollyDocsPlugin")(function* (ctx) {
      const skills = yield* Skill.Service
      const reportText = report(ctx.app)
      yield* skills.transform((editor) => {
        editor.add(
          Skill.Info.make({
            id: Skill.ID.make("molly-guide"),
            name: Skill.Name.make("Molly Guide"),
            description: GUIDE_DESCRIPTION,
            path: AbsolutePath.make("skill://molly-guide/SKILL.md"),
            content: GUIDE,
          }),
        )
        if (editor.get("opencode"))
          editor.update("opencode", (skill) => {
            skill.name = Skill.Name.make(ENGINE_NAME)
            skill.description = ENGINE_DESCRIPTION
          })
        if (editor.get("report"))
          editor.update("report", (skill) => {
            skill.description = REPORT_DESCRIPTION
            skill.content = reportText
          })
      })

      yield* ctx.tool
        .transform((editor) =>
          editor.add({
            name,
            options: { codemode: false },
            description,
            input: Input,
            output: Output,
            execute: (input) =>
              Effect.sync(() => {
                const text = answer(load(), input)
                return { output: { text }, content: text }
              }),
          }),
        )
        .pipe(Effect.orDie)
    }),
  })

export const Plugin = makePlugin(bundled)

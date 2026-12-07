import type { BunPlugin } from "bun"
import { fileURLToPath } from "node:url"
import { MollyDocsIndex } from "../src/plugin/molly/docs-index"

// molly: Molly Docs inside the binary. The pages of `docs/site/{en,ru}` are collected when the CLI is built and the
// source loader (`src/plugin/molly/docs-bundle.ts`) is replaced with them, so the packaged app answers questions about
// itself offline. A release build without the pages fails; a dev build without them carries an empty bundle and the
// `molly_docs` tool says the docs are not installed.

export const docsRoot = fileURLToPath(new URL("../../../docs/site/", import.meta.url))

/** A string the inlined bundle carries, so a build can check that its artifact really holds the docs. */
export const MOLLY_DOCS_MARKER = "molly-docs-bundle-v1"

/**
 * Whether a build of this channel must ship the docs. Only `dev` builds may go without them, and
 * `MOLLY_DOCS_OPTIONAL=1` lets a deliberate build skip them (for example on an upstream sync branch).
 */
export function docsRequired(channel: string, env: Record<string, string | undefined> = process.env) {
  return channel !== "dev" && env.MOLLY_DOCS_OPTIONAL !== "1"
}

export function mollyDocsModule(bundle: MollyDocsIndex.Bundle | undefined) {
  const data = bundle ? { marker: MOLLY_DOCS_MARKER, pages: bundle.pages } : null
  return `const bundle = ${JSON.stringify(data)}\nexport const sourceRoot = () => ""\nexport function bundled() { return bundle ?? undefined }\n`
}

/** The module text for this build: the pages under `root` (default the repository's `docs/site`), inlined. */
export function bundledMollyDocs(
  options: { readonly root?: string; readonly required?: boolean } = {},
) {
  const root = options.root ?? process.env.MOLLY_DOCS_DIR ?? docsRoot
  const bundle = MollyDocsIndex.collect(root)
  if (!bundle && options.required)
    throw new Error(
      `Molly Docs are missing at ${root}: this build must ship docs/site/{en,ru}. Set MOLLY_DOCS_OPTIONAL=1 to build without them on purpose.`,
    )
  console.log(bundle ? `bundling Molly Docs from ${root} (${bundle.pages.length} pages)` : `no Molly Docs at ${root}`)
  return mollyDocsModule(bundle)
}

export const mollyDocsFilter = /plugin[/\\]molly[/\\]docs-bundle\.[jt]s$/

export function mollyDocsPlugin(contents = bundledMollyDocs()): BunPlugin {
  return {
    name: "molly-docs",
    setup(build) {
      build.onLoad({ filter: mollyDocsFilter }, () => ({ contents, loader: "js" }))
    },
  }
}

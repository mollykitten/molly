import type { BunPlugin } from "bun"
import { fileURLToPath } from "node:url"
import { MollyDocsIndex } from "../src/plugin/molly/docs-index"

// molly: Molly Docs inside the binary. The pages of `docs/site/{en,ru}` are collected when the CLI is built and the
// source loader (`src/plugin/molly/docs-bundle.ts`) is replaced with them, so the packaged app answers questions about
// itself offline. Without the folder the bundle is empty and the `molly_docs` tool says the docs are not installed.

export const docsRoot = fileURLToPath(new URL("../../../docs/site/", import.meta.url))

export function mollyDocsModule(bundle: MollyDocsIndex.Bundle | undefined) {
  return `const bundle = ${JSON.stringify(bundle ?? null)}\nexport const sourceRoot = () => ""\nexport function bundled() { return bundle ?? undefined }\n`
}

/** The module text for this build: the pages under `root` (default the repository's `docs/site`), inlined. */
export function bundledMollyDocs(root = process.env.MOLLY_DOCS_DIR ?? docsRoot) {
  const bundle = MollyDocsIndex.collect(root)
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

import { fileURLToPath } from "node:url"
import { MollyDocsIndex } from "./docs-index.js"

// molly: Molly Docs as this build carries them. Running from source, the pages are read from the repository's
// `docs/site/{en,ru}` the first time they are asked for. The CLI build (`script/molly-docs.ts`) replaces this whole
// module with the pages inlined, so a packaged app reads no files and needs no network. No pages means the docs are
// not installed, and the tool says so.

/** The repository's `docs/site`, five levels up from `packages/core/src/plugin/molly`. */
export const sourceRoot = () => fileURLToPath(new URL("../../../../../docs/site/", import.meta.url))

let cached: { readonly bundle: MollyDocsIndex.Bundle | undefined } | undefined

export function bundled(): MollyDocsIndex.Bundle | undefined {
  cached ??= { bundle: MollyDocsIndex.collect(sourceRoot()) }
  return cached.bundle
}

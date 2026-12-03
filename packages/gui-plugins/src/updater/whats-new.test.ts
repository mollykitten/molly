import { expect, spyOn, test } from "bun:test"
import { loadWhatsNewHighlights } from "./whats-new-notes"

// Molly bundles its release notes into the app. Upstream fetched opencode.ai/changelog.json on every update, which
// told opencode.ai the user's IP; no code path may bring that back.
test("What's New reads the bundled notes and makes no request", async () => {
  const fetch = spyOn(globalThis, "fetch")

  try {
    const highlights = await loadWhatsNewHighlights({
      previous: "1.0.0",
      current: "1.1.0",
      signal: new AbortController().signal,
    })

    expect(highlights).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    fetch.mockRestore()
  }
})

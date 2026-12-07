import { Frame } from "./fixture/frame"
import { NOW, almostOut, keyError, noData, plenty, rejected, resetsSoon, some } from "./fixture/usage"
import { QuietUsage } from "./usage/page"
import { UsageLine } from "./usage/line"
import type { UsageState } from "./usage/client"
import type { QuietNav } from "./shell/model"
import { Stack } from "@molly/quiet-kit"

// Settings → Usage and the line under a provider in the model picker, on sample content: no server, the real components.
// `?globals=theme:dark|light` picks the scheme. The states are the ones the page has to get right: nothing known yet, plenty
// left, a few hours in, almost out, a reset in minutes, the limit itself, a key that did not answer.

export default {
  title: "Quiet/Settings Usage",
  id: "quiet-settings-usage",
  parameters: { layout: "fullscreen" },
}

const nav: QuietNav = {
  type: "settings",
  items: [
    { key: "appearance", label: "Appearance", active: false },
    { key: "models", label: "Models", active: false },
    { key: "usage", label: "Usage", active: true },
    { key: "environments", label: "Environments", active: false },
    { key: "providers", label: "Providers", active: false },
    { key: "extensions", label: "Extensions", active: false },
    { key: "shortcuts", label: "Shortcuts", active: false },
    { key: "safety", label: "Safety", active: false },
    { key: "bench", label: "Developer", active: false },
    { key: "bench", label: "Bench", active: false, indent: true },
    { key: "about", label: "About", active: false },
    { key: "back", label: "Back to the app", active: false, back: true },
  ],
}

const topbar = { type: "title", text: "Settings", suffix: "Usage" } as const

const page = (state: UsageState | undefined, failure?: string) => (
  <Frame screen="settings" page="usage" topbar={topbar} nav={nav}>
    <QuietUsage state={state} failure={failure} now={NOW} retry={() => {}} refresh={() => {}} openModels={() => {}} />
  </Frame>
)

/** Nothing known: Claude has not replied, no key, nothing spent. */
export const NoData = { render: () => page(noData()) }

/** Plenty left everywhere. */
export const Plenty = { render: () => page(plenty()) }

/** A few hours in: 42% of the 5-hour window, a key with most of its credit left. */
export const Some = { render: () => page(some()) }

/** Almost out: 96% and 88% of the windows, the key nearly spent; the bars turn amber and red. */
export const AlmostOut = { render: () => page(almostOut()) }

/** The 5-hour window resets in 14 minutes. */
export const ResetsSoon = { render: () => page(resetsSoon()) }

/** The limit itself: 100% and a key with nothing left. */
export const Rejected = { render: () => page(rejected()) }

/** The key's endpoint did not answer: a quiet note, and Molly's own spend still counted. */
export const KeyError = { render: () => page(keyError()) }

/** The server could not be read. */
export const Unavailable = { render: () => page(undefined, "The server did not answer.") }

/** Still loading. */
export const Loading = { render: () => page(undefined) }

/** The line under a provider in the model picker, in every state the fixtures have. */
export const PickerLines = {
  render: () => (
    <Frame screen="settings" page="usage" topbar={{ type: "title", text: "Model picker lines" }} nav={nav}>
      <Stack gap={4} quiet="pickerLines">
        {[noData(), plenty(), some(), almostOut(), resetsSoon(), rejected(), keyError()].map((state) => (
          <Stack gap={1}>
            {state.rows.slice(0, 2).map((row) => (
              <UsageLine row={row} now={NOW} />
            ))}
          </Stack>
        ))}
      </Stack>
    </Frame>
  ),
}

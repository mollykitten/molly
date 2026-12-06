import { Frame } from "./fixture/frame"
import { providersView } from "./onboarding/fixture"
import { QuietProviders } from "./settings/providers"
import { safetyNav } from "./fixture/settings"

// Settings → Providers on sample content (no server): the page the first-run setup also embeds. `?globals=theme:dark|light`.

export default {
  title: "Quiet/Settings Providers",
  id: "quiet-settings-providers",
  parameters: { layout: "fullscreen" },
}

const actions = {
  connectKey: async () => true,
  connectExternal: async () => true,
  disconnect: async () => {},
}

export const Providers = {
  render: () => (
    <Frame screen="settings" page="providers" topbar={{ type: "title", text: "Settings", suffix: "Providers" }} nav={safetyNav}>
      <QuietProviders view={providersView(true)} busy={undefined} error={undefined} actions={actions} />
    </Frame>
  ),
}

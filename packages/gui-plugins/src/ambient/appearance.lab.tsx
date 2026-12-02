import { createStore, produce } from "solid-js/store"
import { useTheme } from "@opencode/ui/theme/context"
// oxlint-disable-next-line no-restricted-imports -- Lab fixture for the app's Quiet shell, which is the app's own code
import { ui } from "@/runtime/plugin/ui"
import { Frame } from "../../../app/src/quiet/fixture/frame"
import { settingsNav } from "../../../app/src/quiet/fixture/mockup"
import { AppearancePage } from "./appearance"
import { defaults } from "./defaults"
import en from "./i18n/en"

// Screen 09 on the mockup's defaults: the real Appearance block of the `ambient` plugin in the Quiet settings screen.
// The plugin's store is stood in for here; the Lab gives the page its stylesheet and catalog. The shell is the app's.

const dictionary: Readonly<Record<string, string>> = en

const template = (text: string, params?: Record<string, string | number>) =>
  text.replace(/{{\s*([^}]+?)\s*}}/g, (_, key: string) => String(params?.[key] ?? ""))

function AppearanceLab() {
  const theme = useTheme()

  const [look, setLook] = createStore({
    ...defaults,
    enabled: true,
    creature: "cats" as const,
    field: 0.11,
    density: 0.45,
    creatureOpacity: 0.42,
  })

  const ctx = {
    stores: {
      look: {
        get value() {
          return look
        },
        update: (change: (draft: typeof look) => void) => setLook(produce(change)),
        set: (next: typeof look) => setLook({ ...next }),
      },
    },
    t: (key: string, params?: Record<string, string | number>) => template(dictionary[key] ?? key, params),
    appearance: { mode: theme.mode, font: () => '"JetBrains Mono", ui-monospace, monospace' },
    ui,
  }

  // SAFETY: the page reads only the look store, `t`, the appearance and `ui` from its context, which is all this stands in for.
  const pageCtx = ctx as never

  return (
    <>
      <AppearancePage
        ctx={pageCtx}
        intro={
          <>
            <h1>{ctx.t("appearance.title")}</h1>
            <p>{ctx.t("appearance.description")}</p>
          </>
        }
      />
    </>
  )
}

export default {
  title: "Quiet/Appearance",
  id: "quiet-appearance",
  parameters: { layout: "fullscreen" },
}

export const Appearance = {
  render: () => (
    <Frame screen="settings" topbar={{ type: "title", text: "Settings" }} nav={settingsNav}>
      <AppearanceLab />
    </Frame>
  ),
}

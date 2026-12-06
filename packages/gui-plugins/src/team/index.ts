import { builtinCatalog } from "@opencode/plugin/gui/builtin"
import { Plugin } from "@opencode/plugin/gui"
import en from "./i18n/en"
import done from "./icons/done.svg?raw"
import failed from "./icons/failed.svg?raw"
import idle from "./icons/idle.svg?raw"
import running from "./icons/running.svg?raw"
import team from "./icons/team.svg?raw"

// `team` is the tab's icon; the others draw a role's state, in the circle family the rest of the app uses.
export default Plugin.define({
  icons: { team, idle, running, done, failed },
  i18n: builtinCatalog({ en, ru: () => import("./i18n/ru") }),
})

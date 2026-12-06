import { builtinCatalog } from "@opencode/plugin/gui/builtin"
import { Schema } from "effect"
import { Plugin, Store } from "@opencode/plugin/gui"
import en from "./i18n/en"
import design from "./icons/design.svg?raw"

export default Plugin.define({
  icons: { design },
  stores: {
    // Whether a comment sent from the canvas goes to the agent at once. Off: it waits in the composer as a chip until the
    // user presses send. There is no Settings screen for it yet; the "Send Design comments automatically" command flips it.
    comments: Store.global(Schema.Struct({ autoSend: Schema.Boolean }), { autoSend: false }),
  },
  i18n: builtinCatalog({ en, ru: () => import("./i18n/ru") }),
})

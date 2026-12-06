import { builtinCatalog } from "@opencode/plugin/gui/builtin"
import { Schema } from "effect"
import { Plugin, Store } from "@opencode/plugin/gui"
import en from "./i18n/en"

export default Plugin.define({
  stores: {
    // Development only: fills the inspector and the header with sample data where no backend exists yet.
    dev: Store.global(Schema.Struct({ mock: Schema.Boolean }), { mock: false }),
  },
  i18n: builtinCatalog({ en, ru: () => import("./i18n/ru") }),
})

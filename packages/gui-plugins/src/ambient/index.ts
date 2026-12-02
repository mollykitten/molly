import { Schema } from "effect"
import { Plugin, Store } from "@opencode/plugin/gui"
import { defaults } from "./defaults"
import en from "./i18n/en"

export default Plugin.define({
  stores: {
    // The look of the live background. It is off until the user turns it on, so the default costs no power.
    look: Store.global(
      Schema.Struct({
        enabled: Schema.Boolean,
        creature: Schema.Literals(["cats", "whales", "none"]),
        field: Schema.Number,
        density: Schema.Number,
        creatureOpacity: Schema.Number,
        accent: Schema.String,
      }),
      defaults,
    ),
  },
  i18n: { en },
})

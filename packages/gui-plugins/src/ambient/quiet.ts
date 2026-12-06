import type { SetupContext } from "@opencode/plugin/gui"
import type definition from "./index"

// What the app's Quiet Settings page reads of the live background: the app draws the controls of Appearance from its kit
// and takes the data (the stored look, its defaults, the lists of choices), the strings (`ctx.t`) and the preview from here.
// The settings keys and the store stay the plugin's.

export { AppearancePreview, accents, modes, schemes, type Mode } from "./appearance"

export { defaults as lookDefaults } from "./defaults"

export { AsciiField } from "./field.js"

/** The ambient plugin's definition, for `usePlugin<AmbientDefinition>()` inside its contributions. */
export type AmbientDefinition = typeof definition

/** The ambient plugin's context, as `usePlugin<AmbientDefinition>()` returns it. */
export type AmbientContext = SetupContext<AmbientDefinition>

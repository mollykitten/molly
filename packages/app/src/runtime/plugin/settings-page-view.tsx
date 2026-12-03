import { For } from "solid-js"
import { useSettingsSurface } from "@/settings/surface"
import { Contribution } from "./render"

/**
 * Plugin sections on a host settings page, in contribution order; with `section`, the plugin rows placed in
 * that host section, rendered where the host lists them.
 */
export function PluginSettingsSections(props: { page: "general" | "servers" | "appearance"; section?: "general" }) {
  const surface = useSettingsSurface()

  return (
    <For each={surface.plugins.sections(props.page, props.section)}>
      {(item) => (
        <Contribution plugin={item.plugin}>
          {() =>
            item.value.render({
              target: undefined,
            })
          }
        </Contribution>
      )}
    </For>
  )
}

import { DialogProvider } from "@opencode/ui/context/dialog"
import { I18nProvider, useI18n } from "@opencode/ui/context/i18n"
import { Markdown } from "@opencode/session-ui/markdown"
import { render } from "solid-js/web"
import { installMarkdownMedia } from "../src/runtime/markdown-media"
import { ui } from "../src/runtime/plugin/ui"

export { installMarkdownMedia }

/**
 * Markdown the way the app's other surfaces mount it: the plugin host's `ui.Markdown` (what a plugin panel renders), and
 * the session UI's `Markdown` directly (what the artifact viewer and the btw panel render).
 */
export function mountSurfaces(text: string) {
  const host = document.createElement("div")

  host.dataset.testid = "surfaces"
  document.body.appendChild(host)
  render(() => {
    const english = useI18n()

    return (
      <DialogProvider>
        <I18nProvider
          value={{ locale: () => "en", t: english.t, plural: english.plural, pluralForm: english.pluralForm }}
        >
          <div data-testid="plugin">
            <ui.Markdown text={text} />
          </div>
          <div data-testid="direct">
            <Markdown text={text} class="text-14-regular" deferUntilReady />
          </div>
        </I18nProvider>
      </DialogProvider>
    )
  }, host)
}

import { useLanguage } from "@/runtime/i18n/language"
import { Mascot } from "./mascot"
import "./quiet.css"

/** The top of the Quiet start screen: Molly and the question. The last word of the heading takes the accent. */
export function QuietHero() {
  const language = useLanguage()
  const title = () => language.t("new-session.hero.title")
  const split = () => title().match(/^(.*?)(\S+)$/s) ?? [title(), "", ""]

  return (
    <div data-component="new-session-hero">
      <Mascot />
      <h1 data-slot="new-session-heading">
        {split()[1]}
        <span>{split()[2]}</span>
      </h1>
    </div>
  )
}

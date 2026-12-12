import { createMemo } from "solid-js"
import { FindBar } from "@molly/quiet-kit"
import { useLanguage } from "@/runtime/i18n/language"
import type { SessionFind } from "./find"

/** The find bar of a session's conversation, in the user's language: the kit draws it, `SessionFind` finds. */
export function QuietFindBar(props: { find: SessionFind }) {
  const language = useLanguage()
  const find = props.find

  const status = createMemo(() => {
    if (!find.query().trim()) return ""

    const partial = find.unsure()
    const total = find.total()
    const format = new Intl.NumberFormat(language.intl())

    if (total === 0) return language.t(partial ? "quiet.find.nonePartial" : "quiet.find.none")

    return language.t(partial ? "quiet.find.countPartial" : "quiet.find.count", {
      current: format.format(find.current()),
      total: format.format(total),
    })
  })

  const note = createMemo(() => {
    const state = find.history()

    if (state === "loading") return { kind: "loading" as const, text: language.t("quiet.find.loading") }

    if (state === "error") {
      return {
        kind: "error" as const,
        text: language.t("quiet.find.error"),
        retryLabel: language.t("quiet.find.retry"),
        onRetry: find.retry,
      }
    }

    return undefined
  })

  return (
    <FindBar
      quiet="findBar"
      label={language.t("quiet.find.label")}
      placeholder={language.t("quiet.find.placeholder")}
      value={find.query()}
      onInput={find.setQuery}
      status={status()}
      unsure={find.unsure()}
      previousLabel={language.t("quiet.find.previous")}
      nextLabel={language.t("quiet.find.next")}
      closeLabel={language.t("quiet.find.close")}
      stepsOff={find.total() < 1}
      onPrevious={find.previous}
      onNext={find.next}
      onClose={find.close}
      note={note()}
      ref={find.field}
    />
  )
}

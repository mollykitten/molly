import { createMemo, Show } from "solid-js"
import { Text } from "@molly/quiet-kit"
import type { UsageRow } from "./client"
import { useTranslate } from "./data"
import { clock, formatDollars, lineOf } from "./view"

/**
 * The one short line a provider gets where the user picks a model: "Claude · 42% of 5-hour window, resets 18:40". It says
 * nothing when the provider has no row (the server has nothing to report for it).
 */
export function UsageLine(props: { row: UsageRow | undefined; now: number; quiet?: string }) {
  const t = useTranslate()

  const line = createMemo(() => (props.row ? lineOf({ row: props.row, now: props.now, t, clock, money: formatDollars }) : undefined))

  return (
    <Show when={line()}>
      {(text) => (
        <Text tone="muted" clip quiet={props.quiet ?? "usageLine"}>
          {text()}
        </Text>
      )}
    </Show>
  )
}

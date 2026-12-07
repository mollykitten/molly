import { createUniqueId, Show, type JSX } from "solid-js"

/**
 * What every disclosure of the kit shares. The trigger is a button only while something can open (`expandable`, the default):
 * it carries `aria-expanded` and, while open, `aria-controls` naming the body, which is there only while open. Otherwise the
 * trigger is plain content. `between` stands after the trigger and before the body (a running command's tail under its row).
 * Collapsible, StepRow and LiveLine draw their own trigger and body on it, so each opens and reads the same way.
 */
export function Disclosure(props: {
  open: boolean
  onToggle?: (open: boolean) => void
  expandable?: boolean
  trigger: JSX.Element
  triggerClass: string
  triggerQuiet?: string
  between?: JSX.Element
  body?: JSX.Element
  bodyClass: string
  bodyQuiet?: string
}) {
  const id = createUniqueId()
  const expandable = () => props.expandable !== false

  return (
    <>
      <Show
        when={expandable()}
        fallback={
          <div class={props.triggerClass} data-quiet={props.triggerQuiet}>
            {props.trigger}
          </div>
        }
      >
        <button
          type="button"
          class={props.triggerClass}
          data-quiet={props.triggerQuiet}
          aria-expanded={props.open}
          aria-controls={props.open ? id : undefined}
          onClick={() => props.onToggle?.(!props.open)}
        >
          {props.trigger}
        </button>
      </Show>
      {props.between}
      <Show when={expandable() && props.open}>
        <div class={props.bodyClass} id={id} data-quiet={props.bodyQuiet}>
          {props.body}
        </div>
      </Show>
    </>
  )
}

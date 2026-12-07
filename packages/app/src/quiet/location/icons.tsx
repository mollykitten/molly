import type { JSX } from "solid-js"

// The branch mark of the Quiet state family, on the 24 grid like `@opencode/quiet-kit/icons`: a line with a fork.
export function BranchIcon(props: { size?: number; class?: string }): JSX.Element {
  const size = () => props.size ?? 14

  return (
    <svg
      aria-hidden="true"
      class={props.class}
      width={size()}
      height={size()}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="7" cy="5.5" r="2.2" />
      <circle cx="7" cy="18.5" r="2.2" />
      <circle cx="17" cy="9" r="2.2" />
      <path d="M7 7.7v8.6" />
      <path d="M17 11.2c0 3.2-3.2 3.6-8.2 5.6" />
    </svg>
  )
}

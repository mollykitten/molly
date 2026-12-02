import { createMediaQuery } from "@solid-primitives/media"
import { useTheme } from "@opencode/ui/theme/context"

/**
 * Whether molly's own Quiet shell is on. It needs the Quiet theme and a window wide enough for a sidebar; narrower
 * windows keep upstream's mobile layout, which the Quiet components do not cover.
 */
export function useQuietActive() {
  const theme = useTheme()
  const narrow = createMediaQuery("(max-width: 767px)")

  return () => theme.themeId() === "quiet" && !narrow()
}

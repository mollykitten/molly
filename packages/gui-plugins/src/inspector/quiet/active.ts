import { createMediaQuery } from "@solid-primitives/media"
import { useTheme } from "@opencode/ui/theme/context"

/** The Quiet shell is the Quiet theme on a window wide enough for the desktop layout; a phone-width window keeps the old shell. */
export function quietShellActive() {
  const theme = useTheme()
  const narrow = createMediaQuery("(max-width: 767px)")

  return () => theme.themeId() === "quiet" && !narrow()
}

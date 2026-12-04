import type { Mode } from "./machine"

/**
 * Writes the mode the person picked as the default of new sessions. The permission modes themselves (the composer's picker
 * and the Safety setting) are built elsewhere, so until they land this has nowhere to write to.
 */
export function applyDefaultMode(_mode: Mode): void {
  // TODO(perm-modes): write the default mode to Settings → Safety once the permission modes land
}

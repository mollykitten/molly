// molly: features Molly's packaged app keeps out of its UI while the code stays in the tree, so merging upstream stays
// cheap. Flip one to bring it back; `docs/molly/ui-cleanup.md` ("Outbound to upstream") says why each is off.

/**
 * Adding an SSH machine. It installs Molly's own CLI there, pinned by a sha256 the signed app ships
 * (`docs/molly/ssh.md`).
 */
export const sshRemote = true

/**
 * Setting up WSL. It downloads and runs upstream's `opencode` CLI (`curl … | bash` from raw.githubusercontent.com), and
 * Molly's version equals upstream's, so what ran there would not be a Molly build.
 */
export const wslRemote = false

/**
 * "Pair device" and remote access. It points a phone at "the OpenCode app" (Molly has no phone app, and push has no
 * relay), and turning it on opens the service to the internet through a third-party tunnel (OpenTunnel). It also holds
 * the "Keep screen active" switch, which goes with it.
 */
export const remoteAccess = false

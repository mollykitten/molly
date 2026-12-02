import type { Hooks } from "./registration.js"

export interface ShellCreateBefore {
  /** The session that runs the command, when there is one. Absent for commands no session started. */
  readonly sessionID?: string
  /** `false` when the command runs on a remote machine, `true` on this host. */
  readonly local?: boolean
  command: string
  cwd: string
  timeout: number
  shell: string
  env: Record<string, string | undefined>
}

export interface ShellHooks {
  readonly "create.before": ShellCreateBefore
}

export interface ShellDomain {
  readonly hook: Hooks<ShellHooks>
}

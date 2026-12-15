import type { PermissionApi } from "@opencode/client/effect/api"
import type { Agent } from "@opencode/schema/agent"
import type { Permission } from "@opencode/schema/permission"
import type { Session } from "@opencode/schema/session"
import type { Tool } from "@opencode/schema/tool"
import type { Effect } from "effect"
import type { AssertInput } from "../permission.js"
import type { Hooks } from "./registration.js"

export interface PermissionEvaluation {
  readonly sessionID: Session.ID
  readonly agent?: Agent.ID
  readonly action: string
  readonly resources: ReadonlyArray<string>
  readonly metadata?: Record<string, unknown>
  readonly source?: Permission.Source
  /**
   * The call that asked, as it was made. A call nested in a program (Code Mode) shows on its outer call's row in
   * `source`; this is the nested call's own ID.
   */
  readonly call?: string
  /**
   * The rules that name a resource (anything but a blanket `*`) and are still live for this action: what the user wrote
   * for a path or a glob, as against the default posture of the agent.
   */
  readonly scoped?: ReadonlyArray<Permission.Rule>
  /**
   * The person's saved "always allow" answers for this project cover every resource of the request. Set whatever the
   * rules say: a hook that turned an `allow` into an `ask` reads it to let what the person already approved through.
   */
  readonly approved?: boolean
  effect: Permission.Effect
  message?: string
}

export interface PermissionHooks {
  readonly evaluate: PermissionEvaluation
}

export type PermissionDomain = Pick<PermissionApi<unknown>, "list" | "get" | "reply"> & {
  readonly hook: Hooks<PermissionHooks>
  /**
   * Evaluates the session's permission rules and, when approval is required, prompts the user and
   * waits for the reply. Succeeds when allowed. A deny rule or a rejection with feedback fails with a
   * `Tool.Error` carrying the reason; a plain rejection ends the current step.
   */
  readonly assert: (input: AssertInput) => Effect.Effect<void, Tool.Error>
}

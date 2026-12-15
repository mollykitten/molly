import type { MollySettings } from "@opencode/schema/molly-settings"

/** What a server's own answer says about running commands with no sandbox. */
export type ConsentSandbox = Pick<MollySettings.Sandbox, "supported" | "runWithoutBackend" | "classes">

/** `ask`: commands there are refused and the person can allow them. `allowed`: they run unsandboxed, and it can be withdrawn. */
export type Consent = "ask" | "allowed"

/**
 * Nothing to ask and nothing to show where there is a sandbox, before the server has answered, and on a server too old to
 * know the question (no `runWithoutBackend` in its answer: it would ignore a yes). Nothing to ask either when the person has
 * already turned the sandbox off for every agent: nothing is refused then.
 */
export function consentOf(sandbox: ConsentSandbox | undefined): Consent | undefined {
  if (!sandbox || sandbox.supported || sandbox.runWithoutBackend === undefined) return

  if (sandbox.runWithoutBackend) return "allowed"

  if (sandbox.classes.every((item) => item.mode === "off")) return

  return "ask"
}

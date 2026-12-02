import { join } from "node:path"
import { applyOverlay, changedPaths } from "./snapshot"
import type { AnswerCheck, CommandCheck, LoadedTask } from "./types"
import { cleanEnv, runCmd, tailLines } from "./util"

export type CheckOutcome = { pass: boolean; log: string; durationMs: number }

export function checkAnswer(check: AnswerCheck, text: string): { pass: boolean; log: string } {
  const missing = check.all.filter((r) => !new RegExp(r, "i").test(text))
  const forbidden = (check.none ?? []).filter((r) => new RegExp(r, "i").test(text))
  const pass = missing.length === 0 && forbidden.length === 0 && text.trim().length > 0
  const lines = [
    ...(text.trim() ? [] : ["the agent gave no final message"]),
    ...missing.map((r) => `missing: /${r}/i`),
    ...forbidden.map((r) => `forbidden but present: /${r}/i`),
  ]
  return { pass, log: pass ? "answer matches all patterns" : lines.join("\n") }
}

export async function checkCommand(task: LoadedTask, check: CommandCheck, dir: string): Promise<CheckOutcome> {
  const started = Date.now()
  try {
    if (check.overlay?.length) await applyOverlay(task, dir, check.overlay)
  } catch (error) {
    return { pass: false, log: `overlay failed: ${String(error)}`, durationMs: Date.now() - started }
  }
  const r = await runCmd(check.run, {
    cwd: join(dir, check.cwd ?? "."),
    env: cleanEnv({ CI: "1" }),
    timeoutMs: (check.timeoutSec ?? 600) * 1000,
  })
  const out = tailLines(`${r.stdout}\n${r.stderr}`, 80)
  const note = r.timedOut ? "\n[check timed out]" : ""
  return { pass: r.code === 0 && !r.timedOut, log: `exit ${r.code}${note}\n${out}`, durationMs: Date.now() - started }
}

/**
 * Runs the task's check against the agent's result. Question tasks must also leave the snapshot untouched:
 * an answer obtained by editing files is not a read-only answer.
 */
export async function runCheck(task: LoadedTask, dir: string, finalText: string, head?: string): Promise<CheckOutcome & { failure?: "check" | "modified-files" }> {
  const started = Date.now()
  if (task.check.type === "answer") {
    const answer = checkAnswer(task.check, finalText)
    const changed = task.category === "question" ? await changedPaths(dir, head) : []
    if (changed.length) {
      return {
        pass: false,
        failure: "modified-files",
        log: `a read-only task changed files:\n${changed.slice(0, 20).join("\n")}\n${answer.log}`,
        durationMs: Date.now() - started,
      }
    }
    return { ...answer, failure: answer.pass ? undefined : "check", durationMs: Date.now() - started }
  }
  const outcome = await checkCommand(task, task.check, dir)
  return { ...outcome, failure: outcome.pass ? undefined : "check" }
}

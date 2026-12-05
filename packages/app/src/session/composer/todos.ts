import type { SessionMessageInfo } from "@opencode/client/promise"
import { Plan } from "@opencode/schema/molly-plan"

export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled"

export type Todo = {
  content: string
  status: TodoStatus
}

// molly: the plan is kept by `update_plan`, whose completed call reports the whole plan in its metadata, so the current
// list is that of the latest completed call before the revert boundary.
export function sessionTodos(messages: readonly SessionMessageInfo[], boundary?: string): Todo[] {
  const end = boundary ? messages.findIndex((message) => message.id === boundary) : -1

  const call = messages
    .slice(0, end === -1 ? messages.length : end)
    .flatMap((message) => (message.type === "assistant" ? message.content : []))
    .findLast((item) => item.type === "tool" && item.name === "update_plan" && item.state.status === "completed")

  if (call?.type !== "tool" || call.state.status !== "completed") return []

  // The dock draws a dropped step as a cancelled one.
  return Plan.parse(call.state.metadata?.plan).map((step) => ({
    content: step.content,
    status: step.status === "skipped" ? "cancelled" : step.status,
  }))
}

/** The todo the agent is on: the one in progress, else the next pending one, else the last finished one. */
export function currentTodo(todos: readonly Todo[]) {
  return (
    todos.find((todo) => todo.status === "in_progress") ??
    todos.find((todo) => todo.status === "pending") ??
    todos.findLast((todo) => todo.status === "completed") ??
    todos[0]
  )
}

export const todoFinished = (todo: Todo) => todo.status === "completed" || todo.status === "cancelled"

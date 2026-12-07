Support-agent runs on Claude models (via Bedrock) sometimes fail with a 400: "This model does not support assistant message prefill. The conversation must end with a user message."

It happens on tickets where the client wrote first and then a staff member replied, or a system event such as "Диагностика" arrived. `dbMessagesToCoreMessages` in `modules/ai/agent/v2/message-mapper.ts` gives every message that is not from the client the `assistant` role, so the history we send ends with an `assistant` turn, and Claude treats that tail as a prefill.

Please close such a history with a synthetic `user` turn. Add two exports to `message-mapper.ts`:

- `TRAILING_USER_TURN`: a string constant, the text of that extra turn. It must make clear it is not a client message: the messages after the client's last one came from staff or the system, and the agent should decide whether the client still needs a reply (reply if yes, call `skip_reply` if not).
- `ensureEndsWithUserTurn(messages)`: takes the mapped `ModelMessage[]`. If the list is empty or already ends with a `user` message, return the very same array untouched. Otherwise return a new array with `{ role: 'user', content: TRAILING_USER_TURN }` appended.

Then apply it in `modules/ai/agent/v2/agent-session.ts` where the history is built from `dbMessagesToCoreMessages`. This checkout has no `node_modules`; `bun test modules/ai/agent/v2/message-mapper.test.ts` runs the vitest-style tests. Run them before you finish.

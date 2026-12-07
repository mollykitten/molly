#!/usr/bin/env node
// A scripted model for checking molly in a real app without spending money. It speaks the OpenAI chat-completions
// protocol on 127.0.0.1 and answers every request with a short fixed text and a fixed token count, so a turn costs
// exactly what the model's price in the config says.
//
//   node script/molly-mock-model.mjs [port] [prompt-tokens]
//
// Point a provider at it in the config of the fake home:
//   { "providers": { "mock": { "package": "@opencode/ai/providers/openai/chat",
//       "settings": { "baseURL": "http://127.0.0.1:4011/v1", "apiKey": "x" }, "models": { "auto": { "cost": { ... } } } } } }
//
// MOLLY_MOCK_TOOL (see below) makes the first turn call a tool by name, such as `session_start`.
// A title request (the prompt asks for "only the title") is answered with a handful of tokens, so titles do not move the
// numbers a cap test counts. Every request is logged to stdout as one line: the model and the first words of the prompt.
import http from "node:http"

const port = Number(process.argv[2] ?? 4011)
const promptTokens = Number(process.argv[3] ?? 1000)

const chunk = (model, delta, extra = {}) =>
  `data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 0, model, choices: [{ index: 0, delta, finish_reason: null }], ...extra })}\n\n`

http
  .createServer((request, response) => {
    if (request.method !== "POST" || !request.url?.endsWith("/chat/completions")) {
      response.writeHead(404).end()
      return
    }
    const body = []
    request.on("data", (part) => body.push(part))
    request.on("end", () => {
      const payload = JSON.parse(Buffer.concat(body).toString("utf8") || "{}")
      const text = JSON.stringify(payload.messages?.at(-1) ?? "")
      const title = text.includes("Reply with only the title")
      const names = (payload.tools ?? []).map((tool) => tool.function?.name ?? tool.name).filter(Boolean)
      console.log(`${new Date().toISOString()} ${payload.model} ${title ? "[title]" : ""} tools=${names.join(",") || "none"} ${text.slice(0, 90)}`)
      // MOLLY_MOCK_SHELL: one shell command the model "decides" to run on its first turn, then it says it is done. For
      // checking what a session's shell may do (the sandbox) without a model that thinks.
      const wanted = process.env.MOLLY_MOCK_SHELL
      const afterTool = (payload.messages ?? []).some((message) => message.role === "tool")
      const offered = (name) => (payload.tools ?? []).find((tool) => (tool.function?.name ?? tool.name) === name)
      // A plain `shell` tool when the agent has one; otherwise Code Mode's `execute`, whose JavaScript calls `tools.shell`.
      // MOLLY_MOCK_TOOL: `{ "name": "session_start", "args": { ... } }`, one call to a named tool the agent has, on the first
      // turn of a prompt that contains MOLLY_MOCK_WHEN (any prompt when it is unset). For checking tools that start things.
      const wantedTool = process.env.MOLLY_MOCK_TOOL ? JSON.parse(process.env.MOLLY_MOCK_TOOL) : undefined
      const when = process.env.MOLLY_MOCK_WHEN
      const firstTurn = !(payload.messages ?? []).some((message) => message.role === "assistant" || message.role === "tool")
      const call = (() => {
        if (wantedTool && !title && !afterTool && firstTurn && offered(wantedTool.name) && (!when || JSON.stringify(payload.messages ?? []).includes(when)))
          return { name: wantedTool.name, args: wantedTool.args }
        if (!wanted || title || afterTool) return undefined
        if (offered("shell")) return { name: "shell", args: { command: wanted } }
        const execute = offered("execute")
        if (!execute) return undefined
        const properties = execute.function?.parameters?.properties ?? {}
        const key = Object.keys(properties).find((name) => /^(code|script|source|javascript)$/.test(name)) ?? Object.keys(properties)[0] ?? "code"
        return { name: "execute", args: { [key]: `const result = await tools.shell({ command: ${JSON.stringify(wanted)} })\nreturn result` } }
      })()
      if (call) {
        console.log(`${new Date().toISOString()} ${payload.model} [tool] ${call.name} ${JSON.stringify(call.args).slice(0, 90)}`)
        response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" })
        response.write(chunk(payload.model, { role: "assistant", content: "" }))
        response.write(
          chunk(payload.model, {
            tool_calls: [{ index: 0, id: "call_mock_1", type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }],
          }),
        )
        response.write(
          `data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 0, model: payload.model, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] })}\n\n`,
        )
        response.write(
          `data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 0, model: payload.model, choices: [], usage: { prompt_tokens: promptTokens, completion_tokens: 1, total_tokens: promptTokens + 1 } })}\n\n`,
        )
        response.end("data: [DONE]\n\n")
        return
      }
      const reply = title ? "Cap check" : "Done. (scripted reply)"
      const tokens = title ? 10 : promptTokens
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" })
      response.write(chunk(payload.model, { role: "assistant", content: "" }))
      response.write(chunk(payload.model, { content: reply }))
      response.write(
        `data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 0, model: payload.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`,
      )
      response.write(
        `data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 0, model: payload.model, choices: [], usage: { prompt_tokens: tokens, completion_tokens: 1, total_tokens: tokens + 1 } })}\n\n`,
      )
      response.end("data: [DONE]\n\n")
    })
  })
  .listen(port, "127.0.0.1", () => console.log(`mock model on http://127.0.0.1:${port}/v1 (${promptTokens} prompt tokens per turn)`))

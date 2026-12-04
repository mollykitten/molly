import { describe, expect, test } from "bun:test"
import { CodeModeApiPolicy } from "@opencode/core/codemode/api-policy"

const SELF = "ses_self"
const OTHER = "ses_other"
const check = (method: string, target: string) => CodeModeApiPolicy.authorize({ method, target, sessionID: SELF })

describe("Code Mode API policy", () => {
  test.each([
    ["POST", "/api/rpc/molly.extensions/list"],
    ["POST", "/api/rpc/molly.settings/set"],
    ["POST", "/api/rpc/molly.links/trust"],
    ["POST", "/api/rpc/anything/at-all"],
    [`POST`, `/api/session/${SELF}/command`],
    ["PUT", "/api/experimental/mcp/x"],
    ["DELETE", "/api/experimental/mcp/x"],
    ["POST", "/api/experimental/mcp/x/connect"],
    ["GET", "/api/mcp"],
    ["GET", "/api/mcp/resource"],
    ["POST", "/api/pty"],
    ["GET", "/api/pty"],
    ["PUT", "/api/pty/pty_1"],
    ["POST", "/api/pty/pty_1/connect-token"],
    ["GET", "/api/experimental/persistent-pty/pty_1"],
    ["GET", "/api/experimental/persistent-pty/pty_1/snapshot"],
    ["POST", "/api/experimental/persistent-pty/handoff"],
    ["POST", "/api/experimental/persistent-pty/shutdown"],
    ["GET", `/api/experimental/session/${SELF}/terminal`],
    ["GET", `/api/experimental/session/${SELF}/terminal/read`],
    ["POST", `/api/experimental/session/${SELF}/terminal`],
    ["POST", `/api/session/${SELF}/restore`],
    ["POST", `/api/session/${SELF}/revert/restore`],
    ["POST", `/api/session/${SELF}/permission/perm_1/reply`],
    ["POST", `/api/session/${SELF}/form/form_1/reply`],
    ["POST", `/api/session/${SELF}/synthetic`],
    ["POST", `/api/session/${SELF}/model`],
    ["POST", `/api/session/${SELF}/agent`],
    ["PATCH", `/api/session/${SELF}`],
    ["DELETE", `/api/session/${SELF}`],
    ["POST", "/api/experimental/automation"],
    ["POST", "/api/worktree"],
    ["POST", "/api/vcs/init"],
    ["POST", "/api/location/reload"],
    ["POST", "/api/shell"],
    ["PUT", "/api/config"],
    ["GET", "/api/credential"],
    ["POST", "/api/integration/x/connect/command"],
    ["GET", "/api/debug/heap"],
    // Another session is never changed.
    ["POST", `/api/session/${OTHER}/prompt`],
    ["POST", `/api/session/${OTHER}/interrupt`],
    ["POST", `/api/session/${OTHER}/compact`],
    ["POST", `/api/session/${OTHER}/fork`],
    // Not an API path at all, or no path.
    ["GET", "/"],
    ["GET", "/api"],
    ["GET", "/api/"],
    ["GET", "/other/api/info"],
    ["GET", "//opencode.evil/api/info"],
    ["GET", "http://evil.example/api/info"],
  ])("%s %s is refused", (method, target) => {
    const verdict = check(method, target)
    expect(verdict.allowed, target).toBe(false)
  })

  test.each([
    "/api/session/current/../../experimental/mcp/x",
    "/api/session/x/%2e%2e/%2e%2e/rpc/molly.extensions/list",
    "/api/info/../rpc/molly.extensions/list",
    "/api//rpc/molly.extensions/list",
    "/api/rpc%2Fmolly.extensions/list",
    "/api/rpc%252Fmolly.extensions/list",
    "/api/session/x%2Fcommand",
    "/api/info;/../rpc",
    "/api\\rpc/molly.extensions/list",
    "/api/session/%00/prompt",
    "/api/experimental/mcp%2fx",
    "/API/rpc/molly.extensions/list",
    "/api/RPC/molly.extensions/list",
    "/api/pty/./pty_1",
  ])("the spelling %s is refused, however it is read", (target) => {
    for (const method of ["GET", "POST", "PUT"]) expect(check(method, target).allowed, `${method} ${target}`).toBe(false)
  })

  test("methods that are not GET or POST are refused, whatever the route", () => {
    for (const method of ["PUT", "PATCH", "DELETE", "TRACE", "CONNECT", "OPTIONS", "get ", ""])
      expect(check(method, "/api/info").allowed, method).toBe(false)
  })

  test("what the opencode skill documents as reads and calling-session actions is allowed", () => {
    const allowed: [string, string][] = [
      ["GET", "/api/info"],
      ["get", "/api/session"],
      ["GET", "/api/session?limit=5"],
      ["GET", `/api/session/${OTHER}`],
      ["GET", `/api/session/${OTHER}/message?limit=10`],
      ["GET", `/api/session/${OTHER}/message/msg_1`],
      ["GET", `/api/session/${SELF}/context`],
      ["GET", `/api/session/${SELF}/diff`],
      ["GET", "/api/model"],
      ["GET", "/api/model/openai/gpt"],
      ["GET", "/api/provider"],
      ["GET", "/api/agent"],
      ["GET", "/api/vcs/status"],
      ["GET", "/api/location"],
      ["GET", "/api/project/proj_1"],
      ["GET", "/api/experimental/blob/blob_1"],
      ["POST", "/api/session"],
      ["POST", `/api/session/${SELF}/prompt`],
      ["POST", `/api/session/${SELF}/interrupt`],
      ["POST", `/api/session/${SELF}/compact`],
      ["POST", `/api/session/${SELF}/fork`],
      ["POST", `/api/experimental/session/${OTHER}/wait`],
      ["POST", "/api/experimental/generate/text"],
    ]
    for (const [method, target] of allowed) expect(check(method, target).allowed, `${method} ${target}`).toBe(true)
  })

  test("the path that is sent is the normalized one, with the query kept and a trailing slash dropped", () => {
    expect(check("GET", "/api/session/")).toEqual({ allowed: true, path: "/api/session" })
    expect(check("GET", "/api/session?limit=5&location[directory]=%2Ftmp%2Fp")).toMatchObject({
      allowed: true,
      path: "/api/session?limit=5&location[directory]=%2Ftmp%2Fp",
    })
    expect(check("GET", `/api/session/${encodeURIComponent("ses~1")}`)).toMatchObject({ allowed: true })
  })

  test("a query cannot turn a refused route into an allowed one, and a fragment is dropped", () => {
    expect(check("POST", "/api/rpc/molly.extensions/list?x=/api/session").allowed).toBe(false)
    expect(check("POST", "/api/rpc/molly.extensions/list#/api/info").allowed).toBe(false)
    expect(check("GET", "/api/info#/api/rpc/molly.extensions/list")).toEqual({ allowed: true, path: "/api/info" })
  })

  test("only the headers named in the policy may be set", () => {
    expect([...CodeModeApiPolicy.ALLOWED_HEADERS].sort()).toEqual(["accept", "content-type", "x-opencode-directory"])
  })
})

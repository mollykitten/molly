import { afterAll, describe, expect, test } from "bun:test"
import { CodeModeApiPolicy } from "@opencode/core/codemode/api-policy"
import { canonical } from "@molly/plugin-sandbox/paths"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs"
import os from "node:os"
import path from "node:path"

const SELF = "ses_self"
const OTHER = "ses_other"
const DIRECTORY = "/work/project"
const check = (method: string, target: string, extra: { requestDirectory?: string; body?: unknown } = {}) =>
  CodeModeApiPolicy.authorize({ method, target, sessionID: SELF, directory: DIRECTORY, ...extra })

describe("Code Mode API policy", () => {
  test.each([
    ["POST", "/api/rpc/molly.extensions/list"],
    ["POST", "/api/rpc/molly.settings/set"],
    // The sandbox settings, the consent to run without one among them: the person's alone.
    ["POST", "/api/rpc/molly.settings/updateSandbox"],
    // The import from Claude Code copies files into Molly's own folder, and it is for the window the user is looking at.
    ["POST", "/api/rpc/molly.claude-import/scan"],
    ["POST", "/api/rpc/molly.claude-import/apply"],
    ["GET", "/api/rpc/molly.claude-import/events"],
    ["POST", "/api/rpc/molly.onboarding/reset"],
    ["POST", "/api/./rpc/molly.claude-import/apply"],
    ["POST", "/api/rpc%2Fmolly.claude-import/apply"],
    ["POST", "/api/rpc/molly.links/trust"],
    // The sub-sessions plugin: a script must not click its own proposal card, nor read or change what the window shows.
    // The permission mode of a session: the user's alone. A script must not read it, nor loosen its own session's.
    ["POST", "/api/rpc/molly.sandbox/setPermissionMode"],
    ["POST", "/api/rpc/molly.sandbox/status"],
    ["POST", "/api/rpc/molly.sandbox/setpermissionmode"],
    ["PUT", `/api/session/${SELF}/permission/mode`],
    ["POST", "/api/rpc/molly.subsessions/start"],
    ["POST", "/api/rpc/molly.subsessions/dismiss"],
    ["POST", "/api/rpc/molly.subsessions/proposals"],
    ["POST", "/api/rpc/molly.subsessions/linked"],
    ["GET", "/api/rpc/molly.subsessions/events"],
    // Git and pull requests: a script must not bind a pull request, turn Auto-fix on, or merge. Those are the user's clicks.
    ["POST", "/api/rpc/molly.git/list"],
    ["POST", "/api/rpc/molly.git/bind"],
    ["POST", "/api/rpc/molly.git/unbind"],
    ["POST", "/api/rpc/molly.git/refresh"],
    ["POST", "/api/rpc/molly.git/setAutoFix"],
    ["POST", "/api/rpc/molly.git/merge"],
    ["POST", "/api/rpc/molly.git/detect"],
    // The hosts of Settings → Forges: a host in the list is trusted, so only the person adds or removes one. Not an agent, not a script.
    ["POST", "/api/rpc/molly.git/hosts"],
    ["POST", "/api/rpc/molly.git/addHost"],
    ["POST", "/api/rpc/molly.git/removeHost"],
    ["POST", "/api/rpc/molly.git/checkHost"],
    ["POST", "/api/rpc/molly.git/find"],
    // The sidebar: sections, pins and marks are the user's, and the search reads every session's transcript.
    ["POST", "/api/rpc/molly.sidebar/state"],
    ["POST", "/api/rpc/molly.sidebar/search"],
    ["POST", "/api/rpc/molly.sidebar/session.pin"],
    ["POST", "/api/rpc/molly.sidebar/section.create"],
    ["GET", "/api/rpc/molly.sidebar/events"],
    ["POST", "/api/rpc/molly.git/addhost"],
    ["GET", "/api/rpc/molly.git/events"],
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
    // The session list, other sessions' content, blobs, a new session and `generate` are out.
    ["GET", "/api/session"],
    ["GET", "/api/session/active"],
    ["GET", `/api/session/${OTHER}`],
    ["GET", `/api/session/${OTHER}/message`],
    ["GET", `/api/session/${OTHER}/message/msg_1`],
    ["GET", `/api/session/${OTHER}/context`],
    ["GET", `/api/session/${OTHER}/diff`],
    ["GET", "/api/experimental/blob/blob_1"],
    ["GET", "/api/project"],
    ["GET", "/api/project/proj_1"],
    ["GET", "/api/provider"],
    ["GET", "/api/provider/openai"],
    ["GET", "/api/model"],
    ["GET", "/api/model/openai/gpt"],
    ["GET", "/api/form"],
    ["GET", "/api/permission/request"],
    ["POST", "/api/session"],
    ["POST", "/api/experimental/generate/text"],
    ["POST", `/api/experimental/session/${OTHER}/wait`],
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
      ["GET", `/api/session/${SELF}`],
      ["GET", `/api/session/${SELF}/message?limit=10`],
      ["GET", `/api/session/${SELF}/message/msg_1`],
      ["GET", `/api/session/${SELF}/context`],
      ["GET", `/api/session/${SELF}/diff`],
      ["GET", "/api/model/default"],
      ["GET", "/api/agent"],
      ["GET", "/api/vcs/status"],
      ["GET", "/api/location"],
      ["POST", `/api/session/${SELF}/fork`],
      ["POST", `/api/session/${SELF}/interrupt`],
      ["POST", `/api/session/${SELF}/compact`],
      ["POST", `/api/experimental/session/${SELF}/wait`],
    ]
    for (const [method, target] of allowed) expect(check(method, target).allowed, `${method} ${target}`).toBe(true)
  })

  test("the path that is sent is the normalized one, with the query kept and a trailing slash dropped", () => {
    expect(check("GET", `/api/session/${SELF}/`)).toEqual({ allowed: true, path: `/api/session/${SELF}` })
    expect(check("GET", `/api/session/${SELF}/message?limit=5&location[directory]=%2Fwork%2Fproject`)).toMatchObject({
      allowed: true,
      path: `/api/session/${SELF}/message?limit=5&location[directory]=%2Fwork%2Fproject`,
    })
    expect(CodeModeApiPolicy.authorize({ method: "GET", target: `/api/session/${encodeURIComponent("ses~1")}`, sessionID: "ses~1" })).toMatchObject({ allowed: true })
  })

  test("a query cannot turn a refused route into an allowed one, and a fragment is dropped", () => {
    expect(check("POST", "/api/rpc/molly.extensions/list?x=/api/session").allowed).toBe(false)
    expect(check("POST", "/api/rpc/molly.extensions/list#/api/info").allowed).toBe(false)
    expect(check("GET", "/api/info#/api/rpc/molly.extensions/list")).toEqual({ allowed: true, path: "/api/info" })
  })

  test("only the headers named in the policy may be set", () => {
    expect([...CodeModeApiPolicy.ALLOWED_HEADERS].sort()).toEqual(["accept", "content-type", "x-opencode-directory"])
  })

  describe("prompt", () => {
    const prompt = (body: unknown) => check("POST", `/api/session/${SELF}/prompt`, { body: typeof body === "string" ? body : JSON.stringify(body) })

    test("plain text and a data: attachment are allowed", () => {
      expect(prompt({ text: "hi" }).allowed).toBe(true)
      expect(prompt({ text: "hi", resume: false, metadata: { a: 1 }, delivery: "steer" }).allowed).toBe(true)
      expect(prompt({ text: "see", files: [{ uri: "data:text/plain;base64,aGk=", name: "x.txt" }] }).allowed).toBe(true)
      expect(prompt({ text: "see", files: [{ uri: "DATA:text/plain;base64,aGk=" }] }).allowed).toBe(true)
    })

    test.each([
      ["a file: URL, which the server would read with its own rights", { text: "x", files: [{ uri: "file:///Users/u/.local/state/molly/service.json" }] }],
      ["a directory listing", { text: "x", files: [{ uri: "file:///Users/u/.ssh" }] }],
      ["a media: ref", { text: "x", files: [{ uri: "media:abc" }] }],
      ["a data: URL among file: URLs", { text: "x", files: [{ uri: "data:text/plain,hi" }, { uri: "file:///etc/passwd" }] }],
      ["a data: attachment whose source names a file", { text: "x", files: [{ uri: "data:text/plain,hi", source: { type: "file", path: "/etc/passwd", uri: "file:///etc/passwd" } }] }],
      ["a file: URL in upper case", { text: "x", files: [{ uri: "FILE:///etc/passwd" }] }],
      ["a file without a URI", { text: "x", files: [{ name: "x" }] }],
      ["a URI that only starts like data", { text: "x", files: [{ uri: " file:///etc/passwd" }] }],
      ["files that are not a list", { text: "x", files: "file:///etc/passwd" }],
      ["agents", { text: "x", agents: [{ name: "build" }] }],
      ["skills", { text: "x", skills: [{ id: "any" }] }],
      ["an unknown key", { text: "x", model: { providerID: "a", id: "b" } }],
    ])("%s is refused", (_name, body) => {
      expect(prompt(body).allowed).toBe(false)
    })

    test("a missing, non-JSON or non-object body is refused", () => {
      expect(check("POST", `/api/session/${SELF}/prompt`).allowed).toBe(false)
      expect(prompt("not json").allowed).toBe(false)
      expect(prompt("[1]").allowed).toBe(false)
      expect(prompt("null").allowed).toBe(false)
      expect(check("POST", `/api/session/${SELF}/prompt`, { body: new Uint8Array([123, 125]) }).allowed).toBe(false)
    })
  })

  describe("directory", () => {
    test.each([
      "/work/project",
      "/work/project/",
      "/work/project/packages/app",
      "/work/project/./src",
    ])("the session's own folder %s may be named", (directory) => {
      expect(check("GET", `/api/vcs/diff?location[directory]=${encodeURIComponent(directory)}`).allowed).toBe(true)
      expect(check("GET", "/api/vcs/diff", { requestDirectory: directory }).allowed).toBe(true)
    })

    test.each([
      "/work/other",
      "/work/project-evil",
      "/work",
      "/",
      "/work/project/../other",
      "/work/project/../../etc",
      "relative/path",
      "",
    ])("another folder %s may not, in the query or in the header", (directory) => {
      expect(check("GET", `/api/vcs/diff?location[directory]=${encodeURIComponent(directory)}`).allowed, `query ${directory}`).toBe(false)
      expect(check("GET", "/api/vcs/diff", { requestDirectory: directory }).allowed, `header ${directory}`).toBe(false)
    })

    test("a second value, another location key, or a folder when the session's own is unknown are refused", () => {
      expect(check("GET", "/api/vcs/diff?location[directory]=/work/project&location[directory]=/etc").allowed).toBe(false)
      expect(check("GET", "/api/vcs/diff?location[workspaceID]=wrk_1").allowed).toBe(false)
      expect(check("GET", "/api/vcs/diff?location=%7B%7D").allowed).toBe(false)
      expect(CodeModeApiPolicy.authorize({ method: "GET", target: "/api/vcs/diff?location[directory]=/work/project", sessionID: SELF }).allowed).toBe(false)
      expect(CodeModeApiPolicy.authorize({ method: "GET", target: "/api/vcs/diff", sessionID: SELF }).allowed).toBe(true)
    })
  })

  describe("symlinks", () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "oc-policy-")))
    const project = path.join(root, "project")
    const other = path.join(root, "other-repo")
    mkdirSync(path.join(project, "sub"), { recursive: true })
    mkdirSync(other)
    symlinkSync(other, path.join(project, "link"))
    symlinkSync(project, path.join(root, "alias"))
    afterAll(() => rmSync(root, { recursive: true, force: true }))
    const diff = (directory: string, session = project, header = false) =>
      CodeModeApiPolicy.authorize({
        method: "GET",
        target: header ? "/api/vcs/diff" : `/api/vcs/diff?location[directory]=${encodeURIComponent(directory)}`,
        sessionID: SELF,
        directory: session,
        requestDirectory: header ? directory : undefined,
        real: canonical,
      })

    test("a link inside the project that points at another repository does not pass, in the query or the header", () => {
      for (const header of [false, true]) {
        expect(diff(path.join(project, "link"), project, header).allowed, `header=${header}`).toBe(false)
        expect(diff(path.join(project, "link", "deeper"), project, header).allowed).toBe(false)
        expect(diff(`${project}/link/../sub`, project, header).allowed).toBe(false)
      }
    })

    test("real folders, new folders and the session's folder spelled through a link still pass", () => {
      for (const header of [false, true]) {
        expect(diff(path.join(project, "sub"), project, header).allowed).toBe(true)
        expect(diff(path.join(project, "not-yet-created", "x"), project, header).allowed).toBe(true)
        expect(diff(project, path.join(root, "alias"), header).allowed).toBe(true)
        expect(diff(path.join(root, "alias", "sub"), project, header).allowed).toBe(true)
      }
    })

    test("a session whose own folder is a link to another repository does not widen to it", () => {
      expect(diff(other, path.join(project, "sub")).allowed).toBe(false)
    })
  })
})

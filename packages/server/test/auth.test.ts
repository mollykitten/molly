import { expect, test } from "bun:test"
import { ServerAuth } from "@opencode/server/auth"
import { Option, Redacted } from "effect"

test("accepts only the fixed opencode username", () => {
  const config = { password: Option.some("secret"), username: "opencode" }
  expect(ServerAuth.authorized({ username: "opencode", password: Redacted.make("secret") }, config)).toBe(true)
  expect(ServerAuth.authorized({ username: "custom", password: Redacted.make("secret") }, config)).toBe(false)
})

test("session tokens expire, resist tampering, and are revoked by changing the password", () => {
  const config = { password: Option.some("secret"), username: "opencode" }
  const now = Date.now()
  const token = ServerAuth.issueSession(config, now)
  if (!token) throw new Error("Expected a session token")
  expect(ServerAuth.verifySession(token, config, now)).toBe(true)
  expect(ServerAuth.authorized({ username: "opencode", password: Redacted.make(token) }, config)).toBe(true)
  expect(ServerAuth.verifySession(token, config, now + ServerAuth.SESSION_TTL_SECONDS * 1000)).toBe(false)
  expect(ServerAuth.verifySession(`${token}x`, config, now)).toBe(false)
  const parts = token.split(".")
  expect(ServerAuth.verifySession(`${Number(parts[0]) + 1}.${parts[1]}`, config, now)).toBe(false)
  expect(ServerAuth.verifySession(token, { ...config, password: Option.some("rotated") }, now)).toBe(false)
  expect(ServerAuth.issueSession({ ...config, password: Option.none() })).toBeUndefined()
})

test("compares credentials of any length and shape without crashing or accepting near misses", () => {
  const config = { password: Option.some("secret"), username: "opencode" }
  const check = (username: string, password: string) =>
    ServerAuth.authorized({ username, password: Redacted.make(password) }, config)
  expect(check("opencode", "secret")).toBe(true)
  expect(check("opencode", "")).toBe(false)
  expect(check("opencode", "secre")).toBe(false)
  expect(check("opencode", "secrets")).toBe(false)
  expect(check("opencode", "x".repeat(100_000))).toBe(false)
  expect(check("", "secret")).toBe(false)
  expect(check("opencodeX", "secret")).toBe(false)
  expect(check("opencode", "secret\0")).toBe(false)
  expect(ServerAuth.authorized({ username: "opencode", password: Redacted.make("secret") }, { ...config, password: Option.none() })).toBe(false)
})

test("the server's own credential in a URL is redacted where URLs are recorded", async () => {
  const { UrlParams } = await import("effect/http")
  const redacted = UrlParams.redactUrl("http://127.0.0.1:1/api/pty/x?auth_token=c2VjcmV0&keep=1", ServerAuth.REDACTED_QUERY_NAMES)
  expect(redacted).not.toContain("c2VjcmV0")
  expect(redacted).toContain("keep=1")
})

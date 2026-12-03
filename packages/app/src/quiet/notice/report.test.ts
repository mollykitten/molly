import { describe, expect, test } from "bun:test"
import { crashReport, redact, safeAddress } from "./report"

// A report is shared with someone else, so each row is a way the user's identity or a credential could ride along.
describe("redact", () => {
  const secrets: Array<[string, string]> = [
    ["a macOS home folder", "at open (/Users/alina/dev/molly/app.ts:12:3)"],
    ["a Linux home folder", "ENOENT /home/alina/.config/molly/config.json"],
    ["a Windows home folder", "C:\\Users\\Alina\\AppData\\Local\\Molly\\log.txt"],
    ["a bearer token", "fetch failed: Authorization: Bearer abcDEF123456789xyz"],
    ["an authorization header in JSON", '{"authorization":"Basic dXNlcjpwYXNz"}'],
    ["a token query parameter", "GET /pair?token=Zk39sj2Hs8dLq1 failed"],
    ["a JSON api key", '{"apiKey": "super-secret-value", "ok": true}'],
    ["a password field", "password: hunter2hunter2"],
    ["an OpenAI-style key", "provider rejected sk-proj-abcdefghijklmnop12345678"],
    ["a GitHub token", "clone failed ghp_abcdefghijklmnopqrstuvwxyz0123456789"],
    ["credentials in a URL", "could not reach https://alina:s3cret@git.example.com/repo.git"],
    ["a JSON web token", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r"],
    ["an e-mail address", "signed in as alina@example.com"],
    ["a long mixed key", "key a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6a7b8c9d0e1f2 here"],
    ["a Windows home folder with a space", "C:\\Users\\Mary Ann\\AppData\\Local\\Molly"],
    ["an authorization scheme of another name", "Authorization: ApiKey abc123def456"],
    ["a second cookie", "Cookie: sid=abc111; csrf=def222xyz"],
    ["key and code in a query string", "GET /cb?key=k3y9value&code=c0de7777&ok=1"],
    ["a GitLab token", "glpat-abcdefghij0123456789"],
    ["a Hugging Face token", "hf_abcdefghijklmnopqrstuvwx0123"],
    ["a Stripe key", "sk_live_abcdefghijklmnop1234"],
    ["the key of a server in the route", "/server/aHR0cDovLzE5Mi4xNjguMS41OjQwOTY/session/ses_1"],
    ["the name of a disk", "ENOENT /Volumes/ClientAcme/repo/a.ts"],
    ["a quoted value with an escaped quote", '{"token":"ab\\"cd1234xyz"}'],
  ]

  test.each(secrets)("removes %s", (_name, text) => {
    const result = redact(text)

    const leaked = [
      "alina",
      "Alina",
      "abcDEF123456789xyz",
      "dXNlcjpwYXNz",
      "Zk39sj2Hs8dLq1",
      "super-secret-value",
      "hunter2hunter2",
      "sk-proj-abcdefghijklmnop12345678",
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "s3cret",
      "dBjftJeZ4CVPmB92K27uhbUJU1p1r",
      "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6a7b8c9d0e1f2",
      "Mary",
      "abc123def456",
      "def222xyz",
      "k3y9value",
      "c0de7777",
      "glpat-abcdefghij0123456789",
      "hf_abcdefghijklmnopqrstuvwx0123",
      "sk_live_abcdefghijklmnop1234",
      "aHR0cDovLzE5Mi4xNjguMS41OjQwOTY",
      "ClientAcme",
      "cd1234xyz",
    ]

    expect(leaked.filter((value) => result.includes(value))).toEqual([])
  })

  test("keeps what finds the fault: the folder below the home, the host and the message", () => {
    expect(redact("at open (/Users/alina/dev/molly/app.ts:12:3)")).toBe("at open (~/dev/molly/app.ts:12:3)")
    expect(redact("could not reach https://alina:s3cret@git.example.com/repo.git")).toBe(
      "could not reach https://git.example.com/repo.git",
    )
    expect(redact("TypeError: Cannot read properties of undefined (reading 'id')")).toBe(
      "TypeError: Cannot read properties of undefined (reading 'id')",
    )
  })

  test("leaves plain words and short numbers alone", () => {
    expect(redact("session ses_01 failed after 3000 ms in the composer")).toBe(
      "session ses_01 failed after 3000 ms in the composer",
    )
  })
})

// A crash report is built while the app is down, so no stack, however long or odd, may stall it.
describe("redact cost", () => {
  const inputs: Array<[string, string]> = [
    ["a repeated keyword", "token".repeat(4000)],
    ["a long run of letters", "a".repeat(60_000)],
    ["a long run of dotted letters", "a.".repeat(30_000)],
    ["a long run of dashed letters", "ab-".repeat(20_000)],
    ["a long run of digits and letters", "a1".repeat(30_000)],
    ["many at-signs", "a@".repeat(20_000)],
  ]

  test.each(inputs)("handles %s quickly", (_name, text) => {
    const start = performance.now()
    redact(text)

    expect(performance.now() - start).toBeLessThan(500)
  })
})

describe("safeAddress", () => {
  test("drops the query and the fragment, where a pairing code or a token can be", () => {
    expect(safeAddress("http://localhost:4096/server/abc/session/ses_1?token=secret#x")).toBe(
      "http://localhost:4096/server/abc/session/ses_1",
    )
    expect(safeAddress("app://molly/")).toBe("app://molly/")
  })
})

describe("crashReport", () => {
  test("states what was running and carries the error with nothing identifying", () => {
    const report = crashReport({
      error: "Error: boom\n    at run (/Users/alina/dev/molly/x.ts:1:1)",
      version: "1.2.3",
      platform: "desktop",
      os: "macos",
      address: "app://molly/?code=123456",
      status: 500,
    })

    expect(report).toBe(
      [
        "Molly crash report",
        "Version: 1.2.3",
        "Platform: desktop / macos",
        "Page: app://molly/",
        "Status: 500",
        "",
        "Error: boom",
        "    at run (~/dev/molly/x.ts:1:1)",
      ].join("\n"),
    )
  })
})

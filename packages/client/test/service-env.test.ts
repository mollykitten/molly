import { expect, test } from "bun:test"
import { envFingerprint, fingerprintOf, withoutEnvFingerprint } from "../src/service-env"

test("only the two privacy settings that are set make a fingerprint, in a stable order", () => {
  expect(envFingerprint({})).toBe("")
  expect(envFingerprint({ OPENCODE_DISABLE_FREE_MODELS: "", HOME: "/Users/me" })).toBe("")
  expect(envFingerprint({ OPENCODE_DISABLE_FREE_MODELS: "1", OPENCODE_BRAND: "molly", HOME: "/Users/me" })).toBe(
    "+brand-molly.disable-free-models-1",
  )
})

test("the CLI's own version is what is left without the fingerprint", () => {
  expect(withoutEnvFingerprint("2.0.32+brand-molly.disable-free-models-1")).toBe("2.0.32")
  expect(withoutEnvFingerprint("0.0.0-beta-2")).toBe("0.0.0-beta-2")
})

test("a registered version's fingerprint is its build metadata, empty when it has none", () => {
  expect(fingerprintOf("2.0.32+brand-molly.disable-free-models-1")).toBe("+brand-molly.disable-free-models-1")
  expect(fingerprintOf("2.0.32")).toBe("")
})

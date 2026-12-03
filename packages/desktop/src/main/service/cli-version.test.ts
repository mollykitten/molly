import { describe, expect, test } from "bun:test"
import { envFingerprint } from "@opencode/client/service-env"
import { mollyServiceEnv } from "../../shared/molly-identity"
import { keptStages, serviceVersion, shouldRetryEnsure, stageName } from "./cli-version"

describe("cli-version", () => {
  test.each([
    { channel: "beta" as const, isolated: false, mode: "initial" as const, version: "0.0.0-beta-2", expected: undefined },
    { channel: "beta" as const, isolated: true, mode: "initial" as const, version: "0.0.0-beta-2", expected: "0.0.0-beta-2" },
    { channel: "prod" as const, isolated: false, mode: "initial" as const, version: "2.0.32", expected: "2.0.32" },
  ])("serviceVersion($channel, isolated=$isolated) -> $expected", (input) => {
    expect(serviceVersion(input)).toBe(input.expected)
  })

  test.each([
    { bundled: "0.0.0-beta-2", running: "0.0.0-beta-1", expected: ["0.0.0-beta-2-arm64", "0.0.0-beta-1-arm64"] },
    { bundled: "0.0.0-beta-2", running: "0.0.0-beta-2", expected: ["0.0.0-beta-2-arm64"] },
    { bundled: "2.0.32", running: undefined, expected: ["2.0.32-arm64"] },
  ])("keptStages($bundled, $running)", (input) => {
    expect(keptStages(input.bundled, input.running, "arm64")).toEqual(input.expected)
  })

  test.each([
    { version: undefined, message: "Background service failed to start", expected: true },
    { version: undefined, message: "Timed out waiting for the background service to start", expected: true },
    {
      version: undefined,
      message: "Background service uses an incompatible health protocol. Update this client or explicitly restart the service.",
      expected: false,
    },
    { version: "2.0.32", message: "Background service failed to start", expected: false },
  ])("shouldRetryEnsure($version, $message) -> $expected", (input) => {
    expect(shouldRetryEnsure(input.version, input.message)).toBe(input.expected)
  })

  // A service that outlives the app keeps the environment it started with, so a service from a build without the
  // privacy settings must not count as the current one: it registers the CLI's version, this expects more.
  test("a service started without Molly's privacy settings is not the current version", () => {
    const base = { channel: "prod" as const, isolated: false, mode: "initial" as const, version: "2.0.32" }
    const current = serviceVersion({ ...base, env: mollyServiceEnv() })

    expect(current).toBe("2.0.32+brand-molly.disable-free-models-1")
    expect(current).not.toBe(serviceVersion({ ...base, env: {} }))
    expect(serviceVersion({ ...base, env: {} })).toBe("2.0.32")
    // What the server registers for the same environment is what the app expects.
    expect(base.version + envFingerprint(mollyServiceEnv())).toBe(current)
    // Dropping one of the two settings changes the version too.
    expect(serviceVersion({ ...base, env: { OPENCODE_BRAND: "molly" } })).not.toBe(current)
  })

  test("the staged copy of a running service keeps its plain name", () => {
    expect(stageName("2.0.32+brand-molly.disable-free-models-1", "arm64")).toBe("2.0.32-arm64")
    expect(keptStages("2.0.32", "2.0.32+brand-molly.disable-free-models-1", "arm64")).toEqual(["2.0.32-arm64"])
  })
})

import { describe, expect, test } from "bun:test"
import { envFingerprint } from "@opencode/client/service-env"
import { mollyServiceEnv } from "../../shared/molly-identity"
import { keptStages, meetsRequirement, mismatchKind, serviceRequirement, shouldRetryEnsure, stageName } from "./cli-version"

describe("cli-version", () => {
  const FP = "+brand-molly.disable-free-models-1"
  const molly = mollyServiceEnv()

  test.each([
    { channel: "beta" as const, isolated: false, mode: "initial" as const, expected: undefined },
    { channel: "beta" as const, isolated: true, mode: "initial" as const, expected: "0.0.0-beta-2" + FP },
    { channel: "prod" as const, isolated: false, mode: "initial" as const, expected: "0.0.0-beta-2" + FP },
    { channel: "prod" as const, isolated: false, mode: "reconnect" as const, expected: undefined },
  ])("serviceRequirement($channel, isolated=$isolated, $mode) -> exact $expected", (input) => {
    const requirement = serviceRequirement({ ...input, version: "0.0.0-beta-2", env: molly })

    expect(requirement.exact).toBe(input.expected)
    expect(requirement.fingerprint).toBe(FP)
  })

  // The probe, `Service.ensure` and the look at a running service all ask this one predicate.
  test("a release needs the CLI's version and the fingerprint; a Beta or a reconnect needs the fingerprint at least", () => {
    const base = { isolated: false, version: "2.0.32", env: molly }
    const release = serviceRequirement({ ...base, channel: "prod", mode: "initial" })
    const beta = serviceRequirement({ ...base, channel: "beta", mode: "initial" })
    const reconnect = serviceRequirement({ ...base, channel: "prod", mode: "reconnect" })

    expect(meetsRequirement(release, "2.0.32" + FP)).toBe(true)
    expect(meetsRequirement(release, "2.0.31" + FP)).toBe(false)
    // The same CLI, started without the privacy settings: not the service this app runs against.
    expect(meetsRequirement(release, "2.0.32")).toBe(false)
    expect(meetsRequirement(release, undefined)).toBe(false)

    for (const requirement of [beta, reconnect]) {
      expect(meetsRequirement(requirement, "2.0.31" + FP)).toBe(true)
      expect(meetsRequirement(requirement, "2.0.32")).toBe(false)
      expect(meetsRequirement(requirement, "2.0.32+brand-molly")).toBe(false)
      expect(meetsRequirement(requirement, undefined)).toBe(false)
    }
  })

  test("the mismatch says whether the CLI or the settings differ", () => {
    const base = { channel: "prod" as const, isolated: false, mode: "initial" as const, version: "2.0.32", env: molly }
    const release = serviceRequirement(base)
    const beta = serviceRequirement({ ...base, channel: "beta" })

    expect(mismatchKind(release, "2.0.31" + FP)).toBe("version")
    expect(mismatchKind(release, "2.0.32")).toBe("settings")
    expect(mismatchKind(release, "2.0.31")).toBe("version")
    expect(mismatchKind(beta, "2.0.31")).toBe("settings")
    expect(mismatchKind(release, undefined)).toBe("version")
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
    const current = serviceRequirement({ ...base, env: molly })

    expect(current.exact).toBe("2.0.32" + FP)
    expect(serviceRequirement({ ...base, env: {} }).exact).toBe("2.0.32")
    // What the server registers for the same environment is what the app expects.
    expect(base.version + envFingerprint(molly)).toBe(current.exact)
    // Dropping one of the two settings changes the requirement too.
    expect(serviceRequirement({ ...base, env: { OPENCODE_BRAND: "molly" } }).exact).not.toBe(current.exact)
  })

  test("the staged copy of a running service keeps its plain name", () => {
    expect(stageName("2.0.32+brand-molly.disable-free-models-1", "arm64")).toBe("2.0.32-arm64")
    expect(keptStages("2.0.32", "2.0.32+brand-molly.disable-free-models-1", "arm64")).toEqual(["2.0.32-arm64"])
  })
})

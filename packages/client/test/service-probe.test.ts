import { afterAll, expect, test } from "bun:test"
import { probeResult } from "../src/service-probe"

// What the server answers on /api/info: the bare CLI version, never the registered `<version>+<fingerprint>`.
const server = Bun.serve({
  port: 0,
  fetch: () => Response.json({ version: "2.0.32", pid: 4242 }),
})

afterAll(() => server.stop(true))

test.each([
  { registered: "2.0.32", answered: true },
  { registered: "2.0.32+brand-molly.disable-free-models-1", answered: true },
  { registered: "2.0.31+brand-molly.disable-free-models-1", answered: false },
])("probeResult($registered) answered=$answered", async (input) => {
  const probed = await probeResult({ id: "a", url: server.url.origin, pid: 4242, version: input.registered })

  expect(probed.service !== undefined).toBe(input.answered)
  // `ensure` compares this with the version the app requires, so it must be the registered one.
  if (input.answered) expect(probed.service?.version).toBe(input.registered)
})

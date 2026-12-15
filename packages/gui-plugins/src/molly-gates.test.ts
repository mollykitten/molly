import { expect, test } from "bun:test"
import { builtins } from "./main"

// The contract: Molly's app has no way to start an install of upstream's CLI on another machine, or to open remote
// access. SSH is on because it installs Molly's own CLI (`ssh/molly-remote.ts`). The window half (`renderer.ts`) reads
// the same constants, but it cannot load under bun test (solid's server build), so only the main half is checked here.
test("WSL and pairing stay reserved as built-ins but load no main code; SSH loads its own", () => {
  const entries = builtins.filter((entry) => ["ssh", "wsl", "pairing"].includes(entry.id))
  const loaded = entries.filter((entry) => entry.mainEntry).map((entry) => entry.id)

  expect(entries.map((entry) => entry.id).sort()).toEqual(["pairing", "ssh", "wsl"])
  expect(loaded).toEqual(["ssh"])
})

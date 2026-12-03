import { expect, test } from "bun:test"
import { builtins } from "./main"

// The contract: Molly's app has no way to start an install of upstream's CLI on another machine, or to open remote access. The window half
// (`renderer.ts`) reads the same constant, but it cannot load under bun test (solid's server build), so only the main
// half is checked here.
test("SSH, WSL and pairing stay reserved as built-ins but load no main code", () => {
  const entries = builtins.filter((entry) => ["ssh", "wsl", "pairing"].includes(entry.id))

  expect(entries.map((entry) => entry.id).sort()).toEqual(["pairing", "ssh", "wsl"])
  expect(entries.map((entry) => entry.mainEntry)).toEqual([undefined, undefined, undefined])
})

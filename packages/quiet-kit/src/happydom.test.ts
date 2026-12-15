import { expect, test } from "bun:test"

// `createListRoving` and others wait for an observer; without the patch in `test/happydom.ts` they failed now and then.
test("a MutationObserver in the test DOM survives a garbage collection", async () => {
  const root = document.createElement("div")
  let calls = 0
  const observer = new MutationObserver(() => calls++)

  document.body.append(root)
  observer.observe(root, { childList: true })
  await Bun.sleep(1)
  Bun.gc(true)
  root.append(document.createElement("p"))
  await Bun.sleep(1)
  expect(calls).toBe(1)

  observer.disconnect()
  root.append(document.createElement("p"))
  await Bun.sleep(1)
  expect(calls).toBe(1)
  root.remove()
})

// Makes a page deterministic before it runs: a seeded Math.random (the mascot and the field draw from it) and the
// theme tweak of the mockups. Used for the artboards and for the app, so both sides see the same glyphs.
export async function prepare(page, { theme }) {
  await page.addInitScript(
    ({ theme }) => {
      window.__QT = theme
      let a = 0x9e3779b9
      Math.random = () => {
        a |= 0
        a = (a + 0x6d2b79f5) | 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
    },
    { theme },
  )
}

/**
 * Fills a MOLLY_HOME with the sample content of mockup 10 (Memory), through the engine's own functions, so the real app
 * can be looked at without waiting for anything to be learned. It refuses to run without an explicit MOLLY_HOME and never
 * touches `~/.molly`.
 *
 *   MOLLY_HOME=$(mktemp -d) bun run script/seed-memory.ts
 */
import { homedir } from "node:os"
import path from "node:path"
import { Engine } from "../src/engine.js"
import { Home } from "../src/home.js"
import { Memory } from "../src/memory.js"

const raw = process.env.MOLLY_HOME?.trim()
if (!raw) throw new Error("Set MOLLY_HOME to a scratch directory first; this script never writes to the default ~/.molly.")
const home = Home.resolve(process.env)
if (path.resolve(path.dirname(home.root)) === path.join(homedir(), ".molly")) throw new Error("Refusing to seed ~/.molly.")

const session = process.env.SEED_SESSION ?? "ses_seed"
const evidence = (why: string) => [{ sessionID: session, messageID: "msg_seed", why }]
const skill = async (name: string, description: string, project: string, uses: number, why: string, source: "review" | "propose-tool" = "review") => {
  const staged = await Engine.stage(home, { kind: "skill_create", name, description, body: `# ${name}\n\n${description}` }, { why, evidence: evidence(why), source, project })
  if (!staged.ok) throw new Error(staged.reason)
  await Engine.approve(home, staged.candidate.id)
  for (let i = 0; i < uses; i++) await Engine.recordUse(home, name)
}

await skill("arm64-emulator-check", "Build only for android-arm64 and install the APK with adb install -r.", "sota-client", 5, "Seen in several sessions.")
await skill("dart-format-on-save", "Format with dart format only on files the change touches.", "sota-client", 2, "The user corrected formatting.")
await skill("lumea-log-triage", "Read a customer log bundle from newest to oldest and name the first failure.", "lumea-app", 7, "The user described the order.")
await skill("sing-box-migration", "Config keys that changed in sing-box 1.13 and how to map them.", "kittencore", 9, "Worked out in a migration.")
await skill("flutter-test-first", "Run the nearest test file before and after a change in lib/.", "sota-client", 14, "The user asked for it.")

// A rollback, two flags (they show in History), and a bulk approve that leaves a snapshot.
const rolled = (await Engine.list(home, "applied")).find((item) => item.name === "dart-format-on-save")!
await Engine.rollback(home, rolled.ledgerEntry!)
await Engine.setFlag(home, "sing-box-migration", "pinned", true)
await Engine.setFlag(home, "sing-box-migration", "locked", true)
await Engine.setFlag(home, "flutter-test-first", "pinned", true)
for (const name of ["bulk-one", "bulk-two"]) {
  const staged = await Engine.stage(home, { kind: "skill_create", name, description: `Sample ${name}`, body: `# ${name}\n\nSample.` }, { why: "Sample.", evidence: evidence("Sample."), source: "review" })
  if (!staged.ok) throw new Error(staged.reason)
}
await Engine.approveAll(home)
for (const name of ["bulk-one", "bulk-two"]) await Engine.forget(home, name, "user")

// Facts: one saved in each store, one waiting.
const project = Memory.slug(process.env.SEED_PROJECT ?? "/work/sota-client")
for (const [store, text, quote] of [
  ["user", "The user writes in Russian and reads English.", "I write in Russian and read English"],
  ["environment", "The machine is a MacBook with zsh and the Android emulator.", "I use a MacBook with zsh and the Android emulator"],
  ["project", "The sota-client app is written in Flutter.", "sota-client is a Flutter app"],
] as const) {
  const staged = await Engine.stageFact(home, { store, project: store === "project" ? project : undefined, text, quote }, { why: "Stated by the user.", evidence: evidence("Stated by the user."), source: "review", project: "sota-client" })
  if (!staged.ok) throw new Error(staged.reason)
  await Engine.approve(home, staged.candidate.id)
}

// Waiting for the user.
for (const [name, description, why] of [
  ["android-netswitch-race", "On a network change, wait for the old core to close first, then start the new one.", "Tunnel drops on network switch."],
  ["read-tests-before-edit", "In Dart projects, read the tests of a file before editing it.", "Seen in 6 of 9 sessions in sota-client."],
] as const) {
  const staged = await Engine.stage(home, { kind: "skill_create", name, description, body: `# ${name}\n\n${description}` }, { why, evidence: evidence(why), source: "review", project: "sota-client" })
  if (!staged.ok) throw new Error(staged.reason)
}
await Engine.markReview(home, { last: Date.now(), candidates: 2 })

console.log(`seeded ${home.root}`)

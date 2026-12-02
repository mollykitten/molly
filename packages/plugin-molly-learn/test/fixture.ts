import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Home } from "../src/home.js"
import { Ledger } from "../src/ledger.js"

export const SKILL = (name = "release-notes", extra = "") =>
  `---\nname: ${name}\ndescription: Write release notes in the user's format\nversion: 1\n---\n\n# Release notes\n\nUse a short bullet per change.\n${extra}`

export async function temp() {
  const dir = await mkdtemp(path.join(tmpdir(), "molly-learn-"))
  const home: Home.Info = Home.resolve({ MOLLY_HOME: dir })
  return { dir, home, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

export const fields = (name = "release-notes") => ({
  name,
  description: "Write release notes in the user's format",
  body: "# Release notes\n\nUse one short bullet per change, newest first, no ticket numbers.",
})

export const create = (name = "release-notes") => ({ kind: "skill_create" as const, ...fields(name) })

export const meta = {
  why: "The user corrected the format of release notes twice.",
  evidence: [{ sessionID: "ses_1", messageID: "msg_1", why: "format correction" }],
  source: "propose-tool" as const,
}

/** Ledger entries without the completion markers that follow each file write. */
export const changes = async (home: Home.Info) => (await Ledger.read(home)).filter((entry) => entry.action !== "applied")

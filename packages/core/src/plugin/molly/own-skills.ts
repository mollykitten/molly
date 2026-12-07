export * as OwnSkills from "./own-skills.js"

import { realpathSync } from "node:fs"
import path from "node:path"
import { FSUtil } from "@opencode/util/fs-util"
import { Effect } from "effect"
import { SkillFile } from "../../config/plugin/skill-file.js"
import { SkillScan } from "../../config/plugin/skill-scan.js"
import type { Skill } from "../../skill.js"
import { ClaudeSources } from "./claude-import-sources.js"
import { ExtensionDigest } from "./extension-digest.js"
import { MollyHome } from "./home.js"

/**
 * The skills of `$MOLLY_HOME/skills`, as the last scan found them. The scan is an effect and the registry's transform is
 * not, so the transform adds this list. The import runs the scan again after it copies a skill, and so does the approval of
 * a changed one, so what is loaded is what was read when the approval was given.
 */
let current: readonly Skill.Info[] = []

export const list = (): readonly Skill.Info[] => current

export const refresh = Effect.fn("MollyOwnSkills.refresh")(function* () {
  const fs = yield* FSUtil.Service
  const root = MollyHome.skills()
  const found: Skill.Info[] = []
  const resolved = yield* fs.realPath(root).pipe(Effect.orElseSucceed(() => undefined))
  if (resolved) {
    for (const file of yield* SkillScan.scan(resolved).pipe(Effect.provideService(FSUtil.Service, fs), Effect.orElseSucceed(() => [] as string[]))) {
      const read = ClaudeSources.readRegular(file, ClaudeSources.MAX_TEXT)
      if (read.kind !== "text") continue
      const parsed = SkillFile.parse(resolved, file, read.text)
      if (parsed._tag === "Parsed") found.push(parsed.skill)
    }
  }
  current = found
})

/**
 * The unit of `$MOLLY_HOME/skills` a skill file is in: what the digest and the approval are for (see
 * `ExtensionDigest.skillUnit`, the one rule both sides use). A skill nested deeper belongs to the folder at the top, a loose
 * `<id>.md` is a unit of its own name, and `SKILL.md` at the top is the unit `SKILL.md`.
 */
export function unitOf(skill: Pick<Skill.Info, "path">): string {
  let root = MollyHome.skills()
  try {
    root = realpathSync(root)
  } catch {
    // the folder is not there: the path is compared as it is
  }
  return ExtensionDigest.skillUnit(path.relative(root, skill.path))
}

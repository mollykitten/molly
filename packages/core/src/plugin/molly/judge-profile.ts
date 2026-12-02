export * as JudgeProfile from "./judge-profile.js"

import { writeFileAtomic } from "@opencode/plugin-molly-sandbox/user-config"
import { Data, Effect, Option, Semaphore } from "effect"
import { createHash } from "node:crypto"
import { readFile, realpath } from "node:fs/promises"
import path from "node:path"
import { MollyHome } from "./home.js"
import { JudgeTrust } from "./judge-trust.js"
import { VerifyProfile } from "./verify-profile.js"

/** The project's verify profile as the judge sees it, and the approval store beside the user's judge settings. */

export const sha = (text: string) => createHash("sha256").update(text).digest("hex")

export const read = (file: string) => Effect.tryPromise(() => readFile(file, "utf8")).pipe(Effect.option)

export type Loaded =
  | { readonly _tag: "missing"; readonly hash: "absent" }
  | { readonly _tag: "present"; readonly hash: string; readonly parsed: VerifyProfile.Parsed }

/** `.molly/verify.json` of a project. The hash is of the text as read, so an approval is pinned to exactly these bytes. */
export const load = Effect.fn("JudgeProfile.load")(function* (directory: string) {
  const text = yield* read(path.join(directory, VerifyProfile.FILE))
  if (Option.isNone(text)) return { _tag: "missing", hash: "absent" } as Loaded
  return { _tag: "present", hash: sha(text.value), parsed: VerifyProfile.parse(text.value) } as Loaded
})

/** The key a project's approval is stored under: the real directory, so a symlink does not give two identities. */
export const projectKey = (directory: string) =>
  Effect.tryPromise(() => realpath(directory)).pipe(Effect.orElseSucceed(() => directory))

export const trustFile = () => path.join(MollyHome.judge(), JudgeTrust.FILE)

/** Profiles the user approved, kept in molly's own data directory. */
export const trustStore = Effect.fn("JudgeProfile.trustStore")(function* () {
  return JudgeTrust.parse(Option.getOrUndefined(yield* read(trustFile())))
})

/**
 * One writer at a time for the whole read, add, rename chain, whoever asks: `/judge trust` and the settings RPC (any
 * project) share this lock, so neither loses the other's entry. The file goes through a uniquely named temporary file, a
 * rename, and 0600 in a 0700 directory, like the rest of `$MOLLY_HOME`.
 */
const trustLock = Semaphore.makeUnsafe(1)

const approve = (directory: string, hash: string) =>
  Effect.tryPromise(async () => {
    const current = JudgeTrust.parse(await readFile(trustFile(), "utf8").catch(() => undefined))
    writeFileAtomic(trustFile(), JudgeTrust.render(JudgeTrust.approve(current, directory, hash)))
  }).pipe(Semaphore.withPermit(trustLock))

/** There is no usable profile to approve. `message` says whether the file is absent or what is wrong with it. */
export class NothingToTrust extends Data.TaggedError("NothingToTrust")<{ readonly message: string }> {}
/** The file is no longer the one the user was shown. Nothing was written. */
export class Stale extends Data.TaggedError("Stale")<{ readonly message: string }> {}
export class StoreFailed extends Data.TaggedError("StoreFailed")<{ readonly message: string }> {}

/**
 * Approves a project's verify profile: the one place that writes the approval store. `/judge trust` and the settings
 * page (the Trust button, which must send the hash it showed) both end here. With `expectedHash` the approval only goes
 * through when the file still has that hash.
 */
export const trust = Effect.fn("JudgeProfile.trust")(function* (directory: string, expectedHash?: string) {
  const profile = yield* load(directory)
  if (profile._tag === "missing") return yield* new NothingToTrust({ message: `No ${VerifyProfile.FILE} in ${directory} to trust.` })
  if (expectedHash !== undefined && expectedHash !== profile.hash)
    return yield* new Stale({ message: `${VerifyProfile.FILE} changed since it was shown; review it again.` })
  if (!profile.parsed.ok) return yield* new NothingToTrust({ message: profile.parsed.error })
  yield* approve(yield* projectKey(directory), profile.hash).pipe(
    Effect.mapError(() => new StoreFailed({ message: `Could not write ${trustFile()}.` })),
  )
})

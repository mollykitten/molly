export * as JudgePlugin from "./judge.js"

import { define } from "@opencode/plugin/effect/plugin"
import type { SessionIdleBackground } from "@opencode/plugin/effect/session"
import { Goal } from "@opencode/schema/goal"
import { Model } from "@opencode/schema/model"
import { AbsolutePath } from "@opencode/schema/schema"
import type { Permission as PermissionSchema } from "@opencode/schema/permission"
import { Provider } from "@opencode/schema/provider"
import { Session } from "@opencode/schema/session"
import type { SessionMessage } from "@opencode/schema/session-message"
import { AppProcess } from "@opencode/util/process"
import { Cause, Duration, Effect, Option, Schema, Stream } from "effect"
import { ChildProcess } from "effect/process"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Environment } from "../../environment/index.js"
import { FileAccess } from "../../file-access.js"
import { Permission } from "../../permission.js"
import { ShellPermissions } from "../../shell/permissions.js"
import { ShellSelect } from "../../shell/select.js"
import { JudgeConfig } from "./judge-config.js"
import { JudgeTrust } from "./judge-trust.js"
import { MollyHome } from "./home.js"
import { JudgeDigest, redact } from "./judge-digest.js"
import { JudgeModels } from "./judge-models.js"
import JUDGE from "./judge.txt"
import { JudgeVerdict } from "./verdict.js"
import { VerifyProfile } from "./verify-profile.js"

export const PLUGIN_ID = "molly.judge"
const OUTPUT_LIMIT = 64 * 1024
/** One review spends at most this long on verify commands, however many are listed. */
export const TOTAL_VERIFY_MS = 20 * 60 * 1000
const TAIL_BYTES = 16 * 1024
const JUDGE_TIMEOUT = Duration.minutes(3)
const COMMAND_USAGE = "Usage: /judge on | off | status | init | trust | reset"

const decodeLoop = Schema.decodeUnknownOption(Schema.Struct({ rounds: Schema.Number, parked: Schema.Boolean }))
const decodeOverride = Schema.decodeUnknownOption(Schema.Literals(["on", "off"]))

const sha = (text: string) => createHash("sha256").update(text).digest("hex")
const read = (file: string) =>
  Effect.tryPromise(() => readFile(file, "utf8")).pipe(Effect.option)

/** The text a user would put in `.molly/verify.json`, kept next to the file name so it is easy to find. */
const PROFILE_PATH = (directory: string) => path.join(directory, VerifyProfile.FILE)

export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const proc = yield* AppProcess.Service
    const environment = yield* Environment.Service
    const access = yield* FileAccess.Service
    const permission = yield* Permission.Service
    const shellSelect = yield* ShellSelect.Service
    const key = {
      loop: (id: string) => `loop:${id}`,
      override: (id: string) => `override:${id}`,
      baseline: (id: string) => `baseline:${id}`,
      last: (id: string) => `last:${id}`,
    }

    const loopOf = Effect.fn("JudgePlugin.loop")(function* (sessionID: string) {
      return Option.getOrElse(decodeLoop(yield* ctx.storage.get(key.loop(sessionID))), () => JudgeConfig.FRESH)
    })
    const overrideOf = (sessionID: string) =>
      ctx.storage.get(key.override(sessionID)).pipe(Effect.map((value) => Option.getOrUndefined(decodeOverride(value))))

    // `project` is the project file's text as it stood when the execution started, so a worker cannot loosen the
    // judge by rewriting it; without a snapshot the file is read now.
    const settings = Effect.fn("JudgePlugin.settings")(function* (directory: string, project?: string | null) {
      const layer = (file: string, text?: string | null) =>
        (text === undefined ? read(file) : Effect.succeed(text === null ? Option.none<string>() : Option.some(text))).pipe(
          Effect.flatMap((text) =>
            Option.match(text, {
              onNone: () => Effect.succeed({} as JudgeConfig.Partial),
              onSome: (value) => {
                const parsed = JudgeConfig.parse(value)
                return parsed.warning
                  ? Effect.logWarning("ignoring judge settings", { file, warning: parsed.warning }).pipe(Effect.as({}))
                  : Effect.succeed(parsed.value)
              },
            }),
          ),
        )
      return JudgeConfig.merge(
        yield* layer(path.join(MollyHome.judge(), JudgeConfig.GLOBAL_FILE)),
        yield* layer(path.join(directory, JudgeConfig.PROJECT_FILE), project),
        JudgeConfig.fromEnv(process.env),
      )
    })

    const agentRules = Effect.fn("JudgePlugin.agentRules")(function* (session: Session.Info) {
      const agent = session.agent
        ? yield* ctx.agent.get({ agentID: session.agent }).pipe(Effect.map((result) => result.data), Effect.option)
        : Option.none()
      return Option.isSome(agent) ? agent.value.permissions : []
    })

    // A session is an executor when another session started it and its agent may edit files.
    const isExecutor = Effect.fn("JudgePlugin.isExecutor")(function* (session: Session.Info) {
      if (session.parentID === undefined) return false
      return canEdit([...(yield* agentRules(session)), ...(session.permissions ?? [])])
    })

    // The goal loop owns a round while a goal is active: its own continuation is already on the way.
    const goalActive = (sessionID: string) =>
      ctx.rpc(Goal.Definition).get({ sessionID: Session.ID.make(sessionID) }).pipe(
        Effect.map((goal) => goal?.status === "active"),
        Effect.orElseSucceed(() => false),
      )

    // Verify commands get the server's environment without anything that looks like a credential.
    const commandEnv = (): Record<string, string> => ({
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => entry[1] !== undefined && !SECRET_NAME.test(entry[0]),
        ),
      ),
      CI: "1",
    })

    // The same shell permission model the shell tool uses: the session's rules decide, a rule that asks prompts the
    // user, and a denial means the command does not run.
    const authorize = (session: Session.Info, rules: PermissionSchema.Ruleset, run: VerifyProfile.Command, dir: string) =>
      Effect.gen(function* () {
        const program = yield* shellSelect.resolve({ priority: "compat" })
        const target = yield* access.resolve({ path: ".", base: { absolute: AbsolutePath.make(dir), environment }, kind: "directory" })
        const requests = yield* ShellPermissions.requests(access, {
          command: run.run,
          program,
          target,
          once: true,
          policy: Effect.succeed(Permission.Policy.fromRules(rules, session.permissions ?? [])),
        })
        yield* Effect.forEach(
          requests,
          (request) =>
            permission.assert({
              ...request,
              sessionID: session.id,
              ...(session.agent ? { agent: session.agent } : {}),
              metadata: { judge: true, command: run.run },
            }),
          { discard: true },
        )
      }).pipe(Effect.mapError((error) => (error instanceof Error ? error.message : String((error as { message?: unknown }).message ?? error))))

    const command = (session: Session.Info, rules: PermissionSchema.Ruleset, cwd: string, run: VerifyProfile.Command, timeoutMs: number) =>
      Effect.gen(function* () {
        const started = Date.now()
        const base = { name: run.name, run: run.run, required: run.required }
        const refuse = (why: string, status: "error" = "error") =>
          ({ ...base, status, output: why, durationMs: Date.now() - started }) satisfies VerifyProfile.Run
        // A symlink inside the project must not lead the command out of it.
        const real = yield* Effect.tryPromise(async () => {
          const dir = run.cwd === undefined ? cwd : path.join(cwd, run.cwd)
          const [resolved, root] = await Promise.all([realpath(dir), realpath(cwd)])
          if (resolved !== root && !resolved.startsWith(root + path.sep)) throw new Error(`"cwd" of ${run.name} leaves the project`)
          return resolved
        }).pipe(Effect.result)
        if (real._tag === "Failure") return refuse(`Not run: ${real.failure.message}`)
        const dir = real.success
        const allowed = yield* authorize(session, rules, run, dir).pipe(Effect.result)
        if (allowed._tag === "Failure") return refuse(`Not permitted to run this command: ${allowed.failure}`)

        // The output goes to a file so the end of a long log survives: the process runner keeps only the beginning.
        return yield* Effect.acquireUseRelease(
          process.platform === "win32"
            ? Effect.succeed(undefined)
            : Effect.tryPromise(() => mkdtemp(path.join(os.tmpdir(), "molly-verify-"))).pipe(Effect.orElseSucceed(() => undefined)),
          (scratch) =>
            Effect.gen(function* () {
              const outFile = scratch === undefined ? undefined : path.join(scratch, "out.log")
              const spawn =
                outFile === undefined
                  ? ChildProcess.make("cmd", ["/c", run.run], { cwd: dir, stdin: "ignore", extendEnv: false, env: commandEnv() })
                  : ChildProcess.make("sh", ["-c", 'exec >"$1" 2>&1; exec sh -c "$2"', "sh", outFile, run.run], {
                      cwd: dir,
                      stdin: "ignore",
                      extendEnv: false,
                      env: commandEnv(),
                    })
              const result = yield* proc
                .run(spawn, { combineOutput: true, maxOutputBytes: OUTPUT_LIMIT, timeout: Duration.millis(timeoutMs) })
                .pipe(Effect.result)
              const fileTail = outFile === undefined ? undefined : yield* tailOfFile(outFile)
              const durationMs = Date.now() - started
              if (result._tag === "Failure") {
                const timedOut = result.failure.cause instanceof Error && result.failure.cause.message === "Timed out"
                return {
                  ...base,
                  status: timedOut ? "timeout" : "error",
                  output: redact(fileTail?.trim() ? fileTail : result.failure.message),
                  durationMs,
                } satisfies VerifyProfile.Run
              }
              const exitCode = result.success.exitCode
              return {
                ...base,
                status: exitCode === 0 ? "passed" : "failed",
                exitCode,
                output: redact(tail(fileTail ?? (result.success.output ?? result.success.stdout).toString("utf8"))),
                durationMs,
              } satisfies VerifyProfile.Run
            }),
          (scratch) =>
            scratch === undefined
              ? Effect.void
              : Effect.tryPromise(() => rm(scratch, { recursive: true, force: true })).pipe(Effect.ignore),
        )
      })

    const git = (cwd: string, args: ReadonlyArray<string>) =>
      proc
        .run(ChildProcess.make("git", ["--no-pager", "-c", "core.quotepath=false", ...args], { cwd, stdin: "ignore", extendEnv: true }), {
          maxOutputBytes: OUTPUT_LIMIT,
          timeout: Duration.seconds(15),
        })
        .pipe(
          Effect.map((result) => (result.exitCode === 0 ? result.stdout.toString("utf8") : undefined)),
          Effect.orElseSucceed(() => undefined),
        )

    // What changed, as names and counts, not as the diff: the judge checks the goal against the shape of the work.
    const changeSummary = Effect.fn("JudgePlugin.change")(function* (cwd: string) {
      const status = yield* git(cwd, ["status", "--short"])
      if (status === undefined) return "Not a git repository, so the change cannot be listed."
      const stat = yield* git(cwd, ["diff", "--stat", "HEAD"])
      return [`git status --short:\n${status.trim() || "(clean)"}`, stat?.trim() ? `git diff --stat HEAD:\n${stat.trim()}` : ""]
        .filter(Boolean)
        .join("\n\n")
    })

    const loadProfile = Effect.fn("JudgePlugin.profile")(function* (directory: string) {
      const text = yield* read(PROFILE_PATH(directory))
      if (Option.isNone(text)) return { _tag: "missing" as const, hash: "absent" }
      return { _tag: "present" as const, hash: sha(text.value), parsed: VerifyProfile.parse(text.value) }
    })

    // The project's judge settings as they stood when the user last spoke. The file can switch the judge off or
    // loosen it, so a worker that rewrites it must not change this session's judge.
    const snapshot = Effect.fn("JudgePlugin.snapshot")(function* (directory: string) {
      const project = yield* read(path.join(directory, JudgeConfig.PROJECT_FILE))
      return { judge: Option.getOrNull(project) }
    })
    const decodeSnapshot = Schema.decodeUnknownOption(Schema.Struct({ judge: Schema.NullOr(Schema.String) }))

    // Profiles the user approved, kept in molly's own data directory.
    const trustFile = () => path.join(MollyHome.judge(), JudgeTrust.FILE)
    const trustStore = Effect.fn("JudgePlugin.trust")(function* () {
      return JudgeTrust.parse(Option.getOrUndefined(yield* read(trustFile())))
    })
    const approve = (directory: string, hash: string) =>
      Effect.tryPromise(async () => {
        const current = JudgeTrust.parse(await readFile(trustFile(), "utf8").catch(() => undefined))
        await mkdir(path.dirname(trustFile()), { recursive: true })
        const temporary = `${trustFile()}.${process.pid}.tmp`
        await writeFile(temporary, JudgeTrust.render(JudgeTrust.approve(current, directory, hash)))
        await rename(temporary, trustFile())
      })

    const proposeProfile = Effect.fn("JudgePlugin.propose")(function* (directory: string) {
      const names = new Set(yield* Effect.tryPromise(() => readdir(directory)).pipe(Effect.orElseSucceed(() => [] as string[])))
      const files = new Map<string, string>()
      for (const name of ["pubspec.yaml", "package.json"])
        if (names.has(name)) {
          const text = yield* read(path.join(directory, name))
          if (Option.isSome(text)) files.set(name, text.value)
        }
      return VerifyProfile.detect({ names, read: (name) => files.get(name) })
    })

    const judgeModel = Effect.fn("JudgePlugin.askJudge")(function* (
      prompt: string,
      worker: { providerID: string; id: string } | undefined,
      config: JudgeConfig.Config,
    ) {
      const listed = yield* ctx.model.list().pipe(Effect.map((result) => result.data), Effect.orElseSucceed(() => []))
      const choices = JudgeModels.choose({
        ...(worker ? { worker } : {}),
        available: listed.map((item) => ({
          providerID: item.providerID,
          id: item.id,
          ...(item.family ? { family: item.family } : {}),
        })),
        configured: config.models,
        sameProviderOnly: !config.allowOtherProviders,
      })
      const failures: string[] = []
      for (const choice of choices) {
        const model = Model.Ref.make({ providerID: Provider.ID.make(choice.providerID), id: Model.ID.make(choice.id) })
        for (let attempt = 0; attempt < 2; attempt++) {
          // The digest leaves for this provider, so the log says which one got it.
          yield* Effect.logInfo("sending the judge digest", { providerID: choice.providerID, modelID: choice.id })
          const reply = yield* ctx.experimental.generate.text({ prompt, model }).pipe(Effect.timeout(JUDGE_TIMEOUT), Effect.result)
          if (reply._tag === "Failure") {
            failures.push(`${choice.providerID}/${choice.id}: ${JudgeDigest.clip(String(reply.failure instanceof Error ? reply.failure.message : "failed"), 200, "start")}`)
            break
          }
          const verdict = JudgeVerdict.parse(reply.success.text)
          if (verdict) return { ok: true as const, verdict, model: `${choice.providerID}/${choice.id}`, independent: choice.independent }
          failures.push(`${choice.providerID}/${choice.id}: reply was not a usable verdict`)
        }
      }
      return { ok: false as const, failures: failures.length === 0 ? ["no model is available to judge"] : failures }
    })

    const steer = (sessionID: Session.ID, text: string, metadata: Record<string, unknown>) =>
      ctx.session.synthetic({ sessionID, text, metadata: { source: "judge", ...metadata } })

    // The key a project's approval is stored under: the real directory, so a symlink does not give two identities.
    const projectKey = (directory: string) => Effect.tryPromise(() => realpath(directory)).pipe(Effect.orElseSucceed(() => directory))

    const idle = Effect.fn("JudgePlugin.idle")(function* (
      sessionID: Session.ID,
      background: ReadonlyArray<SessionIdleBackground>,
    ) {
      const session = yield* ctx.session.get({ sessionID })
      const directory = session.location.directory
      const baseline = Option.getOrUndefined(decodeSnapshot(yield* ctx.storage.get(key.baseline(sessionID))))
      // Without a baseline the project's judge settings are unknown, so the project file is ignored, never trusted.
      const config = yield* settings(directory, baseline ? baseline.judge : null)
      const applies = JudgeConfig.applies({
        mode: config.mode,
        ...(yield* overrideOf(sessionID).pipe(Effect.map((value) => (value ? { override: value } : {})))),
        isExecutor: yield* isExecutor(session),
      })
      if (!applies) return
      const loop = yield* loopOf(sessionID)
      // The question put to the user caused this idle; judging it again would only repeat the question.
      if (loop.parked) return
      if (background.some((work) => work.sessionID === sessionID && work.kind !== "shell")) return
      if (yield* goalActive(sessionID)) return

      const messages = yield* ctx.session.context({ sessionID })
      const rules = yield* agentRules(session)
      const profile = yield* loadProfile(directory)
      const parsed = profile._tag === "present" ? profile.parsed : undefined
      const verifyProfile = parsed?.ok ? parsed.profile : undefined
      const runs: VerifyProfile.Run[] = []
      let gate: VerifyProfile.Gate = { ok: true, blocking: [] }

      // Anything that cannot be established ends the review as "needs the user", never as "done".
      let early: JudgeVerdict.Verdict | undefined
      if (baseline === undefined) {
        yield* ctx.storage.set(key.baseline(sessionID), yield* snapshot(directory))
        early = {
          verdict: "needs_user",
          reasons: [
            "The starting state of this session's judge settings is unknown, so this work is not independently verified.",
            "Ask the user to run /judge reset (it accepts the current .molly/judge.json) and review again.",
          ],
        }
      } else if (parsed && !parsed.ok) {
        // A profile that cannot be read cannot be trusted to mean "no checks".
        early = { verdict: "needs_user", reasons: [parsed.error] }
      } else if (verifyProfile && profile._tag === "present") {
        const state = JudgeTrust.state(yield* trustStore(), yield* projectKey(directory), profile.hash)
        if (state !== "trusted") {
          // The commands are code that came with the repository: none runs until the user has approved this exact file.
          early = { verdict: "needs_user", reasons: untrustedReasons(state, verifyProfile) }
        } else {
          let remaining = TOTAL_VERIFY_MS
          for (const item of verifyProfile.commands) {
            if (remaining <= 0) break
            const result = yield* command(session, rules, directory, item, Math.min(item.timeoutMs, remaining))
            remaining -= result.durationMs
            runs.push(result)
          }
          gate = VerifyProfile.gate(verifyProfile, runs)
          if (!gate.ok) {
            // The outcome is settled by facts, so there is nothing for a model to weigh.
            const refused = JudgeVerdict.enforce({ verdict: "done", reasons: ["checks"] }, { gate, profileTampered: false })
            early = { ...refused, reasons: [...refused.reasons, ...failedOutput(runs)] }
          }
        }
      }

      let verdict: JudgeVerdict.Verdict
      let judged = "checks"
      if (early) verdict = early
      else {
        const digest = JudgeDigest.render({
          goal: goalText(messages, session.parentID !== undefined),
          diff: yield* changeSummary(directory),
          claims: lastClaims(messages),
          ...(verifyProfile ? { profile: verifyProfile } : {}),
          runs,
          round: loop.rounds,
          maxRounds: config.maxRounds,
        })
        const reply = yield* judgeModel(JUDGE.replace("${digest}", () => digest), lastWorkerModel(messages), config)
        if (!reply.ok)
          verdict = {
            verdict: "needs_user",
            reasons: [
              "The independent reviewer could not be reached, so this work is not independently verified.",
              ...reply.failures,
            ],
          }
        else {
          judged = reply.model
          verdict = JudgeVerdict.enforce(reply.verdict, { gate, profileTampered: false })
          if (!reply.independent && verdict.verdict === "done" && !verifyProfile)
            // With no checks to lean on, a reviewer of the worker's own model family is not a second opinion.
            verdict = {
              verdict: "needs_user",
              reasons: [
                "No verify profile exists and no reviewer from another model family is available, so this work is not independently verified.",
                "Ask the user to add .molly/verify.json or list a reviewer from another family in `models`.",
              ],
            }
          else if (!reply.independent)
            verdict = { ...verdict, reasons: [...verdict.reasons, "(The reviewer shares the worker's model family, so this review is less independent.)"] }
        }
      }

      // `/judge off` or a new user message may have landed while the checks ran.
      if ((yield* overrideOf(sessionID)) === "off") return
      const step = JudgeConfig.step(loop, verdict.verdict, config.maxRounds)
      yield* ctx.storage.set(key.loop(sessionID), { rounds: step.loop.rounds, parked: step.loop.parked })
      yield* ctx.storage.set(key.last(sessionID), {
        verdict: verdict.verdict,
        reasons: [...verdict.reasons],
        judge: judged,
        round: loop.rounds,
        action: step.action,
      })
      if (step.action === "accept") return
      if (step.action === "steer")
        return yield* steer(sessionID, steeringText(verdict, judged, step.loop.rounds, config.maxRounds), {
          round: step.loop.rounds,
        })
      yield* steer(sessionID, askUserText(verdict, step.capped ? config.maxRounds : undefined), { round: loop.rounds, parked: true })
    })

    // A review that fails inside the judge must not pass the work: park the session and tell the user it is unverified.
    const failClosed = (sessionID: Session.ID) =>
      Effect.gen(function* () {
        const verdict: JudgeVerdict.Verdict = {
          verdict: "needs_user",
          reasons: ["The independent judge failed internally, so this work is not independently verified."],
        }
        yield* ctx.storage.set(key.loop(sessionID), { rounds: 0, parked: true })
        yield* ctx.storage.set(key.last(sessionID), { verdict: "needs_user", reasons: [...verdict.reasons], judge: "none", action: "ask_user" })
        yield* steer(sessionID, askUserText(verdict, undefined), { parked: true })
      }).pipe(Effect.catchCause((cause) => Effect.logWarning("judge could not report its own failure", { sessionID, cause })))

    yield* ctx.session.hook("experimental.idle", (event) =>
      idle(event.sessionID, event.background).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logWarning("independent judge failed", { sessionID: event.sessionID, cause }).pipe(
                Effect.andThen(failClosed(event.sessionID)),
              ),
        ),
      ),
    )

    // The user speaking opens a fresh round budget and a fresh baseline. A wake by a subagent's report or a background
    // notice is not a prompt, so it cannot un-park the session or refresh what the worker may have rewritten.
    yield* ctx.session.hook("prompt", (event) =>
      Effect.gen(function* () {
        yield* ctx.storage.remove(key.loop(event.sessionID))
        const session = yield* ctx.session.get({ sessionID: event.sessionID })
        yield* ctx.storage.set(key.baseline(event.sessionID), yield* snapshot(session.location.directory))
      }).pipe(Effect.catchCause((cause) => Effect.logWarning("judge could not reset a session", { sessionID: event.sessionID, cause }))),
    )

    yield* ctx.event
      .subscribe({ types: ["session.deleted"] })
      .pipe(
        Stream.runForEach((event) =>
          Effect.forEach(Object.values(key), (build) => ctx.storage.remove(build(event.data.sessionID)), { discard: true }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )

    yield* ctx.command.transform((editor) => {
      editor.add({
        name: "judge",
        description: "independent review of finished work [on|off|status|init|trust|reset]",
        execute: (input) =>
          Effect.gen(function* () {
            const control = input.prompt.text.trim().toLowerCase()
            const session = yield* ctx.session.get({ sessionID: input.sessionID })
            const directory = session.location.directory
            if (control === "on" || control === "off") return yield* ctx.storage.set(key.override(input.sessionID), control)
            if (control === "reset") {
              yield* ctx.storage.remove(key.override(input.sessionID))
              // The user accepts the project's judge settings as they are now.
              yield* ctx.storage.set(key.baseline(input.sessionID), yield* snapshot(directory))
              return yield* ctx.storage.remove(key.loop(input.sessionID))
            }
            if (control === "trust") {
              const profile = yield* loadProfile(directory)
              if (profile._tag === "missing") return yield* Effect.fail(new Error(`No ${VerifyProfile.FILE} in ${directory} to trust.`))
              if (!profile.parsed.ok) return yield* Effect.fail(new Error(profile.parsed.error))
              // Only this command, run by the user, writes the store; the hash pins the approval to this exact file.
              yield* approve(yield* projectKey(directory), profile.hash).pipe(
                Effect.mapError(() => new Error(`Could not write ${trustFile()}.`)),
              )
              return
            }
            if (control === "status") {
              const config = yield* settings(directory)
              const override = yield* overrideOf(input.sessionID)
              const profile = yield* loadProfile(directory)
              const last = yield* ctx.storage.get(key.last(input.sessionID))
              return yield* Effect.fail(
                new Error(
                  [
                    `Judge mode: ${config.mode}${override ? `, this session: ${override}` : ""}; up to ${config.maxRounds} rounds`,
                    `Models: ${config.models.length ? config.models.join(", ") : "automatic (a different family than the worker)"}`,
                    profile._tag === "missing"
                      ? `No ${VerifyProfile.FILE}. Run /judge init for a proposal.`
                      : profile.parsed.ok
                        ? `${VerifyProfile.FILE}: ${profile.parsed.profile.commands.length} commands, ${JudgeTrust.state(yield* trustStore(), yield* projectKey(directory), profile.hash)} (/judge trust approves this exact file)`
                        : profile.parsed.error,
                    last ? `Last verdict: ${JSON.stringify(last)}` : "No verdict yet.",
                  ].join("\n"),
                ),
              )
            }
            if (control === "init") {
              const proposal = yield* proposeProfile(directory)
              return yield* Effect.fail(
                new Error(
                  proposal.profile.commands.length === 0
                    ? `Nothing to propose: no pubspec.yaml, go.mod, Cargo.toml or package.json with usable scripts in ${directory}. Write ${VerifyProfile.FILE} by hand.`
                    : [
                        `Proposed ${VerifyProfile.FILE} (nothing was written; review it and save it yourself):`,
                        VerifyProfile.render(proposal),
                        ...proposal.reasons,
                      ].join("\n"),
                ),
              )
            }
            return yield* Effect.fail(new Error(COMMAND_USAGE))
          }).pipe(Effect.asVoid),
      })
    })
  }),
})

/** The last matching rule decides, as for any permission check; "ask" still allows the agent to try. */
export function canEdit(rules: ReadonlyArray<{ action: string; resource: string; effect: string }>): boolean {
  let effect = "ask"
  for (const rule of rules) if ((rule.action === "*" || rule.action === "edit") && rule.resource === "*") effect = rule.effect
  return effect !== "deny"
}

const SECRET_NAME = /(key|token|secret|password|passwd|credential|auth|cookie)/i

async function tailBytes(file: string, bytes: number): Promise<string> {
  const handle = await open(file, "r")
  try {
    const { size } = await handle.stat()
    const length = Math.min(size, bytes)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, size - length)
    return buffer.toString("utf8")
  } finally {
    await handle.close()
  }
}

const tailOfFile = (file: string) => Effect.tryPromise(() => tailBytes(file, TAIL_BYTES)).pipe(Effect.orElseSucceed(() => undefined))

function tail(text: string, limit = 4_000): string {
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
  return clean.length > limit ? clean.slice(-limit) : clean
}

function failedOutput(runs: ReadonlyArray<VerifyProfile.Run>): string[] {
  return runs
    .filter((run) => run.required && run.status !== "passed" && run.output.trim() !== "")
    .map((run) => `Output of \`${run.run}\`:\n${JudgeDigest.clip(run.output.trim(), JudgeDigest.LIMITS.output, "end")}`)
}

type Message = SessionMessage.Info

function textOfAssistant(message: Message): string {
  return message.type === "assistant"
    ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")
    : ""
}

function lastWorkerModel(messages: ReadonlyArray<Message>) {
  const last = messages.findLast((message) => message.type === "assistant")
  return last?.type === "assistant" ? { providerID: String(last.model.providerID), id: String(last.model.id) } : undefined
}

/** The worker's last words: what it says it did. */
function lastClaims(messages: ReadonlyArray<Message>): string {
  return textOfAssistant(messages.findLast((message) => message.type === "assistant" && textOfAssistant(message).trim() !== "") ?? ({} as Message))
}

/** An executor's goal is the brief it was started with; the interactive session's is the latest thing the user asked. */
function goalText(messages: ReadonlyArray<Message>, executor: boolean): string {
  const users = messages.filter((message) => message.type === "user" && message.metadata?.source !== "judge")
  const pick = executor ? users[0] : users.at(-1)
  return pick?.type === "user" ? pick.text : "The goal could not be found in the session."
}

function untrustedReasons(state: JudgeTrust.State, profile: VerifyProfile.Profile): string[] {
  return [
    state === "changed"
      ? `${VerifyProfile.FILE} changed since the user approved it, so none of its commands was run.`
      : `${VerifyProfile.FILE} has not been approved, so none of its commands was run. They are code that came with the repository.`,
    `Commands it would run: ${profile.commands.map((item) => `${item.required ? "required" : "optional"} \`${item.run}\``).join("; ")}`,
    "Ask the user to read them and run /judge trust. Approval is pinned to the exact file, so any later edit asks again.",
  ]
}

function steeringText(verdict: JudgeVerdict.Verdict, model: string, round: number, max: number): string {
  return [
    `An independent reviewer (${model}) checked your work and does not accept it yet (review ${round} of ${max}).`,
    "",
    "Reasons:",
    ...verdict.reasons.map((item) => `- ${item}`),
    ...(verdict.nextStep ? ["", `Next step: ${verdict.nextStep}`] : []),
    "",
    "Fix this, run the project's verify commands yourself, and finish again. Do not argue with the review; show the evidence instead.",
  ].join("\n")
}

function askUserText(verdict: JudgeVerdict.Verdict, cap: number | undefined): string {
  return [
    cap === undefined
      ? "The independent review needs the user before this work can be accepted."
      : `The independent review still does not accept this work after ${cap} rounds, so automatic retries have ended.`,
    "",
    "Reasons:",
    ...verdict.reasons.map((item) => `- ${item}`),
    "",
    "Do not keep working on your own. Tell the user plainly what is still unmet and what you tried, and ask for the decision or help you need.",
  ].join("\n")
}

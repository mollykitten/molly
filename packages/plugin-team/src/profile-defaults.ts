export * as ProfileDefaults from "./profile-defaults.js"

import type { Overlay, RepairRule } from "./profile.js"

/**
 * molly's built-in profiles.
 *
 * Two kinds of claim live here, and the comments keep them apart:
 * - KNOWN: read from upstream's own code in this repository, or documented by the model's vendor.
 * - GUESS: a reasoned bet with nothing measured behind it. Each guess is also listed in the profile's `guesses`, so
 *   the Settings screen and the PR can show it as a guess. `bench/` (profiles on against off, same model) is how a
 *   guess becomes a fact or gets deleted; until then it is cheap to switch off per profile in `~/.molly/profiles.json`.
 *
 * Two rules shape the set:
 * - Claude and GPT are named, empty profiles. Their prompts, tools and edit format are already tuned upstream
 *   (`optimize.ts` appends `anthropic.txt` for Claude and replaces the base for GPT; `tool/model-policy.ts` gives
 *   GPT-5+ the patch tool), so molly changes nothing for them and says so, instead of leaving the question open.
 * - The `fallback` profile is empty on purpose and sits under every other profile. Anything shared by the open models
 *   lives in `open-model`, which the open families extend, so an unknown model and Claude and GPT stay untouched.
 */

/**
 * Tool-input fixes shared by the open families.
 *
 * KNOWN: molly's edit tool takes `path`, `oldString` and `newString`, and upstream already aliases a Claude Code tool
 * name (`Bash` -> `shell`) in `tool-input-repair.ts`, which shows models carry other harnesses' conventions over.
 * GUESS: that these three families send `file_path`, `old_string` and `new_string` often enough to matter. The rules
 * are inert otherwise: a key moves only when the right key is missing from the input.
 */
const claudeCodeKeys: ReadonlyArray<RepairRule> = [
  { tool: "edit", renameKeys: { file_path: "path", filePath: "path", old_string: "oldString", new_string: "newString", replace_all: "replaceAll" } },
  { tool: "write", renameKeys: { file_path: "path", filePath: "path" } },
  { tool: "read", renameKeys: { file_path: "path", filePath: "path" } },
]

/**
 * What the open models share. GUESS (all of it): short tool hygiene notes (`notes`), aimed at three failure modes that open
 * models are commonly reported to have in agent loops: argument names from another harness, editing a file from
 * memory, and describing a call in prose instead of making it. It costs about 70 tokens.
 */
const notes = (extra?: string) =>
  [
    "Tool use notes for this model:",
    "- Send tool arguments under the exact names in each tool's schema (for example `path`, `oldString`, `newString`).",
    "- Read a file in this session before you edit it. When an edit does not match, read the file again instead of retrying the same text.",
    "- Make the tool call itself; do not describe a call in prose instead of making it.",
    ...(extra ? [`- ${extra}`] : []),
  ].join("\n")

export const builtin: ReadonlyArray<Overlay> = [
  {
    id: "fallback",
    match: ["*"],
    label: "Default",
    reason:
      "The floor of every resolution. It changes nothing: a model molly knows nothing about gets molly's prompt, tools and the provider's own defaults.",
  },
  {
    id: "claude",
    match: ["*claude*"],
    label: "Claude",
    reason:
      "KNOWN: upstream already tunes Claude (`optimize.ts` appends the Anthropic prompt; molly's base.md is written for it). Nothing is added, so Claude runs exactly as it did before profiles existed.",
  },
  {
    id: "gpt",
    match: ["*gpt*"],
    label: "GPT",
    reason:
      "KNOWN: upstream already tunes GPT (`optimize.ts` swaps the prompt; `tool/model-policy.ts` gives GPT-5+ the patch tool, and verbosity.ts lowers text verbosity). Nothing is added.",
  },
  {
    id: "gpt-oss",
    match: ["*gpt-oss*"],
    label: "GPT-OSS",
    reason:
      "KNOWN: `*gpt*` also matches the open-weight GPT-OSS models, which upstream's policy treats differently (edit and write, never patch). A more specific pattern keeps them out of the GPT profile; they are left neutral, like an unknown model.",
  },
  {
    id: "open-model",
    // No pattern of its own: it is only ever the base the open families extend.
    match: [],
    label: "Open model",
    reason: "Shared base of the open families below. See `notes` and `claudeCodeKeys` for what is known and what is a guess.",
    prompt: notes(),
    repair: claudeCodeKeys,
    guesses: ["prompt", "repair"],
  },
  {
    id: "kimi-k3",
    match: ["*kimi-k3*"],
    label: "Kimi K3",
    extends: "open-model",
    reason:
      "Covers `moonshotai/kimi-k3.1-pro` on OpenRouter and the abliterated builds served as `lutheos/kimi-k3.1-pro-abliterated` (an abliterated build keeps the family's tool format). No sampling options on purpose: GUESS that, like Moonshot's earlier thinking models, K3.x serves fixed sampling and may reject a temperature it does not like, so a wrong value costs more than the default. Edit format stays `edit`+`write`: upstream's patch tool uses a Lark freeform grammar, GUESS that no open provider here accepts it.",
    prompt: notes("When several reads or searches do not depend on each other, issue them in the same turn."),
    guesses: ["prompt", "options", "editFormat"],
  },
  {
    id: "glm-5",
    match: ["*glm-5*"],
    label: "GLM 5",
    extends: "open-model",
    reason:
      "GUESS, extrapolated from memory of Z.ai's published GLM-4.x settings (default temperature 1.0 and top_p 0.95; temperature 0.7 and top_p 1.0 for software-engineering benchmarks). GLM 5.3 has no card checked here, so 0.7/1.0 is the coding value of the previous generation, not a measured one. The prompt line targets stopping after a plan, a failure mode GUESSED for GLM.",
    options: { temperature: 0.7, topP: 1 },
    prompt: notes("After you plan, carry on: do the work and check it in the same turn instead of stopping to describe what you would do."),
    guesses: ["options", "prompt"],
  },
  {
    id: "minimax-m",
    match: ["*minimax-m*"],
    label: "MiniMax M",
    extends: "open-model",
    reason:
      "GUESS (all of it): MiniMax M3.1 Flash is a fallback of the `fast` slot, so it gets the shared open-model notes and key repair and nothing family-specific: no sampling options, no prompt line of its own, until a run shows a failure worth a line.",
    guesses: ["prompt", "repair"],
  },
  {
    id: "grok-4",
    match: ["*grok-4*"],
    label: "Grok 4",
    extends: "open-model",
    reason:
      "GUESS (all of it): Grok 4.7 is a fallback of the `standard` and `advisor` slots, so it gets the shared open-model notes and key repair and nothing family-specific. Not measured; `bench/` is how it becomes a fact.",
    guesses: ["prompt", "repair"],
  },
  {
    id: "deepseek-v4",
    match: ["*deepseek-v4*"],
    label: "DeepSeek V4",
    extends: "open-model",
    reason:
      "GUESS on the value, KNOWN on the direction: DeepSeek's API guide recommends temperature 0.0 for coding and 1.3 for conversation, so agent work belongs at the low end. 0.3 sits between that and the default so a model that loops at 0.0 can still move; a thinking mode that ignores temperature makes it inert. The prompt line targets repeating a call that already succeeded, a loop GUESSED for DeepSeek.",
    options: { temperature: 0.3 },
    prompt: notes("Do not repeat a tool call that already succeeded with the same arguments; use its result."),
    guesses: ["options", "prompt"],
  },
  {
    id: "deepseek-v4-flash",
    match: ["*deepseek-v4*flash*"],
    label: "DeepSeek V4 Flash",
    extends: "deepseek-v4",
    reason:
      "The smaller model, wherever it is served. GUESS: it follows long instructions less closely than Pro, so it is held to a lower temperature than the family. Pro uses the family profile as it is.",
    options: { temperature: 0.2 },
    guesses: ["options"],
  },
]

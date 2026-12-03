# Model profiles

Every model family gets its own profile: what molly changes so that Kimi, GLM and DeepSeek work as well as they can, while Claude and GPT run exactly as before. The idea is Aider's: settings per model family, picked by the model's id, and measured instead of assumed.

A profile can set:

| What | Field | How it is applied |
| --- | --- | --- |
| Request options | `options`: `temperature`, `topP`, `topK`, `maxTokens`, `reasoningEffort`, `providerOptions` | `session.context` hook, only where nothing else already chose (see below) |
| Edit tool format | `editFormat`: `edit` (edit + write) or `patch` | `modelTools` in `tool/model-policy.ts`, which decides what the model is given |
| Hidden tools | `hideTools` | `modelTools`, so it also works for tools inside Code Mode |
| A short prompt section | `prompt` | its own system part right after `base.md`, never a replacement |
| Tool-input repair | `repair`: `renameKeys`, `stripFence` | `execute.before` hook, before upstream's schema repair |

Everything runs on existing hooks. There is no fork of the core logic: the only edits to upstream files are two registration lines in `plugin/internal.ts` and one optional `profile` input of `modelTools` (called from `session/context.ts`).

## How a profile is chosen

1. Layers are folded by profile id: the built-in defaults, then `~/.molly/profiles.json` (`$MOLLY_HOME/profiles.json`), then the project's `.molly/profiles.json`. A later layer changes a profile field by field (`options` merge key by key, every other field replaces), adds a profile, or removes one with `"disabled": true`.
2. Every pattern of every profile is matched against the model's lowercase `providerID/id` and bare ids. `*` is the only wildcard.
3. The most specific matching pattern wins, counted in literal characters: `*kimi-k3*` beats `*kimi*` beats `*`. On a tie the profile defined later wins, so a user's profile beats a built-in one.
4. The winner is laid over its `extends` chain and over the neutral `fallback`: options merge, hidden tools add up, the last `prompt` and `editFormat` win, repair rules are concatenated.

A change to a profile file applies to the next request. No restart.

## Trust: the project file

`~/.molly/profiles.json` is yours and always applies. A project's `.molly/profiles.json` is written by whoever wrote the repository, or by an agent working in it, so it is **untrusted until you approve its exact content**:

- Unapproved, or changed since you approved it: only `options.temperature`, `topP` and `topK` of a profile that already exists apply from it. `prompt`, `providerOptions`, `hideTools`, `match`, `disabled`, `repair`, `editFormat`, `enabled`, `showProfile` and new profiles are ignored, and a warning says so (in `/profiles status` and in the `warnings` of the RPC `list`, which also carries `projectTrust` and `projectCode`).
- `/profiles status` shows the file's code: the first 16 hex characters of its fingerprint, which covers the file's text and what is parsed from it (so a build that reads the same text differently asks again). `/profiles trust <code>` approves the file only if it still has that fingerprint, so a file rewritten after you read it is not approved by accident; a shorter prefix (the kind an agent could pad a file to match) and `/profiles trust` alone are refused. The approval is stored per project in `$MOLLY_HOME/profiles/trust.json`, and only this command writes it.
- An agent cannot approve its own file. The check is the one `/link trust` uses: the API's slash-command endpoint is closed to agents (the links plugin's permission hook refuses any shell or Code Mode request that reaches `session/<id>/command` or `session.command`, whatever command it carries); `/profiles trust` refuses while a tool call is in progress in the project; and the file tools never write `$MOLLY_HOME/profiles/`, whatever the sandbox mode. `/profiles status` and its code go to you as the command's answer, not into the conversation the model reads.
- The trust module is not shared with `/link`'s (`JudgeTrust`) because the profile logic lives in `plugin-team`, which core depends on and which therefore cannot import core. The store has the same shape (`{ "projects": { "<dir>": "<fingerprint>" } }`); the guards above are shared, not copied.
- Approved: the file applies in full, **except** that it can never change what Claude and GPT model ids get (`*claude*`, and `*gpt*` other than `*gpt-oss*`): those are resolved without the project file, whatever it says. Your own file can still shape them.

The bench refuses a task whose snapshot carries its own `.molly/profiles.json` (it would change both arms of an A/B), and gives every run a private `MOLLY_HOME`, so nothing is ever approved there.

`MOLLY_PROFILES=0` (or `false`, `off`, `no`) switches the whole system off.

## What a profile never overrides

A profile fills gaps; it does not outrank a choice made somewhere else:

- an option the request already has (`maxTokens` is the exception: it only ever lowers the limit);
- an option the user set in the `settings` or `body` of the model, the selected variant, the agent's request or the provider (`temperature`, `top_p`, `reasoning_effort` and so on, spelled either way);
- a sampling parameter on a model whose `capabilities.temperature` is `false`.

`reasoningEffort` is translated for OpenRouter only (`reasoning.effort`, the one shape certain from this repository's own types). Other providers have no mapping, so it is skipped and reported as skipped. No built-in profile sets it.

## Which prompt wins: optimize.ts or the profile

`optimize.ts` swaps or extends the system prompt by model family (GPT, Trinity, Anthropic, Muse). molly's `MollyPromptPlugin` runs after it and, for every agent that has no `system` of its own, replaces the first system part with `base.md`. The profile section is added only in exactly that case:

- molly prompt on and the agent has no `system`: `base.md` already replaced whatever `optimize.ts` wrote, so nothing is said twice. The profile adds its section as a separate part after `base.md`.
- `MOLLY_PROMPT=0`, or an agent with its own `system`: `optimize.ts` (or the agent's text) stands alone and the profile adds **no text**. Its options, tool and repair settings still apply.

The section is marked on its system part (`metadata.molly.profile`) and added once per request, however often the hook runs.

## Built-in profiles

KNOWN means read from upstream's code in this repository or from a vendor's documentation. GUESS means a reasoned bet that nothing here has measured. Each guess is listed in the profile's `guesses` and is what the bench is for. The reason for every choice sits in `packages/plugin-team/src/profile-defaults.ts`.

| Profile | Matches | Sets | Basis |
| --- | --- | --- | --- |
| `fallback` | `*` | nothing | The floor. An unknown model gets molly's prompt, tools and the provider's defaults. |
| `claude` | `*claude*` | nothing | KNOWN: `optimize.ts` already tunes Claude. |
| `gpt` | `*gpt*` | nothing | KNOWN: `optimize.ts`, `model-policy.ts` (patch for GPT-5+) and `verbosity.ts` already tune GPT. |
| `gpt-oss` | `*gpt-oss*` | nothing | KNOWN: `*gpt*` would catch the open-weight GPT-OSS, which upstream's policy treats differently. |
| `open-model` | none (a base) | tool-use notes in the prompt; key renames `file_path`→`path`, `old_string`→`oldString`, `new_string`→`newString`, `replace_all`→`replaceAll` for `edit`, `write`, `read` | GUESS that these families send another harness's key names and need the reminders. The renames are inert when the right key is present. |
| `kimi-k3` | `*kimi-k3*` | `open-model` plus "issue independent reads in one turn" | GUESS. No sampling options on purpose: GUESS that K3.x serves fixed sampling. Edit format stays `edit`+`write`: GUESS that no open provider here accepts the patch tool's Lark grammar. |
| `glm-5` | `*glm-5*` | `temperature 0.7`, `topP 1`, plus "carry on after a plan" | GUESS, extrapolated from Z.ai's published GLM-4.x settings (1.0/0.95 by default, 0.7/1.0 for software-engineering benchmarks). Not checked against a GLM 5.3 card. |
| `deepseek-v4` | `*deepseek-v4*` | `temperature 0.3`, plus "do not repeat a call that succeeded" | KNOWN direction (DeepSeek's API guide: 0.0 for coding), GUESS on the value. |
| `deepseek-v4-flash` | `*deepseek-v4*flash*` | extends `deepseek-v4`, `temperature 0.2` | GUESS. Pro uses the family profile. |

No built-in pins `editFormat` or hides a tool: upstream's policy keeps deciding. The switch exists, is tested, and is there for the user and for the bench.

## Your own profiles

`~/.molly/profiles.json` for you, `.molly/profiles.json` in a project:

```json
{
  "showProfile": true,
  "profiles": {
    "glm-5": { "options": { "temperature": 0.5 } },
    "my-model": {
      "match": ["*my-model*"],
      "extends": "open-model",
      "editFormat": "patch",
      "hideTools": ["webfetch"],
      "prompt": "Answer in one line.",
      "repair": [{ "tool": "shell", "stripFence": ["command"] }]
    },
    "kimi-k3": { "disabled": true }
  }
}
```

A repair rule names its tool (there is no `*`), and `stripFence` is refused on file content fields (`content`, `oldString`, `newString`, `patchText`, `text`): a file that is exactly one fenced block must reach the disk as written. A field that does not fit (a temperature of 9, an unknown `editFormat`) is dropped with a warning, and the rest of the file still applies. A new profile with no `match` is dropped with a warning. Warnings are in the `molly.profiles` RPC (`list`).

`"enabled": false` in either file switches profiles off. `showProfile: true` shows the profile name in the Team panel.

## Seeing which profile applied

- **Logs.** `MOLLY_PROFILE_LOG=<file>` appends one JSON line per request: session, agent, model, profile id, its source layer, the pattern that matched, whether the prompt section was added, which options were applied or skipped, and which tools were hidden. The bench sets it and reads it.
- **Prompt dump.** The system part a profile adds carries `metadata.molly.profile`. `MOLLY_PROMPT_DUMP=<dir>` in `test/plugin/molly/everywhere.test.ts` writes each agent's system parts; a profile section shows up there as its own part, in order. (There is no runtime dumper in this tree yet; the sibling plan proposes one. When it lands it should print `metadata.molly.profile` per part and the profile log line per request.)
- **`/profiles status`.** Which profile this session's model gets (and from which layer and pattern), the project file's trust state and code, and any warnings.
- **Team panel.** With `showProfile: true`, a role's model line reads `model · Kimi K3 profile`. The neutral fallback is never named. The data is `Team.Role.profile`, absent unless the setting is on.

## For Settings → Models

The data is already exposed; the settings branch only has to read it. The server plugin registers the `molly.profiles` RPC (`packages/plugin-team/src/profile-rpc.ts`, `ProfilesRpc.Definition`):

- `list` → `{ enabled, showProfile, warnings, projectTrust, projectCode?, files: { user, project }, profiles: Info[] }`: every profile after the user's layers, with `match`, `source`, `reason`, `options`, `editFormat`, `hideTools`, `prompt`, `repair` and `guesses`.
- `resolve({ providerID, id, modelID? })` → `{ profile: Applied | null }`: what one model gets and the pattern that chose it.

It is read-only. Editing is by hand in the two files above, or a screen can write them (`parse` in `profile-config.ts` is the contract). `Info.guesses` is there so a screen can mark a guess as a guess.

## Measuring

`bench/` can switch profiles per run and compare:

```bash
# one run, profiles off or on, with molly's built-in prompt in both
bun bench/run.ts run --model openrouter/z-ai/glm-5.3 --builtin-prompt --profiles off --label glm-off --tasks 'lm-*'
bun bench/run.ts run --model openrouter/z-ai/glm-5.3 --builtin-prompt --profiles on  --label glm-on  --tasks 'lm-*'
bun bench/run.ts compare glm-off glm-on --md

# the prepared A/B (configs/profiles-ab.json): two models, eight tasks, a fixed spend limit
bun bench/run.ts ab --config bench/configs/profiles-ab.json --plan   # shows the plan, runs nothing
bun bench/run.ts ab --config bench/configs/profiles-ab.json
```

What makes the comparison fair:

- Without `--builtin-prompt` (or `--prompt-set`) the bench turns molly's prompt off with `MOLLY_PROMPT=0`, and the profile section, which rides on `base.md`, would never be used. The A/B config sets `builtinPrompt: true` for both arms.
- Each run gets its own `MOLLY_HOME`, so a personal `~/.molly/profiles.json` can never change one arm.
- The agent logs the profile of every request. `compare` warns when an arm labelled `profiles on` logged no profile, or an arm labelled `off` logged one, and says not to trust the comparison.
- `maxCostTotal` is split evenly between the runs, so no single run can spend more than its share. The key is read from a file named in `envFromFile`, goes into the agents' environment only and is redacted from transcripts. (Redaction skips values shorter than 8 characters, which is fine for API keys and means a short secret would not be scrubbed.)

One run per arm on eight tasks is one sample. A difference of one or two tasks is noise; repeat before acting on it. A profile that does not win is deleted, not kept.

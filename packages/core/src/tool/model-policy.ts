import type { Model } from "@opencode/schema/model"

const fullCodeModeHidden = ["glob", "grep", "webfetch"] as const

export interface ModelTools {
  readonly hidden: Set<string>
  readonly direct: Set<string>
}

export function modelTools(input: {
  readonly model?: Model.Info
  readonly websearch: boolean
  readonly fullCodeMode: boolean
  /** molly: what the model's profile asks for (see docs/molly/model-profiles.md). Absent: the stock policy below. */
  readonly profile?: {
    readonly editFormat?: "edit" | "patch"
    readonly hide?: ReadonlyArray<string>
  }
}): ModelTools {
  const hidden = new Set<string>()
  if (!input.websearch) hidden.add("websearch")
  // Code Mode programs search and fetch through shell and their `fetch` global, so these tools only add noise.
  if (input.fullCodeMode) for (const name of fullCodeModeHidden) hidden.add(name)

  // GPT-5+ edits with patch; every other model edits with edit and write. A profile can choose the format instead.
  if (input.model) {
    const patch = input.profile?.editFormat ? input.profile.editFormat === "patch" : usesPatch(input.model)
    for (const name of patch ? ["edit", "write"] : ["patch"]) hidden.add(name)
  }
  for (const name of input.profile?.hide ?? []) hidden.add(name)

  return { hidden, direct: new Set<string>() }
}

function usesPatch(model: Model.Info) {
  const id = model.id.toLowerCase()
  const modelID = model.modelID.toLowerCase()
  return (
    (id.includes("gpt-") || modelID.includes("gpt-")) &&
    !id.includes("oss") &&
    !modelID.includes("oss") &&
    !id.includes("gpt-4") &&
    !modelID.includes("gpt-4")
  )
}

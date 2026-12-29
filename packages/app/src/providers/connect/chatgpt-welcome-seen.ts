import { Schema } from "effect"
import { Persistence } from "@/runtime/persistence/schema"
import { Persist, persisted } from "@/runtime/persistence/storage"

/** The ChatGPT plan welcome shows once per installation: resolves true for the sign-in that should show it. */
export function useChatGPTWelcomeSeen() {
  const [welcome, setWelcome, , ready] = persisted(
    Persist.global("chatgpt-plan-welcome.v1"),
    Persistence.struct({ seen: Schema.Boolean }),
    { seen: false },
  )

  return async () => {
    await ready.promise

    if (welcome.seen) return false
    setWelcome("seen", true)

    return true
  }
}

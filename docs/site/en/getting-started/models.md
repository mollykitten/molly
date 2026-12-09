# Connect a model

Molly has no models of its own and no account. You bring a key or a subscription, and Molly sends requests only to the provider you connect. This page covers OpenRouter, other providers and a Claude subscription.

## OpenRouter

OpenRouter is the first choice. One key covers the brain, the team and the advisor.

1. Create a key at openrouter.ai/keys.
2. In the setup dialog, paste it into **OpenRouter API key** and click **Save key**. Or open **Settings → Providers**, choose OpenRouter and paste it there.
3. Wait for **OpenRouter is connected. Molly picks its models from it.**

Molly stores the key on your computer and sends it only to OpenRouter.

![The Providers page in Settings](../images/settings-providers-light.webp){ .shot .only-light }
![The Providers page in Settings](../images/settings-providers-dark.webp){ .shot .only-dark }

!!! warning "Keep keys out of environment variables"
    Do not put `OPENROUTER_API_KEY` in your environment. Commands that agents run in the sandbox can read it. Use **Settings → Providers**.

### Default models

With OpenRouter connected, Molly fills the model slots with these defaults. They are the values as of December 2026. Change any of them in **Settings → Models**. If a default is missing from your account, Molly takes the next candidate in the list.

| Used for | Default | Fallbacks, in order |
| --- | --- | --- |
| The brain of a new session, and `standard` (`implementer`, `verifier`, `code-reviewer`) | `moonshotai/kimi-k3.1-pro` | `z-ai/glm-5.4`, `x-ai/grok-4.7` |
| `fast` (`scout`, `researcher`) and the Auto reviewer | `deepseek/deepseek-v4-flash` | `z-ai/glm-5.3-flash`, `minimax/minimax-m3.1-flash` |
| `advisor` | `openai/gpt-6.2-sol` | `x-ai/grok-4.7`, `z-ai/glm-5.4` |

A model you pick yourself always wins over a default. The advisor never runs on the same model as the session that calls it.

## Other providers

Open **Settings → Providers**, choose a provider under **Connect a provider** and paste its API key. OpenAI, Google and others work this way. Click **Disconnect** to remove a key.

Molly also ships two hosted providers. **Lutheos** serves uncensored Kimi, GLM, DeepSeek and Qwen builds and keeps no data; take a key at lutheos.com. **Subquadratic** (SubQ) serves SubQ Savant with a 4M-token context; take a key at console.subq.ai. Molly lists the models your key can use and shows their prices. For Lutheos it takes the effort levels of each model from the provider's own model list (`/v1/models`).

Providers that need a browser sign-in, or more than a key, are not available in Molly yet. The page shows how many.

## A Claude subscription

If you already pay for Claude, Molly can run chats on that subscription through the **Claude Agent** provider. Molly drives the Claude Code you installed. It never reads your Claude credentials, and the sign-in stays with Claude Code.

1. Install Claude Code.
2. Run this in a terminal:

   ```sh
   claude auth login
   ```

3. Back in Molly, click **Check again**. The provider shows **Claude Agent connected**.

If Claude Agent is your only provider, the slots get Claude models: `claude-agent/haiku` for `fast` and the Auto reviewer, `claude-agent/sonnet` for `standard`, `claude-agent/opus` for `advisor`. Connect OpenRouter as well and its defaults take over.

Molly uses one Claude account. Chats show **Runs on your Claude subscription** when Claude Code reports a subscription login, and **Uses an API key, not your subscription** when your shell sets an API key.

!!! note "If you plan to share Molly"
    The Claude Agent provider is built for personal use. Anthropic's terms for subscription logins decide whether it fits a product you distribute, so check them before you do.

## Next

- [Usage and spend](../guides/usage.md) shows what your models cost and how to cap it.
- [Settings](../settings.md) describes every page, including **Models** and **Providers**.

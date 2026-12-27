# ChatGPT profiles

Open Settings → Providers → OpenAI → Connect → Sign in with ChatGPT. Finish authorization in the system browser. Use Add account for each additional profile. If the browser picks the wrong account, switch accounts there before consenting. Use Manage accounts to renew an expired connection with the original identity.

Settings → Models lists the preferred ChatGPT profile for each of the seven Molly roles. The choice applies to every project. Only credential IDs are saved in `routing/chatgpt.json` under Molly's home directory. Clearing a choice restores the active account. An active API key remains in use for roles without a preference.

Before output or tool execution, a quota, rate limit or authorization failure can send the same request, including project context, to another connected ChatGPT account. Each candidate is tried once during that switch. Remove profiles that must never receive this data. The model picker still reflects the active provider catalog; the server checks the selected ChatGPT account's model list when available.

## Molly {{version}}

Molly is a desktop app for coding agents on macOS by kitten.software, built on OpenCode. It has its own quiet interface, a team of agents, a sandbox for shell commands and per-model profiles. This build is for Macs with Apple Silicon.

{{signing}}

{{whats_new}}

### What you need

- **Your own model access.** Molly brings no models and no account. Add an API key in Settings, Providers (OpenRouter, Anthropic, OpenAI and the others), or use your own installed Claude Code through the Claude Agent provider.
- **No Claude login inside Molly.** Molly never asks you to sign in to Claude. The Claude Agent provider runs your own `claude` command with your own sign-in, and Molly never sees that credential.
- A Mac with Apple Silicon.

### Good to know

- **Updates itself from 0.4.0 on.** Molly checks for a new version at start and every 6 hours, downloads it and installs it when you restart; switch the check off in Settings, Updates. Molly 0.3.x and older cannot update itself: download this DMG once and replace the app in Applications.
- **Approvals start empty.** What you approved in an earlier build (linked repositories with `/link trust`, project profiles with `/profiles trust`) is not carried over: the approval is stored per machine and per file fingerprint, so approve each file again with the code its status command shows.
- Your data lives in `~/.local/share/molly`, `~/.config/molly` and `~/Library/Application Support/software.kitten.molly`. It does not touch an installed OpenCode.

### Download

`{{dmg}}`

SHA-256: `{{sha256}}`

```bash
shasum -a 256 {{dmg}}
```

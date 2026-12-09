<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/logo-dark.webp">
  <img alt="The Molly app icon: a mint cat on a black square" src=".github/readme/logo-light.webp" width="128">
</picture>

<h1>Molly</h1>

<p><b>A desktop app for coding agents on macOS.</b><br>
The agents work in your projects. You decide what they may do.</p>

<p>
  <img alt="macOS on Apple silicon" src="https://img.shields.io/badge/macOS-Apple%20silicon-1e1c19?logo=apple&logoColor=white">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-247c50"></a>
  <a href="https://github.com/mollykitten/molly/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/mollykitten/molly?display_name=release&label=release&color=247c50"></a>
  <a href="https://molly.kitten.software"><img alt="Website: molly.kitten.software" src="https://img.shields.io/badge/website-molly.kitten.software-1e1c19"></a>
</p>

<p>
  <a href="https://molly.kitten.software">Website</a> ·
  <a href="https://molly.kitten.software/docs/en/">Docs</a> ·
  <a href="https://molly.kitten.software/docs/ru/">Документация</a> ·
  <a href="https://github.com/mollykitten/molly/releases">Releases</a>
</p>

<p><b>English</b> · <a href="README.ru.md">Русский</a></p>

<p><a href="https://github.com/mollykitten/molly/releases/latest"><img alt="Download for macOS (Apple silicon)" src="https://img.shields.io/badge/Download_for_macOS-Apple_silicon-247c50?style=for-the-badge&logo=apple&logoColor=white"></a></p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.webp">
  <img alt="A Molly session on a demo project: the agent adds rate limiting to a login route, edits three files and runs the tests" src=".github/readme/hero-light.webp" width="100%">
</picture>

</div>

## What it does

<table>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/diff-dark.webp">
        <img alt="An edit opened as a diff inside the conversation" src=".github/readme/diff-light.webp">
      </picture>
      <p><b>Every edit, in place</b><br>Open any change the agent made as a diff, right in the conversation.</p>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/team-dark.webp">
        <img alt="A session that started two sub-sessions, nested under it in the sidebar" src=".github/readme/team-light.webp">
      </picture>
      <p><b>Sub-sessions</b><br>The brain hands independent work to sessions of its own, with their own worktrees, and reads their reports.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/modes-dark.webp">
        <img alt="The permission mode menu: Manual, Accept edits, Plan, Auto and Bypass permissions" src=".github/readme/modes-light.webp">
      </picture>
      <p><b>Five permission modes</b><br>Pick one per session, from asking before each action to a reviewer model that approves the routine.</p>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/safety-dark.webp">
        <img alt="Settings, Safety: the sandbox, the network and keychain switches, the writable and never readable folders" src=".github/readme/safety-light.webp">
      </picture>
      <p><b>A sandbox in every mode</b><br>Shell commands write only to the session's folders and can't open credential files such as SSH keys. Bypass keeps the sandbox on, but lets a command leave it without asking.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/models-dark.webp">
        <img alt="Settings, Models: the roles brain, scout, researcher, implementer, verifier and code-reviewer" src=".github/readme/models-light.webp">
      </picture>
      <p><b>A team on any model</b><br>Give the brain, the scout, the verifier and the other roles any model you connect, and an advisor for a second opinion.</p>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/usage-dark.webp">
        <img alt="Settings, Usage: spend today and this month, by day and by session" src=".github/readme/usage-light.webp">
      </picture>
      <p><b>Usage and spend caps</b><br>See what each session cost and how much of a subscription window is left. Set a hard cap if you want one.</p>
    </td>
  </tr>
</table>

Also in Molly:

- **Git in the header**: the branch, the pull request (GitHub) or merge request (GitLab) and its CI. Ask Molly to open a PR, fix CI, answer review comments or resolve conflicts. Only you merge.
- **Rewind**: take a session back to one of your messages, and the files go back with it.
- **Molly Design**: a canvas of HTML artboards next to the chat, with comments you pin on elements.
- **Memory**: Molly proposes skills and facts from your sessions and keeps the ones you approve.
- **Your Claude Code setup**: import CLAUDE.md, agents, skills and MCP servers.
- **English and Russian UI.**

The [docs](https://molly.kitten.software/docs/en/) cover each feature.

## Install

Molly runs on Macs with Apple silicon (M1 or newer). There is no Intel, Windows or Linux build, since the sandbox relies on macOS Seatbelt.

1. Download `Molly-<version>-arm64.dmg` from the [latest release](https://github.com/mollykitten/molly/releases/latest).
2. Open it and drag **Molly** into **Applications**.
3. Start Molly and go through the [first-run setup](https://molly.kitten.software/docs/en/getting-started/first-run/).
4. [Connect a model](https://molly.kitten.software/docs/en/getting-started/models/): an OpenRouter key, another provider, or your Claude subscription through an installed Claude Code.

Molly is signed with a Developer ID and notarized by Apple, so Gatekeeper lets it open. Molly updates itself: it checks GitHub Releases at start and every six hours and asks you to restart when an update is ready. Builds before 0.4.0 need one manual update, so download the new DMG once. The [install guide](https://molly.kitten.software/docs/en/getting-started/install/) covers checking the download and where Molly keeps its data.

Molly keeps its own app identifier, folders and service port, so it runs next to an installed OpenCode without touching it.

<details>
<summary><b>Build from source</b></summary>

<br>

You need macOS on Apple silicon, Node, and Bun 1.4.4 (the version pinned in `package.json`).

```bash
bun install --frozen-lockfile
bun run dev:desktop      # the Electron app in development mode
```

- [CLAUDE.md](CLAUDE.md): toolchain, running isolated from an installed OpenCode, tests and typecheck per package.
- [docs/molly/release.md](docs/molly/release.md): building and packaging the Molly app, and what sets it apart from OpenCode.
- [CONTRIBUTING.md](CONTRIBUTING.md): branches, commits and pull requests.
- The screenshots above come from `script/molly-readme-demo.ts`, `packages/app/quiet-fidelity/real-readme.mjs` and `script/molly-readme-shots.ts`.

</details>

## Based on OpenCode

Molly is a fork of [OpenCode](https://github.com/anomalyco/opencode), the open source coding agent, covering both its server and its desktop app. Package names (`@opencode/*`) and the `opencode` binary inside the app still carry upstream's names, which keeps merges from upstream cheap.

Molly is not affiliated with Anthropic or with any model provider. Claude and Claude Code are trademarks of Anthropic.

## License

[MIT](LICENSE). The license file keeps OpenCode's copyright notice.

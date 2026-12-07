# Contributing to Molly

Molly is a fork of [OpenCode](https://github.com/anomalyco/opencode) maintained by kitten.software. Bug reports, small fixes and documentation fixes are welcome.

Before you start on a new feature or a change to the UI, open a feature request and wait for a maintainer to agree on the approach. Molly keeps its changes to upstream files small so that merges from OpenCode stay cheap, and a larger change may need a different shape than you expect.

Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) describes, not in an issue.

## Issues

There is no automated triage: no bot labels, flags or closes issues and pull requests here. A maintainer reads each one.

Use the issue templates. For a bug, give the Molly version (Settings → About), your macOS version and the steps to reproduce it. Write in your own words and keep it short; a long AI-generated report is hard to act on.

If the bug also happens in upstream OpenCode, report it [there](https://github.com/anomalyco/opencode/issues) as well.

## Development

You need macOS on Apple silicon, Node, and Bun 1.4.4 (pinned in `package.json`; the CLI build and the pre-push hook refuse older versions).

```bash
bun install --frozen-lockfile
bun run dev:desktop
```

[CLAUDE.md](CLAUDE.md) has the rest: running isolated from an installed OpenCode, building the CLI binary, and the test and typecheck commands for each package. [AGENTS.md](AGENTS.md) and the `AGENTS.md` files next to the packages hold the style guide, which applies to Molly code too. [docs/molly/release.md](docs/molly/release.md) covers building the app itself.

Run tests and typechecks from the package you changed, not from the repository root:

```bash
cd packages/core
bun run test
bun typecheck
```

Some rules that reviewers check:

- Code, comments, commit messages and UI strings are in English. Never hardcode a user-visible string: add it to the English dictionary and its Russian text to `ru.ts` in the same change ([docs/molly/i18n-ru.md](docs/molly/i18n-ru.md)).
- Screens are built from the `@molly/quiet-kit` components and tokens only. `packages/quiet-kit/src/discipline.test.ts` enforces it.
- Don't rename the `@opencode/*` packages, the `opencode` binary or upstream identifiers. A package that exists only in Molly is named `@molly/*`.
- After changing the Protocol or Server API, run `bun run generate` in `packages/client`. Never edit the generated client by hand.

## Pull requests

- Branch from `molly-base` and open the pull request against `molly-base`, the branch that holds Molly's work.
- Name the branch with at most three hyphen-separated words, no slashes (`fix-scroll-state`).
- Title the pull request as a Conventional Commit: `type(scope): summary`, with the types `feat`, `fix`, `docs`, `chore`, `refactor` and `test`, an optional one-word scope and a lowercase imperative summary (`fix(app): restore scroll position`).
- Keep it to one change. Say what was wrong, why the change fixes it and how you checked it. Add before-and-after screenshots for a UI change, in light and dark themes.
- A change to the user docs in `docs/site/` changes the English and the Russian page together.
- Fill in the pull request template.

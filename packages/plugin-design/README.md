# @opencode/plugin-design

Molly Design: a live canvas of artboards (`*.dc.html`) next to the chat. The agent draws with its own file tools and
the `design_*` tools; the Design panel (`packages/gui-plugins/src/design`) shows the canvas from a loopback viewer.

- `src/index.ts`: the built-in server plugin. Registers the `design_*` tools, the check after `write`/`edit`, the
  `molly.design` RPC and the `molly-design` skill.
- `src/rpc.ts`: the RPC the panel calls (`state`) and follows (`opened`).
- `canvas/`: the canvas engine in plain JS (format validator, design linter, live server, viewer). See PROVENANCE.md.
- `skill/`: the skill and the pages `design_reference` serves.

A project's canvas lives in `.molly/design/` of the workspace: `canvas.json`, the artboards, assets and a `.state/` folder
(comments, render reports) that is git-ignored.

```bash
bun run test        # canvas engine tests
bun run typecheck
```

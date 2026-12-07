# @molly/plugin-design

Molly Design: a live canvas of artboards (`*.dc.html`) next to the chat. The agent draws with its own file tools and
the `design_*` tools; the Design panel (`packages/gui-plugins/src/design`) shows the canvas from a loopback viewer.

- `src/index.ts`: the built-in server plugin. Registers the `design_*` tools, the check after `write`/`edit`, the
  `molly.design` RPC and the `molly-design` skill.
- `src/agent.ts`: the `design` agent (a primary agent called Design). Its text is `instructions`, added to the base prompt,
  never a `system` prompt. Its rules close everything except reading, the skill, the `design_*` tools and `edit` under
  `.molly/design/` and `design/`; the shell and helpers are denied, and a guard puts the rules back after a global `allow`.
- `src/rpc.ts`: the RPC the panel calls (`state`, `comments`, `send`, `remove`, `export`, `job`, `rendered`) and follows
  (`opened`, `comments`, `render`).
- `src/export.ts`: `design_export`, which renders an artboard through a desktop window. See
  [docs/molly/design-export.md](../../docs/molly/design-export.md) for the formats, the render isolation and the network.
- `canvas/`: the canvas engine in plain JS (format validator, design linter, live server, viewer). See PROVENANCE.md.
- `skill/`: the skill and the pages `design_reference` serves.

A project's canvas lives in `.molly/design/` of the workspace: `canvas.json`, the artboards, assets and a `.state/` folder
(comments, render reports) that is git-ignored.

## Comments

The viewer's "Send to agent" does not talk to the model. The plugin turns each comment into a note (`composerNote` in
`canvas/src/agent-text.js`: a fixed sentence around one `<canvas-comment>` JSON block with the id, the canvas and the
element, and the user's words with angle brackets replaced), publishes it as the `comments` event, and the window attaches
it to the chat composer as a chip. The user sends it; the `prompt` hook then marks the comment as sent. The agent answers
with `design_resolve` and the reply shows in the comment thread. Automatic sending is a window setting, off by default.

## Live check

```bash
bun script/integration.ts     # BIN=<built opencode>: the Design agent against a scripted model, 13 checks
bun script/demo-model.ts <dir> # a scripted model and a seeded home, to look at Design in the desktop app
```

```bash
bun run test        # canvas engine tests
bun run typecheck
```

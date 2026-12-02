# Provenance

`canvas/` is a copy, not a link, of the user's own plugin `kitten-canvas`, taken at commit
`d1ee0e5f844d9480c1627c3f6524ee7286abef50` (`feat(viewer): Play on every artboard, not only is_interactive ones`).
From this commit on, molly is the source of truth: fix things here, not in `kitten-canvas`.

| Here | Came from | Changes |
|---|---|---|
| `canvas/src/*.js` | `src/*.js` | State folder `.kitten/` is `.state/`, header `X-Design-Token`, tool names `design_*`, default folder `.molly/design`, state dir under `$XDG_STATE_HOME/molly-design`; the live server can serve a page that the app frames (`embeddable`). English only. |
| `canvas/viewer/*` | `viewer/*` | Names only; English only. |
| `canvas/scripts/build-viewer.mjs`, `dev-server.mjs` | `scripts/` | Names only. |
| `canvas/plugin/instance.js` | `plugin/index.js` | The host-independent half: init, check, comments, resolve, view, the auto-check, the panel target. Dropped: publishing, the `kitten` CLI, the in-app browser opener, registry restore after a reload. |
| `canvas/fixtures/spring-menu`, `canvas/examples/` | same paths | Copied as is. |
| `canvas/test/*` | `test/*` | Ported to `bun test`, expectations in English: format, lint, html, support, build-viewer, live server, registry, the viewer (jsdom) and the hardening and repeat-font suites, which now run against `canvas/plugin/instance.js` through `test/fixtures-plugin/instance-harness.js`. Not ported: the old plugin's own tests (`plugin`, `opener`, `kitten`, `dev-server`) and the publishing and hosted-comment cases of `hardening`. Two `fs.watch` cases of `hardening` run under node only. |
| `skill/SKILL.md` | `skill/kitten-design/SKILL.md` | Rewritten for Molly Design: `design_*` tools, no publishing, no hosted comments, no verbatim references. |
| `skill/references/{taste,canvas-index}.md`, `skill/examples/` | `skill/kitten-design/...` | The user's own words and artwork. |

## Not copied, on purpose

The reference pages `format`, `craft`, `diagrams`, `print`, `shaders`, `questions`, `view-state`,
`design-system-components` and `brand-*` of the kitten-canvas skill are verbatim copies from Claude Desktop (see
`NOTICE.kitten-canvas.md` there). They do not belong in molly. Each place that relied on one carries a
`TODO (clean-room rewrite)` comment in `skill/SKILL.md`, `skill/references/canvas-index.md` and a few code comments.

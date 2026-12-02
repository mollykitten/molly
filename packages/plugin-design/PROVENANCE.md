# Provenance

`canvas/` is a copy, not a link, of the user's own plugin `kitten-canvas`, taken at commit
`d1ee0e5f844d9480c1627c3f6524ee7286abef50` (`feat(viewer): Play on every artboard, not only is_interactive ones`).
From this commit on, molly is the source of truth: fix things here, not in `kitten-canvas`.

| Here | Came from | Changes |
|---|---|---|
| `canvas/src/*.js` | `src/*.js` | State folder `.kitten/` is `.state/`, header `X-Design-Token`, tool names `design_*`, default folder `.molly/design`, state (sealing key, registry) under `$MOLLY_HOME/design/state` and the demo board under `$MOLLY_HOME/design/demo` (`MOLLY_HOME` defaults to `~/.molly`); the live server can serve a page that the app frames (`embeddable`). English only. |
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
`NOTICE.kitten-canvas.md` in the kitten-canvas repository). They do not belong in molly. `skill/TODO.md` lists them and where the
skill relied on each; `skill/SKILL.md` keeps HTML-comment notes that `src/skill.ts` strips before anything reaches the model.

## Comparison with Claude Desktop (2026-12-02)

Question: was code or text copied from Claude Desktop (`app.asar`), or is the engine written independently to be compatible with the
`.dc.html` format? Method: every JS, CSS, HTML and Markdown file of a local snapshot of Claude Desktop's design resources
(`resources/frame/types/design`, including `dc-runtime.js`, `capture.js`, `app.js`, `app.css`, the reference pages and its `SKILL.md`) was
compared with the files of this package by shared token n-grams (12 tokens for code, 8 words for prose; comments stripped from code).
Nothing was copied back; only counts were looked at.

- **`canvas/src/*`, `canvas/viewer/*`, `canvas/plugin/*`, `canvas/scripts/*`:** no copied code found. The largest shared runs are 12 to 40 tokens
  and are standard regular expressions (hex colors, identifiers, URL schemes) that any implementation has. `support.js` against
  `dc-runtime.js`: one 21-token identifier regex, 10 shared 12-grams in 6,761 (0.1%).
- **`skill/references/taste.md`, `canvas-index.md`, `skill/examples/*`, `canvas/fixtures/*`:** nothing beyond the same regex-sized runs; the prose
  pages share no run with the upstream pages.
- **`skill/SKILL.md`: copied text found.** 33 runs of eight or more words are shared with Claude Desktop's `SKILL.md`: 397 of 5160 words
  (7.7%), the longest 26 words. They are format rules, sentences and the HTML skeleton kept almost word for word in the kitten-canvas
  rewrite. These lines of `skill/SKILL.md` carry them (line, words): 126 (10), 136 (19), 144 (9), 159 (11), 170-180 (23), 185-187 (18), 193 (11), 193-196 (17), 210 (8), 211 (11), 215 (15), 228 (8), 245 (11), 254 (14), 289 (8), 292 (9), 296 (9), 297 (11), 303 (9), 305 (10), 305-308 (26), 310 (8), 312-313 (11), 313-314 (9), 314-315 (11), 315 (8), 315-316 (13), 321 (11), 329-330 (21), 407 (11), 435 (8), 438 (8), 442 (11). Not rewritten yet; it needs the same
  clean-room treatment as the reference pages.
- The comments of `support.js`, `validate.js` and the tests no longer cite `format.md` or `view-state.md`, and no longer describe the runtime
  as a clone.

The compatibility itself (the same element names, `data-props`, `{{hole}}` syntax and editor names) is a property of the format. No claim is made
about it beyond that the code was written independently.

## License

`canvas/` is the user's own code and is covered by the repository's license. It has no separate NOTICE.

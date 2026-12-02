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
- **`skill/SKILL.md`: copied text was found, then removed by a clean-room rewrite** (below). Before: 33 runs of eight or more words shared with
  Claude Desktop's `SKILL.md`, 397 of 5,160 words (7.7%), longest 26 words, including the HTML skeleton. After: 4 runs, 44 of 5,814 words (0.8%),
  longest 13 words, all identifiers, format tokens or standard HTML boilerplate (see "Clean-room rewrite").
- The comments of `support.js`, `validate.js` and the tests no longer cite `format.md` or `view-state.md`, and no longer describe the runtime
  as a clone.

The compatibility itself (the same element names, `data-props`, `{{hole}}` syntax and editor names) is a property of the format. No claim is made
about it beyond that the code was written independently.

## Clean-room rewrite of `skill/SKILL.md` (2026-12-02)

Method (the same split as the prompt clean room):
1. **Dirty side** (the session that did the comparison, which had read Claude Desktop's `SKILL.md`) wrote a behavioral spec of what the skill must
   make the agent do: workflow, format rules as plain facts, quality bar, comment handling, tool contracts. It lives outside the repository
   (`~/.molly/design/cleanroom/spec.md`). The spec was run through the same n-gram comparison; nine lines that shared a run of 8+ words were
   reworded until it shared none.
2. **Clean side** was a separate process, `claude -p --model claude-opus-5-5` with a neutral system prompt (a senior technical writer writing an
   original agent skill from a spec), all built-in tools off (`--tools ""`), no settings, skills, MCP servers or session memory
   (`--setting-sources project --disable-slash-commands --strict-mcp-config --no-session-persistence`), run in an empty temporary folder. Its only
   input was a short brief plus the spec; it never saw Claude Desktop's skill or the previous `SKILL.md`. It wrote the whole document, including
   the example artboard, from the format facts.
3. The dirty side made these edits to the output, and no others: the section numbers in two cross-references; a sentence about scripts that must not
   name `innerHTML` or `appendChild` (the writer had misread the spec's shorthand); one sentence reworded after the comparison flagged it; the
   comment-block example, regenerated from the real shape of `design_comments` output; two rows (`status`, `source`) in the comment field table; the
   front matter. The example artboard passes `design_check` with 0 warnings.
4. Comparison with Claude Desktop's `SKILL.md`, runs of 8 or more words: **before 33 runs / 397 words (7.7%); after 4 runs / 44 words (0.8%)**. The four
   are the list `<iframe>`, `<object>`, `<embed>`, the `<!doctype html><html lang><head><meta charset><title><script src="./support.js">` opening of
   an HTML file, the same opening up to `<helmet>`, and the `data-props` attribute with its first keys: identifiers and format tokens that any
   document stating the format must contain. Runs of 6 words or more: 12 (1.7%), all of the same kind.

## License

`canvas/` is the user's own code and is covered by the repository's license. It has no separate NOTICE.

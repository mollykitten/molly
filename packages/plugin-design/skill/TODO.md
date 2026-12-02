# Clean-room rewrite: pages the skill does not have yet

Not served to the model (`design_reference` never lists this file). Each page below was a verbatim copy from Claude Desktop in
kitten-canvas and was left out of molly on purpose; each needs an original rewrite before it can be added as a
`design_reference` name and linked from `SKILL.md`.

| Page | Where `SKILL.md` or the code relied on it |
|---|---|
| format | the skeleton, `<sc-for>`, `<sc-if>`, events, state, component props, `guides`; `design_check` fixes without a message of their own |
| view-state | the grammar of a comment `target` (`<File>.dc.html#<tid>:<path>`), `design_view` |
| print | print sizes, `print: "flow"` pagination |
| diagrams | diagrams |
| craft | the reasoning behind the design rules, landing pages, wireframe rounds, variations |
| questions | when one round of questions is worth it |
| shaders | shader and pointer-reactive effects (not runnable in this runtime yet) |
| brand-colors, brand-typography, design-system-components | branded work, component mounts (not supported) |

`SKILL.md` keeps these notes as HTML comments (`TODO (clean-room rewrite)`); `src/skill.ts` and `src/docs.ts` strip HTML comments before
anything reaches the model.

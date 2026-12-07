# Writing the Molly docs

Rules for every page under `en/` and `ru/`. The site is for people who use Molly, not for people who build it.

## Facts

- Write only what the code on `molly-base` or `docs/molly/*.md` confirms. If you cannot confirm a behavior, leave it out.
- Work that is not merged yet goes into a `!!! soon "Coming soon"` box with one sentence, or nowhere.
- Name UI elements exactly as the app does: the English page quotes the English string from `packages/app/src/runtime/i18n/en.ts`, the Russian page quotes the Russian string from `ru.ts`. Wrap them in bold: **Settings → Safety**, **Настройки → Безопасность**.
- No model prices, no benchmark numbers, no version numbers that will go stale. Model ids may appear once, in the models page, dated.
- Never quote or describe the agents' system prompts, the skill texts or any spec, and never say where prompts come from.
- No personal data: no real names, usernames, home paths of a real person, private project names. Use `~/projects/shop` style examples.

## Voice

- Talk to the reader as "you" ("вы" in Russian, lowercase). Active voice, present tense, short paragraphs.
- Lead with what the reader does and what they will see. Explain why only when it changes what they do.
- No filler: no "simply", "just", "easily", "seamlessly", "powerful", "robust", "it's worth noting", "in this guide we will", "let's".
- No adverbs where a verb will do. No rhetorical questions. No "not X, but Y" contrasts. No closing one-liners or summaries that repeat the page.
- Vary sentence length. Two items beat three.
- English: no em dashes and no en dashes as punctuation. Use a period, a comma, a colon or parentheses.
- Russian: keep the dash where grammar needs it ("Molly Design — это холст", "Факт — одна строка"); dropping it there is a mistake. Never use it as decoration or to glue clauses together. Write "ё". Use the glossary in `docs/molly/i18n-ru.md`.

## Structure

- Every page starts with an H1 and one short paragraph that says what the page covers.
- H2 for sections, H3 rarely. In Russian only the first word of a heading or a list item is capitalized (plus proper names: Molly, Git, GitHub, Claude Code, OpenRouter).
- Steps are a numbered list. Options and facts are tables or bullet lists. A list item is a full phrase, not a fragment ending in a colon.
- Keys: `++cmd+shift+p++` (pymdownx.keys). Paths, commands and config keys: inline code.
- Admonitions: `!!! note`, `!!! tip`, `!!! warning`, `!!! danger` (rarely), `!!! soon "Coming soon"` ("Скоро" in Russian). Give each a short title. At most two per page.
- Links between pages are relative to the Markdown file: `[Sandbox](../concepts/sandbox.md)`. The site builds in strict mode, so a broken link fails the build.

## Screenshots

Images live in `<lang>/images/`. Most come in a light and a dark version that swap with the site theme:

```markdown
![Permission modes in the composer](../images/perm-modes-light.webp){ .shot .only-light }
![Permission modes in the composer](../images/perm-modes-dark.webp){ .shot .only-dark }
```

A single image without a twin gets only `{ .shot }`. Alt text describes what the picture shows. At most two screenshots per page.

## English and Russian

The two trees have the same files, headings in the same order and the same facts. A change to one page changes its twin in the same commit. The Russian text is written for Russian readers, not translated word for word.

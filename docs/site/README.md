# Molly user docs

The user documentation for Molly, in English and Russian, built with [Zensical](https://zensical.org).
Developer notes live in `docs/molly/`; this folder is for people who use the app.

## Build

Zensical is a Python tool and needs Python 3.10 or newer (the macOS system `python3` is too old; use Homebrew's).
Install the pinned version once, in a virtual environment:

```bash
cd docs/site
python3.13 -m venv .venv   # any Python 3.10+
.venv/bin/pip install -r requirements.txt
```

Then build both languages in strict mode (any broken link, anchor or image fails the build):

```bash
ZENSICAL=.venv/bin/zensical ./build.sh
```

The output is `build/`: `build/en/`, `build/ru/` and a root `index.html` that sends a visitor to their language.
To look at the result locally:

```bash
ZENSICAL=.venv/bin/zensical ./build.sh serve     # http://127.0.0.1:8090, PORT=... to change
```

For live reload while you write one language, use Zensical's own server:

```bash
.venv/bin/zensical serve -f zensical.en.toml     # or zensical.ru.toml
```

## Layout

| Path | What it is |
| --- | --- |
| `zensical.en.toml`, `zensical.ru.toml` | One project per language: navigation, theme, extensions. Keep the two in step. |
| `en/`, `ru/` | Pages. Both trees have the same files and the same headings. |
| `en/images/`, `ru/images/` | Screenshots as WebP, a `-light` and a `-dark` twin of each. |
| `theme/assets/molly/` | The Quiet look: `molly.css`, `molly.js` (language switch keeps the page), fonts, favicon. |
| `root.html` | The language redirect at the site root. |
| `check_images.py` | Fails the build on an image path that does not exist (Zensical's strict mode does not check images). |
| `STYLE.md` | How to write a page: facts only, UI strings, voice, Russian rules, screenshots. Read it before editing. |

## Rules in short

- Write only what the code on `molly-base` or `docs/molly/` confirms. A feature that has not merged goes into a `!!! soon` note or stays out.
- Change a page in both languages in the same commit.
- Screenshots carry no personal data: no real names, home paths, private project names or keys.
- Nothing here is deployed. The CI workflow `molly-docs.yml` only builds the site.

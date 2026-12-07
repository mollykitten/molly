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

The site lives under `/docs/` (`https://molly.kitten.software/docs/`), and `build/` mirrors that path:
`build/docs/en/`, `build/docs/ru/`, `build/docs/index.html` that sends a visitor to their language, and
`build/docs/404.html`. Each language sets its own `site_url` (`.../docs/en/`, `.../docs/ru/`); instant navigation
and the language menu need it. To look at the result locally:

```bash
ZENSICAL=.venv/bin/zensical ./build.sh serve     # http://127.0.0.1:8090/docs/, PORT=... to change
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
| `root.html` | The language redirect at `/docs/`. |
| `wrangler.jsonc` | The Worker `molly-docs` that serves `build/` at `molly.kitten.software/docs`. |
| `check_images.py` | Fails the build on an image path that does not exist (Zensical's strict mode does not check images). |
| `STYLE.md` | How to write a page: facts only, UI strings, voice, Russian rules, screenshots. Read it before editing. |

## Rules in short

- Write only what the code on `molly-base` or `docs/molly/` confirms. A feature that has not merged goes into a `!!! soon` note or stays out.
- Change a page in both languages in the same commit.
- Screenshots carry no personal data: no real names, home paths, private project names or keys.
- A pull request only builds the site (`molly-docs.yml`). A merge to `molly-base` deploys it (`molly-docs-deploy.yml`).

## Deploy

The docs are a Cloudflare Worker with static assets only, `molly-docs` (`wrangler.jsonc`). It owns two routes,
`molly.kitten.software/docs` and `molly.kitten.software/docs/*`. The landing page is another Worker (`molly-site`)
on the custom domain `molly.kitten.software`; a route on the same hostname takes precedence over a custom domain,
so `/docs` goes to the docs and every other path stays with the landing. A missing page gets the theme's 404 page
in its language.

The workflow `.github/workflows/molly-docs-deploy.yml` builds and deploys on every push to `molly-base` that
touches `docs/site/`, and by hand from the Actions tab (Run workflow). It needs two repository secrets:

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | The ID of the Cloudflare account that holds the zone `kitten.software`. |
| `CLOUDFLARE_API_TOKEN` | An API token with the permissions below and nothing else. |

Token permissions (Cloudflare dashboard → My Profile → API Tokens → Create Custom Token):

- Account → Workers Scripts → Edit, for that account only.
- Zone → Workers Routes → Edit, for the zone `kitten.software` only.
- Zone → Zone → Read, for the zone `kitten.software` only: the routes name the zone (`zone_name`), and wrangler
  looks its ID up by that name.

The workflow runs only on `molly-base`; a manual run started on another branch skips the deploy.

To deploy by hand from this folder, after a build:

```bash
ZENSICAL=.venv/bin/zensical ./build.sh
npx wrangler@4.151.1 deploy        # asks you to log in once, or reads CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID
```

To check the Worker locally before a deploy, `npx wrangler@4.151.1 dev` serves `build/` at
`http://127.0.0.1:8787/docs/` with the same 404 and trailing-slash rules as production.
To roll back, `npx wrangler@4.151.1 rollback` returns the previous version.

After the first deploy, check that the routes split the hostname as intended:

```bash
curl -sI https://molly.kitten.software/ | head -1             # 200, the landing
curl -sI https://molly.kitten.software/docs | head -1         # 307 to /docs/
curl -s https://molly.kitten.software/docs/ | grep -o '<title>[^<]*'   # Molly docs
curl -sI https://molly.kitten.software/docs/ru/nope | head -1 # 404, the Russian 404 page
```

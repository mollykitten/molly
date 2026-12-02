# Example canvases

Three complete canvases that pass the check. Read the one closest to your job before your first design:
see how the index is laid out, how each artboard is built, which values became tweaks, and how finished
the result is.

**Do not repeat their fonts, their palette or their skeleton** (the order of sections, the grid, the
hero arrangement), and not their subjects or words either. Every brief earns its own look. If your
board could be swapped with one of these by changing the text, start the layout again. Their faces were
chosen for these three subjects; yours come from the taste page, section 2. Golos Text, Literata
and IBM Plex Mono are in that pool too: take one only when your own subject leads there, never because
an example did.

Every fact on these artboards comes from the invented brief quoted below. Whatever a brief left out
appears on the artboard as a visible placeholder in brackets, such as `[Museum name]` or `[price]`.

What all three share, and what to take from them:

- **The picture is made of the subject's own material, never a drawing of it.** Tree rings computed from
  a growth function, book covers set in type, a real SQL diff with its findings. No clip-art circles, no
  hand-drawn mascots, no grey boxes pretending to be a screenshot.
- **One bold move per artboard, everything else quiet.** A 212 px serif headline, a deep-blue player,
  an 80 px grotesque hero. Around it: one ground, one ink, one accent, generous space.
- **Depth comes from layered, tinted shadows and inset hairlines** (`box-shadow: 0 0 0 1px …, 0 30px
  60px -30px …`), not linear-gradient washes or borders on every card. The one gradient in the set is a
  soft radial light behind the player's cover, layered under the content.

## `poster/`: print and social at fixed sizes

**Brief**: "A3 poster and a 4:5 social post for our exhibition *The Long Count*. The whole show is one
oak core: 412 rings, from 1611 to 2022, the year it was sampled from a living tree. Gallery 3, 14 March to
31 August, Tuesday to Sunday 10:00 to 18:00, free with museum entry." (Not given: museum name, street
address, website. The ring widths on the core are a seeded pattern, not measured data.)

**Look**: a museum wall label blown up to poster size. Pale lichen ground, forest-black ink, and one
warm field: the amber core running the full height of the sheet.

What to learn:

- **The data is the picture.** `renderVals()` generates 412 ring widths from a seeded function. Wide
  early years narrow with age, with occasional drought and flush years. It also places every ring and
  every century tick, so the template only reads `top`, `h` and `year`. The core is a stack of HTML
  rules because a hole inside an SVG length attribute logs a browser error before mount and a hole in
  `style` does not.
- **Warm without cream.** The palette is lichen `#DFE0D1`, ink `#1C241F` and resin amber `#D39A55`: the
  warmth comes from the one accent field, not from a beige ground.
- **Editorial type with discipline.** Newsreader (optical sizes, real italics) carries the headline, the
  italic standfirst and the date. Schibsted Grotesk sets the plain facts. Five sizes in all (212, 64,
  44, 21, 16 px), each at least 1.25 times the next.
- **One system, recomposed.** `Post.dc.html` lays the same core horizontally and lets it bleed off the
  right edge. It is a new composition for 1080×1350, not a shrunk poster.
- **Tweaks are levers**: the core color (three swatches) and the growth `seed` redraw the whole picture.
  Copy stays literal markup.
- Two artboards share one `title1` note.

## `mobile-app/`: a phone flow, 390×844, in Russian

**Brief**: "Audiobook app *Вполголоса* (Russian interface). Home shows what I'm listening to and my
shelf. The player, then the chapter list. I'm in Pushkin's *Капитанская дочка* (1836), chapter IV
«Поединок», 23 minutes long, at 14:02. Chapter lengths I to XIV: 21, 24, 17, 23, 19, 22, 15, 20, 12, 18,
22, 17, 21, 25 minutes, 4 h 36 min in total. On the shelf: Turgenev *Первая любовь* (not started), Gogol
*Шинель* (finished), Chekhov *Дама с собачкой* (not started)." (Not given: the narrator, so `[чтец]`.
The chapter titles are Pushkin's own.)

**Look**: product minimalism with depth. A quiet off-white library, a deep winter-blue player lit
softly from behind the cover, and a white sheet that pushes the player back.

What to learn:

- One artboard per screen, joined by `<a href="Player.dc.html">` links, each marked `is_interactive`. The
  screens look right with no click: the chapters sheet is drawn already open, and the player shows up
  behind it as a darker text-free layer.
- **Covers are typography, not illustration**: a color field, the author in Golos Text and the title in
  Literata italic, with a hairline rule. The same rule system works at 132, 152 and 300 px.
- Fonts chosen for Cyrillic (Golos Text, Literata). Russian sentence case everywhere. Durations and
  times use `tabular-nums`. The countdown uses a true minus sign.
- Craft details: buttons and links on the home and player screens press to `scale(0.97)` with
  `cubic-bezier(0.23, 1, 0.32, 1)`, with a reduced-motion fallback. Layered tinted shadows under covers. The horizontal shelf cuts its last cover at the edge to
  show it scrolls.
- Real `button`, `a href`, `nav` and `aria-current`, `aria-label` on icon buttons, every target ≥ 44 px.
  No fake status bar: the top 56 px stays free.
- Lists come from `renderVals()`. The current chapter's state (weight, ink, background, progress bar)
  is computed per item and branched with `<sc-if>`. The only tweak is the accent: colors used in one
  place stay literal, for the properties panel.

## `landing/`: a fluid PAGE and its sign-up

**Brief**: "Landing page and sign-up for *Shimline*, which reviews database schema migrations in pull
requests. It shows which tables each change locks and for how long, from a run against a copy of
production, and drafts the rollback. PostgreSQL and MySQL, plain SQL files. Free for one repository.
There is a CLI: `shimline init`. Show one sample review: a migration that adds a `delivery_window` column
to `orders` and a GiST index on it." (Not given: the team price and what it adds, docs and sales links,
company details, contact email, terms. The review's timings are labelled as illustrative.)

**Look**: a calm light tool page in the spirit of the best product sites. A neutral warm-grey ground,
near-black ink, an 80 px Funnel Display headline, and the product itself as the hero picture.

What to learn:

- **The hero picture is the real product in HTML, not a fake screenshot.** It shows the SQL diff with
  line numbers, findings tied to lines, a suggested fix, and a lock-time bar chart whose widths
  `renderVals()` computes from the seconds. A caption states that it is a sample.
- A mono (IBM Plex Mono, a documentation face) appears only because the page shows real SQL, a CLI
  command and file names. A board without code has no mono.
- Semantic color, not decoration: green for safe, amber for "blocks writes", one brand accent (a tweak)
  in the mark. The primary action is near-black and carries one label, "Start free", in all four places.
- Six sections, each with its own layout: hero with product window, a question list with a heading column, a dark
  rollback slab, a one-line statement, pricing, and a closing line with the action.
- Fluid root, `expand: "fill"`, `max-width` containers, `clamp()` type, `flex-wrap` and `auto-fit`
  grids: it works at 1280 and at 390 px with no media queries. Code blocks scroll inside their own box.
- The sign-up is a real form: `label` + `input`, radios in a `fieldset` with a `legend`, a helper line,
  a submit `button`.
- Frame heights equal the page height measured at 1280 px (2927 and 744).

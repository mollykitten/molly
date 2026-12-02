# The canvas index: `canvas.json`

`<root>/canvas.json` describes the canvas: which artboards exist, where their frames sit, the notes
around them and how the canvas opens. It is plain JSON, version 3, smaller than 1 MB. `design_init`
creates it; you edit it with your file tool.

**When the index already exists, keep every key and every entry you are not changing, including keys
this page does not name.**

## Top-level fields

| Key | Type | Meaning |
|---|---|---|
| `v` | `3` | Format version. Always `3`. |
| `createdOnFiles` | `{"v":1,"at":"<ISO time>"}` | Written by whoever creates the index. If you create it yourself, include exactly this shape with `at` set to now. Never change it later. |
| `title` | string | Name of the canvas. Keep an existing one unless asked to rename. |
| `launch` | object | How the canvas opens: `{"view":"canvas"}`, optionally with `"page":"<listed page id>"`, or `{"view":"focused","file":"Main.dc.html"}` to open one artboard full window. |
| `pages` | array | Optional, at most 40: `[{"id":"app","name":"App screens"}]`. An `id` matches `[A-Za-z0-9_-]{1,40}`. Empty means one page. |
| `boards` | object | One entry per artboard, keyed by its file name. |
| `order` | array | The same keys as `boards`, from back to front. Every board appears once. |
| `notes` | object | Text on the canvas around the frames, keyed by an id (same grammar as page ids). |
| `designSystems` | `[]` | Stays an empty array on this host: nothing installs design systems and no `ds/` folder exists. |
| `tokens` | string | Optional file name of a `tokens.json` palette beside the index. If the file exists, it is the source for colors, type and radius. |

## A `boards` entry

| Key | Required | Meaning |
|---|---|---|
| `x`, `y` | yes | Top-left corner of the frame on the canvas, CSS px. |
| `w`, `h` | yes | Frame size, CSS px, each from 40 to 8000. Equals the artboard's `$preview`. |
| `title` | no | Name shown above the frame. Without it the file name shows. |
| `page` | no | A page id from `pages`. Without it the board is on the first page. |
| `expand` | no | `"fill"` for a PAGE: in the focused view it fills the window and scrolls. Without it a board is shrunk to fit. |
| `is_interactive` | no | `true` when the content really works (handlers, inputs, links to other boards). Leave it off static comps. |
| `print` | no | `"flow"`: one artboard of running text that paginates (clean-room page on print is pending). |
| `paper` | no | `"letter"` or `"a4"`. |
| `radius` | no | Corner radius of the frame, px. |
| `guides` | no | Layout guides drawn over the board (clean-room format page is pending). Add only when a grid really helps. |
| `frameless` | no | Set by the editor. Keep it, never add it. |

Rules:

- The first artboard is `Main.dc.html`, the entry.
- **Every `.dc.html` in the folder shows on the canvas**, listed or not. List each one, with `w` and `h`
  equal to its `$preview`.
- **Every entry needs its file.** Add an entry when you write the file, never before. An entry without a
  file is an error; a file without an entry is a warning.

## Notes

A note is `{"x":…, "y":…, "text":"…"}` plus optional fields. `x`, `y` and `text` are required.

| `kind` | What it is | Rules |
|---|---|---|
| `"title1"` | A heading for a group of **several** artboards, never for just one (a frame already shows its own title). One bold 72 px line. | Set `maxW` to the width of the row it names (`maxH` if height is tight): longer text shrinks. Place it at least 223 px above its row, clear of the frame names, with nothing over it. |
| none (a sticky) | A paper note. | Set `w`. It grows up to 4/3 of `w` in height (keep that area clear), grows further in empty canvas, then scrolls. |

Both kinds accept `size` (a number in px or `s` `m` `l` `xl` `xxl`), `bold`, `italic`, `page`, and a
color: `color` for text, `fill` for a sticky, one of `gray red orange green teal blue purple pink`.

Notes with `kind` `rect`, `oval`, `pen`, `line`, `arrow` or `image` were drawn by the user: leave them
exactly as they are.

## Layout arithmetic

- In a row, the next frame starts 80 px after the previous one: `x = previous.x + previous.w + 80`.
- The next row starts 120 px below the tallest frame of the row above: `y = row.y + tallest_h + 120`.
- A `title1` over a row: `y = row.y - 260` (anything at or above `row.y - 223` works), `x = row.x`,
  `maxW = last.x + last.w - first.x`.
- Frames on one page never overlap. Frames on different pages may share coordinates.
- Order frames in reading order, left to right: a flow reads like a storyboard.

Three phone screens: `x` = 0, 470, 940 (390 + 80 each); title note `maxW` = 940 + 390 = 1330.

## Full example

```json
{
  "v": 3,
  "createdOnFiles": { "v": 1, "at": "2026-09-14T18:20:00Z" },
  "title": "Spring menu",
  "launch": { "view": "canvas", "page": "menu" },
  "pages": [
    { "id": "menu", "name": "Menu" },
    { "id": "web", "name": "Website" }
  ],
  "boards": {
    "Main.dc.html": { "x": 0, "y": 0, "w": 794, "h": 1123, "title": "A4 menu", "page": "menu", "paper": "a4" },
    "Card.dc.html": { "x": 874, "y": 0, "w": 1080, "h": 1080, "title": "Social card", "page": "menu" },
    "Drinks.dc.html": { "x": 0, "y": 1243, "w": 794, "h": 1123, "title": "Drinks", "page": "menu", "paper": "a4" },
    "Landing.dc.html": { "x": 0, "y": 0, "w": 1280, "h": 2400, "title": "Booking page", "page": "web", "expand": "fill", "is_interactive": true }
  },
  "order": ["Main.dc.html", "Card.dc.html", "Drinks.dc.html", "Landing.dc.html"],
  "notes": {
    "printed": { "x": 0, "y": -260, "text": "Printed and social", "kind": "title1", "maxW": 1954, "page": "menu" },
    "ask": { "x": 2040, "y": 0, "w": 280, "text": "Prices are placeholders until the kitchen confirms.", "fill": "orange", "page": "menu" }
  },
  "designSystems": []
}
```

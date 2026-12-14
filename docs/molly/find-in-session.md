# Find in session

⌘F (Ctrl+F elsewhere) over an open session opens a find bar in the top right corner of the conversation. It marks every match, says "3 of 12" and steps between them. Code: `packages/app/src/quiet/session/find.ts` (DOM and controller), `find-text.ts` (the pure part, with tests), `find-bar.tsx` (strings), `packages/quiet-kit/src/find.tsx` (`FindBar`, Lab story `kit-find.lab.tsx`).

## What is searched

- The text a person sees: their own messages, the replies, and the blocks that are open right now. A folded block (a step's output, a long diff) is neither searched nor opened.
- Case does not matter. A phrase runs through inline code, bold and links, because the text of one block (paragraph, list item, table cell, code block) is joined before it is searched. It does not run from one block into the next.
- Not searched: message buttons, counters, icons, visually hidden text and the bar itself.
- At most 10,000 matches are marked; past that the count reads "10,000+". The turns after the cap are not read (each turn is read with the room that is left, and a turn cut short is read again when more room comes).
- Letters that are one for a reader are one for the search: "ς" and "σ", and a no-break space and a space, in the query and in the text.

## History

Only the newest messages are loaded when a session opens. The first non-empty query loads the rest (`loadMore(id, { all: true, signal })`), and the bar says so. What is loaded is searched at once; the count shows "N of M+" until the history is in. The match the person is on stays the same one, and stays on screen: while the history loads, and for 800 ms after it, its key is held even when its turn is not drawn yet; it is found again by the text around it (a turn takes the id of its first message, so the one at the page boundary changes its id when the older ones come in), and only when the time is up a match that is gone is replaced by the one nearest to the view. A wheel, a touch, a press in the conversation or a key that scrolls ends that time at once, so the search does not pull the view back. Closing the bar, or changing the session, aborts the load. If it fails, the bar says so and offers "Try again".

Scrolling up loads older messages a page at a time (`reader.ts`), which is not enough for a search, so the find loads the rest in one go. A jump to a match tells the reader where they are now (`reader.jumped`): away from the end it stops following it, and at the end it goes on.

## A link to a message

A search result in the sidebar opens its session on the message it found (`#message-<id>`). The page's timeline cursor (`session/timeline/cursor.ts`, the one the upstream timeline used) reads the hash and pages the history toward the message; Quiet gives it the way to bring a message on screen (`view.setHistoryScroller`).

- Where the reader is (at the end, reading elsewhere, a link on its way, held on its message) is one machine, `session/reader-machine.ts`; `reader.ts` drives it.
- While the link is on its way the reader is not "at the end", wherever the view is (`reader.leave`): pages that land do not pull the view down, and the line on screen stays put.
- A reply's message lands on its own text (`data-message-id`), also inside a long turn that took an earlier message's id. A message that draws nothing lands on the nearest one before it, or the first after.
- The message is held near the top until it has stayed where it is for a second, since markdown above it renders late. A reply streaming below does not move it and does not keep it held.
- Held near the end, it is not followed from there: the page is told the reader is away until they scroll. Only where nothing at all is below the view does the end go on being followed, and even then the page is not told until the view next scrolls, so the link's hash stays and "previous message" steps on from it.
- A wheel, a touch, a press in the conversation or a key that scrolls calls the link off and clears the hash.
- A message that is gone (rewound, deleted) leaves the reader where they were (at the end if they were there, whatever landed meanwhile): paging stops at the page it would have been on, at once when it is newer than the oldest loaded message.
- Another result clicked while one is on its way takes its place.
- The same result clicked again follows the link again: the sidebar puts a new `jump` in the navigation's state.
- The body stays mounted between loaded sessions, so another session starts the reader over, at its end.
- A scroll event that finds the view short of the end without it having moved up does not detach and takes it to the end: an older page can land, or markdown render, between the reader taking the view down and that event, and the column may be no taller than when it was last measured.

## Marks and steps

- Marks use the CSS Custom Highlight API (`quiet-find`, `quiet-find-current`), coloured by `--qk-find-*` tokens. Nothing is added to the DOM, so the text and the layout do not move. While the bar is open the conversation has an empty box above its first message (`session.css`), or the bar would cover a match there; the reader's place holds the line on screen through it. When a turn changes, only its ranges are removed from the highlight and added to it; the bar removes only its own highlight objects on close, as another pane may hold the same names.
- Matches are recomputed from a `MutationObserver` at most once per frame. The current match is held by its turn id and its index inside the turn, so a reply that is still streaming adds matches but neither moves the current one nor scrolls.
- The first current match is the nearest to what is on screen (visible, else the nearest above, else below). Enter and "next" go down, Shift+Enter and "previous" go up, both wrap. A step brings the match into view in every block on the way that scrolls by itself (a long output, a wide code block; each way on its own), then centres it in the conversation's scroller, and turns off following the end of the conversation until the person scrolls back down.

## Keys

- `session.find` (`mod+f`, shown in Settings → Shortcuts). A repeated ⌘F selects the query.
- Who owns ⌘F: the session's find owns it everywhere in the window except inside the side panel and the bottom pane (`[data-slot="session-side-region"]`, `[data-slot="session-bottom-pane"]` in `session/screen.tsx`), which hold the file, the browser and the terminals, each with its own find. So the conversation, the composer, the sidebar and the top bar open the session's find; a focus inside a panel keeps that panel's find. With nothing focused (the page itself) the file that is shown keeps the key, as before. `file/view.tsx` and `pierre/file-find.ts` step aside through `sessionOwnsFind` (in `pierre/file-find.ts`) with the same two slots; `inFindScope` in `session/find.ts` is the same rule from the other side.
- Escape closes the bar from anywhere in it (the field, an arrow, the close button), clears the marks and returns the focus to where it was (the composer, usually; if that is gone, the composer of this page). It never reaches the composer's "Esc stops the agent". With the focus in the composer and the bar open, Escape is the composer's.
- While a modal dialog is open, ⌘F does not open the bar behind it.
- Enter during an IME composition does nothing.
- The arrows are off only when there is no match (a single match can be stepped back to). If the focus was on an arrow when the matches went, it goes to the field, not to the page.
- The field takes the focus when the bar is opened, not when it is mounted again.

## Cost

Measured in the e2e harness (Chromium, macOS) on a session of 1,000 messages (500 exchanges, with code blocks and lists): loading all of the history took about 0.35 s of wall time; the longest tasks while it rendered were 294, 130 and 164 ms (the markdown, not the search); a recompute of the whole conversation is 35 to 47 ms; a keystroke to the new count is about 50 to 70 ms; a step is 11 to 17 ms. No virtualization was needed.

A streaming change with the query "e" (the count at its cap, 10,000 marks), 20 appended text nodes, median / max: the search's own recompute was 2.8 / 4.3 ms before the cap work and 2.6 / 4.1 ms after it for a change in the last turn (beyond the cap), and 2.8 / 3.4 ms before and 2.5 / 2.7 ms after for the first turn. Two frames after a change took 28 to 30 ms with the bar open (27 to 30 before the work, the same after) against 16 ms with it closed, so the 12 to 14 ms the bar adds per change is the browser painting 10,000 marks, not the search; what the work took out is the rebuild of the set (a change in one turn made one `clear` and 10,000 `add` calls, now none and a handful), and the ranges made on the way to the cap (17,000 before, 12,000 now, 2,000 of which are the turns read before the history came in).

/**
 * Where the reader is in a conversation:
 * `end`, at its end, which stays in view;
 * `reading`, somewhere else, where the line they read stays put;
 * `seeking`, a link to a message is on its way, so wherever the view is they are not at the end (`ended`: they were);
 * `landed`, held on the linked message while what is around it renders (`bottom`: nothing is below the view).
 */
export type ReaderState =
  | { readonly type: "end" }
  | { readonly type: "reading" }
  | { readonly type: "seeking"; readonly ended: boolean }
  | { readonly type: "landed"; readonly bottom: boolean }

/** `atEnd` is the view near enough the end to count as there; `bottom` is nothing at all below it. */
export type ReaderEvent =
  /** `up`: the view is higher than when it was last seen. */
  | { readonly type: "scrolled"; readonly atEnd: boolean; readonly up: boolean }
  /** The reader moved somewhere themselves by a jump, such as to a match of the find. */
  | { readonly type: "jumped"; readonly atEnd: boolean }
  /** The reader takes the scroll over: a wheel, a touch, a press, a key. `up`: turned away from the end. */
  | { readonly type: "taken"; readonly up: boolean; readonly atEnd: boolean }
  | { readonly type: "link.left" }
  | { readonly type: "link.landed"; readonly bottom: boolean }
  /** The link is no longer on its way and did not land: the message is gone, or the link was dropped. */
  | { readonly type: "link.missed"; readonly atEnd: boolean }
  | { readonly type: "hold.grown"; readonly bottom: boolean }
  | { readonly type: "hold.settled" }
  /** Another session is shown: it opens at its end. */
  | { readonly type: "session.changed" }

/** `cancel`: the link still on its way is to be called off. */
export type ReaderTransition = { readonly state: ReaderState; readonly cancel?: true }

const END: ReaderState = Object.freeze({ type: "end" })

const READING: ReaderState = Object.freeze({ type: "reading" })

export const createReaderState = (): ReaderState => END

const at = (end: boolean) => (end ? END : READING)

export function transitionReader(state: ReaderState, event: ReaderEvent): ReaderTransition {
  if (event.type === "session.changed") return { state: END }

  if (event.type === "jumped") {
    if (state.type === "seeking") return { state: at(event.atEnd), cancel: true }

    return { state: at(event.atEnd) }
  }

  // The scrolls of a link on its way, or of the hold on its message, are not the reader's.
  if (event.type === "scrolled") {
    if (state.type === "seeking" || state.type === "landed") return { state }

    // Short of the end without having moved up: it grew under the view before its scroll event came, and the view is
    // about to be taken to the end again.
    if (state.type === "end" && !event.up) return { state }

    return { state: at(event.atEnd) }
  }

  if (event.type === "taken") {
    // A message near the end is not the end: a press in it, to select its words, does not start following.
    if (state.type === "landed") return { state: at(state.bottom && !event.up) }

    if (state.type === "seeking") return { state: at(event.atEnd && !event.up), cancel: true }

    return { state }
  }

  if (event.type === "link.left") {
    if (state.type === "seeking") return { state }

    return { state: { type: "seeking", ended: state.type === "end" || (state.type === "landed" && state.bottom) } }
  }

  if (event.type === "link.landed") return { state: { type: "landed", bottom: event.bottom } }

  if (event.type === "link.missed") {
    if (state.type !== "seeking") return { state }

    return { state: at(state.ended || event.atEnd) }
  }

  if (state.type !== "landed") return { state }

  if (event.type === "hold.settled") return { state: at(state.bottom) }

  if (event.bottom === state.bottom) return { state }

  return { state: { type: "landed", bottom: event.bottom } }
}

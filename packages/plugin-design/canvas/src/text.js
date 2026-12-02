// Characters that can carry text nobody sees: control and format characters
// (bidi overrides, zero-width and tag characters), private-use and unassigned
// code points, variation selectors. Newline and tab stay, and so do the joiner
// and emoji selector where they follow an emoji.

const HIDDEN_RE =
  /(?![\n\t])[\p{Cc}\p{Co}\p{Cn}\u2028\u2029\ufe00-\ufe0e\u{e0000}-\u{e01ef}]|(?!\u200d)\p{Cf}|(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])[\u200d\ufe0f]/gu;

export const stripHidden = (value) => String(value).replace(HIDDEN_RE, '');

/**
 * Where a JSON.parse error is, without the message: that quotes the file, which
 * may have come from anyone, and the message goes to the agent as tool output.
 */
export function jsonPlace(error) {
  const text = String(error?.message ?? '');
  const lines = /\(line (\d+) column (\d+)\)$/.exec(text);
  if (lines) return ` at line ${lines[1]} column ${lines[2]}`;
  const position = /at position (\d+)$/.exec(text);
  return position ? ` at position ${position[1]}` : '';
}

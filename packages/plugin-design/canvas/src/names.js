// Name and id grammar shared by the validator, the live server and the tools.
// Source of truth: the view-state reference (clean-room rewrite pending) — the viewer
// names artboards by encodeURIComponent(stem) + ".dc.html" and discards a
// whole record when a name does not match.

import { stripHidden } from './text.js';

export const BOARD_SUFFIX = '.dc.html';

const NAME_CHARS = "(?:[A-Za-z0-9_.!~*'()-]|%[0-9A-F]{2}){1,200}";
/** An artboard file name as the viewer writes it (percent-encoded). */
export const ENCODED_BOARD_RE = new RegExp(`^${NAME_CHARS}\\.dc\\.html$`);
/** A selected element: `<File>.dc.html#<tid>:<path>`. */
export const TARGET_RE = new RegExp(
  `^(${NAME_CHARS}\\.dc\\.html)#\\d{1,4}:\\d{1,2}(\\/\\d{1,2}){0,8}(@\\d{1,3})?$`,
);
export const PAGE_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
export const MAX_ENCODED_NAME = 220;

/** The viewer's spelling of a file name, or null when it cannot be encoded. */
export function encodeBoardName(name) {
  if (typeof name !== 'string' || !name.endsWith(BOARD_SUFFIX)) return null;
  try {
    return encodeURIComponent(name.slice(0, -BOARD_SUFFIX.length)) + BOARD_SUFFIX;
  } catch {
    return null; // a lone surrogate
  }
}

export function isEncodedBoardName(name) {
  return typeof name === 'string' && name.length <= MAX_ENCODED_NAME && ENCODED_BOARD_RE.test(name);
}

/** Why `name` cannot be an artboard file beside canvas.json, or null. */
export function boardNameProblem(name) {
  if (typeof name !== 'string' || !name.endsWith(BOARD_SUFFIX)) return 'must be a file name ending in ".dc.html"';
  if (name.length === BOARD_SUFFIX.length) return 'has no name before ".dc.html"';
  if (/[\\/]/.test(name)) return 'must be a file beside canvas.json — no "/" or "\\"';
  if (name.startsWith('.')) return 'must not start with "." (hidden files are not artboards)';
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'contains control characters';
  if (stripHidden(name) !== name) return 'contains invisible characters';
  if (!isEncodedBoardName(encodeBoardName(name) ?? '')) {
    return `is too long or unencodable for the viewer (${MAX_ENCODED_NAME} characters after percent-encoding)`;
  }
  return null;
}

export function isBoardName(name) {
  return boardNameProblem(name) === null;
}

export function isTarget(value) {
  if (typeof value !== 'string') return false;
  const m = TARGET_RE.exec(value);
  return !!m && m[1].length <= MAX_ENCODED_NAME;
}

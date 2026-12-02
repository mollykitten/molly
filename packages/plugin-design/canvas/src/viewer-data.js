// Everything the browser sends — comments, view state, render errors — is data
// that will later reach an agent with a shell. It is validated against the
// grammar here, clipped, and stripped of control characters before storage.

import { isBoardName, isEncodedBoardName, isTarget, encodeBoardName, PAGE_ID_RE } from './names.js';
import { stripHidden } from './text.js';

export const LIMITS = {
  text: 4000, label: 60, errorMessage: 300, errorsPerBoard: 20, sendIds: 100, propValues: 50, propText: 1000,
};
/** What a selected element can be (view-state.md). */
export const SELECTION_KINDS = ['text', 'image', 'shape', 'line', 'other'];
/** A comment may also be the viewer's "fix this render error" or "make these defaults". */
export const COMMENT_KINDS = [...SELECTION_KINDS, 'error', 'props'];
const VIEW_MODES = ['canvas', 'focused', 'preview'];

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** One line, no control or invisible direction characters, cut to `max`. */
export function clip(value, max) {
  const oneLine = String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ');
  return [...stripHidden(oneLine).trim()].slice(0, max).join('');
}

/** Comment text keeps its line breaks. */
function cleanText(value) {
  if (typeof value !== 'string') return { error: '"text" must be a string' };
  const text = stripHidden(value.replace(/\r\n?/g, '\n')).trim();
  if (!text) return { error: '"text" is empty' };
  if (text.length > LIMITS.text) return { error: `"text" is longer than ${LIMITS.text} characters` };
  return { text };
}

/**
 * What a quick comment carries beside its text, because the artboard wrote it
 * and it must never read as the user's words: the render error of kind "error",
 * the prop values of kind "props". Other kinds carry nothing.
 * @returns {{data: {error?: string, values?: object}} | {error: string}}
 */
export function commentData(kind, { error, values }) {
  const data = {};
  if (kind === 'error' && typeof error === 'string' && clip(error, LIMITS.errorMessage)) {
    data.error = clip(error, LIMITS.errorMessage);
  }
  if (kind !== 'props' || !isObject(values)) return { data };
  const entries = [];
  for (const [name, value] of Object.entries(values)) {
    const key = clip(name, LIMITS.label);
    const plain = typeof value === 'boolean' || Number.isFinite(value);
    if (!key || (!plain && typeof value !== 'string')) continue;
    if (!plain && value.length > LIMITS.propText) return { error: `a value of "values" is longer than ${LIMITS.propText} characters` };
    entries.push([key, plain ? value : stripHidden(value)]);
  }
  if (entries.length > LIMITS.propValues) return { error: `"values" holds more than ${LIMITS.propValues} props` };
  if (entries.length) data.values = Object.fromEntries(entries);
  return JSON.stringify(data).length > 2 * LIMITS.text ? { error: '"values" is too large' } : { data };
}

/** @returns {{comment: object} | {error: string}} */
export function sanitizeComment(body) {
  if (!isObject(body)) return { error: 'expected a JSON object' };
  const { board, target, label, kind, point } = body;
  if (!isBoardName(board)) return { error: '"board" must be an artboard file name ending in .dc.html' };
  if (target !== undefined && target !== null && target !== '') {
    if (!isTarget(target) || !target.startsWith(`${encodeBoardName(board)}#`)) {
      return { error: '"target" must be "<encoded board>#<tid>:<path>" of the same board' };
    }
  }
  if (label !== undefined && label !== null && typeof label !== 'string') return { error: '"label" must be a string' };
  if (kind !== undefined && kind !== null && !COMMENT_KINDS.includes(kind)) {
    return { error: `"kind" must be one of ${COMMENT_KINDS.join(', ')}` };
  }
  const inRange = (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e6;
  if (!isObject(point) || !inRange(point.x) || !inRange(point.y)) return { error: '"point" must be {x, y} numbers' };
  const text = cleanText(body.text);
  if (text.error) return text;
  const comment = { board };
  if (target) comment.target = target;
  if (label) comment.label = clip(label, LIMITS.label);
  comment.kind = kind || 'other';
  comment.point = { x: point.x, y: point.y };
  comment.text = text.text;
  const extra = commentData(comment.kind, body);
  if (extra.error) return extra;
  return { comment: Object.assign(comment, extra.data) };
}

/** @returns {{patch: {text?: string, status?: string}} | {error: string}} */
export function sanitizePatch(body) {
  if (!isObject(body)) return { error: 'expected a JSON object' };
  const patch = {};
  if (body.text !== undefined) {
    const text = cleanText(body.text);
    if (text.error) return text;
    patch.text = text.text;
  }
  if (body.status !== undefined) {
    if (body.status !== 'open' && body.status !== 'resolved') return { error: '"status" must be "open" or "resolved"' };
    patch.status = body.status;
  }
  if (!Object.keys(patch).length) return { error: 'nothing to change: give "text" or "status"' };
  return { patch };
}

/**
 * The view-state record of view-state.md. A name or id that does not match its
 * grammar discards the whole record; unknown keys are dropped.
 * @returns {{view: object} | {error: string}}
 */
export function sanitizeView(body) {
  if (!isObject(body)) return { error: 'expected a JSON object' };
  const bad = (field) => ({ error: `"${field}" does not match the view-state format` });
  if (!VIEW_MODES.includes(body.mode)) return bad('mode');
  const view = { mode: body.mode };

  if (body.page !== null && body.page !== undefined && !(typeof body.page === 'string' && PAGE_ID_RE.test(body.page))) {
    return bad('page');
  }
  view.page = body.page ?? null;
  if (typeof body.pageName === 'string') view.pageName = clip(body.pageName, LIMITS.label);

  const lists = [
    ['visibleArtboards', 20, isEncodedBoardName],
    ['selectedArtboards', 20, isEncodedBoardName],
    ['erroredArtboards', 10, isEncodedBoardName],
    ['selected', 20, isTarget],
  ];
  for (const [field, max, valid] of lists) {
    const value = body[field];
    if (value === undefined) continue;
    if (!Array.isArray(value) || !value.every(valid)) return bad(field);
    view[field] = field === 'selected' ? value.slice(-max) : value.slice(0, max);
  }
  if (typeof body.firstError === 'string') view.firstError = clip(body.firstError, LIMITS.label);
  view.dirty = body.dirty === true;
  if (body.shaders === true) view.shaders = true;
  if (body.selection !== undefined) {
    if (!Array.isArray(body.selection)) return bad('selection');
    view.selection = [];
    for (const item of body.selection.slice(-5)) {
      if (!isObject(item) || !isTarget(item.id) || !SELECTION_KINDS.includes(item.kind)) return bad('selection');
      const entry = { id: item.id, kind: item.kind };
      if (typeof item.label === 'string') entry.label = clip(item.label, LIMITS.label);
      view.selection.push(entry);
    }
  }
  if (Number.isInteger(body.edits) && body.edits >= 0) view.edits = body.edits;
  return { view };
}

const LEVELS = ['error', 'warn'];

/**
 * What the viewer saw while drawing a board. `level` (on an item, or on the
 * request for all of them) is optional: "warn" is advice such as a board whose
 * content overflows; the default is "error".
 * @returns {{board: string, errors: {message: string, line?: number, level?: 'warn'}[]} | {error: string}}
 */
export function sanitizeErrors(body) {
  if (!isObject(body) || !isBoardName(body.board)) return { error: '"board" must be an artboard file name' };
  if (!Array.isArray(body.errors)) return { error: '"errors" must be an array' };
  const badLevel = (level) => level !== undefined && !LEVELS.includes(level);
  const levelError = { error: '"level" must be "error" or "warn"' };
  if (badLevel(body.level)) return levelError;
  const errors = [];
  for (const item of body.errors.slice(0, LIMITS.errorsPerBoard)) {
    if (!isObject(item) || typeof item.message !== 'string') return { error: 'each error needs a "message" string' };
    if (badLevel(item.level)) return levelError;
    const entry = { message: clip(item.message, LIMITS.errorMessage) };
    if ((item.level ?? body.level) === 'warn') entry.level = 'warn';
    if (Number.isInteger(item.line) && item.line > 0 && item.line < 1e7) entry.line = item.line;
    errors.push(entry);
  }
  return { board: body.board, errors };
}

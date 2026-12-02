/*!
 * Molly Design — viewer/notes.js
 * canvas.json notes: large headings (kind "title1") and stickers (no kind).
 * They live in the world and scale with the canvas. User-drawn
 * kinds (rect, oval, pen, line, arrow, image) are not rendered by the viewer.
 */
(function (global) {
  'use strict';

  var KC = global.KC;

  var TITLE_SIZES = { s: 48, m: 72, l: 96, xl: 128, xxl: 168 };
  var STICKY_SIZES = { s: 14, m: 18, l: 24, xl: 36, xxl: 48 };
  var TONES = { gray: 1, red: 1, orange: 1, green: 1, teal: 1, blue: 1, purple: 1, pink: 1 };

  var TITLE_LINE = 1.2;
  var STICKY_PAD = 16;

  KC.noteSize = function (size, kind) {
    if (KC.num(size) && size >= 4 && size <= 2000) return size;
    var table = kind === 'title1' ? TITLE_SIZES : STICKY_SIZES;
    return table[size] || table.m;
  };

  /** A one-line heading: shrinks to fit maxW (and maxH). */
  KC.fitTitleSize = function (base, naturalWidth, maxW, maxH) {
    var size = base;
    if (KC.num(maxW) && maxW > 0 && naturalWidth > maxW) size = (base * maxW) / naturalWidth;
    if (KC.num(maxH) && maxH > 0) size = Math.min(size, maxH / TITLE_LINE);
    return Math.max(size, 4);
  };

  /** The page's notes list: only known kinds with valid fields. */
  KC.pageNotes = function (notes, page, firstPage) {
    var out = [];
    if (!KC.isObject(notes)) return out;
    Object.keys(notes).forEach(function (id) {
      var n = notes[id];
      if (!KC.isObject(n) || !KC.num(n.x) || !KC.num(n.y) || typeof n.text !== 'string') return;
      if (n.kind !== undefined && n.kind !== 'title1') return;
      if ((page !== null && (n.page || firstPage) !== page)) return;
      var title = n.kind === 'title1';
      if (!title && !(KC.num(n.w) && n.w > 0)) return;
      out.push({ id: id, title: title, note: n });
    });
    return out;
  };

  /** A note's rectangle in the world (for fit). A sticker's height is an estimate. */
  KC.noteRect = function (item, measured) {
    var n = item.note;
    if (item.title) {
      var size = measured && measured.size ? measured.size : KC.noteSize(n.size, 'title1');
      var w = measured && measured.w ? measured.w : Math.min(n.maxW || n.text.length * size * 0.55, n.text.length * size * 0.55);
      return { x: n.x, y: n.y, w: Math.max(w, 40), h: size * TITLE_LINE };
    }
    var h = measured && measured.h ? measured.h : n.w;
    return { x: n.x, y: n.y, w: n.w, h: h };
  };

  /**
   * How far a sticker may grow downward: 4/3 w is guaranteed, in an empty canvas
   * up to the nearest obstacle below it (at most 4 w), beyond that it scrolls.
   */
  KC.stickyMaxHeight = function (note, obstacles) {
    var base = (note.w * 4) / 3;
    var limit = note.w * 4;
    for (var i = 0; i < obstacles.length; i++) {
      var r = obstacles[i];
      if (r.x >= note.x + note.w || r.x + r.w <= note.x || r.y <= note.y) continue;
      limit = Math.min(limit, r.y - note.y - 16);
    }
    return Math.max(base, limit);
  };

  var measureCtx = null;
  function naturalWidth(el, text, size, weight, italic) {
    // scrollWidth is unavailable without layout (jsdom); canvas.measureText is the fallback.
    if (el.scrollWidth) return el.scrollWidth;
    try {
      if (!measureCtx) measureCtx = el.ownerDocument.createElement('canvas').getContext('2d');
      if (measureCtx) {
        measureCtx.font = (italic ? 'italic ' : '') + weight + ' ' + size + 'px system-ui, sans-serif';
        return measureCtx.measureText(text).width;
      }
    } catch (e) {
      /* without canvas, no shrinking */
    }
    return 0;
  }

  KC.renderNotes = function (world, items, obstacles) {
    var doc = world.ownerDocument;
    Array.prototype.slice.call(world.querySelectorAll('.kc-note')).forEach(function (el) {
      el.parentNode.removeChild(el);
    });
    var rects = [];
    var all = obstacles.slice();
    items.forEach(function (item) {
      var n = item.note;
      var el = doc.createElement('div');
      el.className = 'kc-note ' + (item.title ? 'kc-note-title' : 'kc-note-sticky');
      el.dataset.note = item.id;
      el.style.left = n.x + 'px';
      el.style.top = n.y + 'px';
      var size = KC.noteSize(n.size, item.title ? 'title1' : '');
      el.style.fontSize = size + 'px';
      if (n.italic === true) el.style.fontStyle = 'italic';
      el.style.fontWeight = n.bold === false ? '400' : item.title || n.bold ? '700' : '400';
      if (TONES[n.color]) el.dataset.color = n.color;
      el.textContent = n.text;
      world.appendChild(el);
      var measured = null;
      if (item.title) {
        var weight = el.style.fontWeight;
        var natural = naturalWidth(el, n.text, size, weight, n.italic === true);
        var fitted = KC.fitTitleSize(size, natural, n.maxW, n.maxH);
        el.style.fontSize = fitted + 'px';
        if (KC.num(n.maxW) && n.maxW > 0) el.style.maxWidth = n.maxW + 'px';
        measured = { size: fitted, w: natural ? (natural * fitted) / size : 0 };
      } else {
        el.style.width = n.w + 'px';
        el.dataset.fill = TONES[n.fill] ? n.fill : 'orange';
        el.style.padding = STICKY_PAD + 'px';
        el.style.maxHeight = KC.stickyMaxHeight(n, all) + 'px';
        measured = { h: el.offsetHeight || Math.min(n.w, KC.stickyMaxHeight(n, all)) };
        el.tabIndex = 0;
      }
      var r = KC.noteRect(item, measured);
      rects.push(r);
      all.push(r);
    });
    return rects;
  };
})(typeof window !== 'undefined' ? window : globalThis);

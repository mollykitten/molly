/*!
 * Molly Design — viewer/core.js
 * Pure viewer functions: camera, names and anchors (view-state.md), view-state,
 * validation of iframe messages, parsing of live events. No DOM, so it is tested as is.
 */
(function (global) {
  'use strict';

  var KC = (global.KC = global.KC || {});

  var MIN_ZOOM = 0.02;
  var MAX_ZOOM = 4;
  KC.MIN_ZOOM = MIN_ZOOM;
  KC.MAX_ZOOM = MAX_ZOOM;

  // --- small things ---------------------------------------------------------------

  function num(v) {
    return typeof v === 'number' && isFinite(v);
  }
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }
  function isObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  /** Truncation by code points (does not split surrogate pairs). */
  function truncate(value, max) {
    var s = typeof value === 'string' ? value : String(value == null ? '' : value);
    if (s.length <= max) return s;
    return Array.from(s).slice(0, max).join('');
  }
  KC.num = num;
  KC.clamp = clamp;
  KC.isObject = isObject;
  KC.truncate = truncate;

  // --- camera -----------------------------------------------------------------
  // screen = world * z + (x, y)

  function clampZoom(z) {
    return clamp(z, MIN_ZOOM, MAX_ZOOM);
  }
  KC.clampZoom = clampZoom;

  /** Zoom so that the screen point `point` stays over the same world point. */
  KC.zoomAt = function (cam, point, nextZoom) {
    var z = clampZoom(nextZoom);
    var k = z / cam.z;
    return { x: point.x - (point.x - cam.x) * k, y: point.y - (point.y - cam.y) * k, z: z };
  };

  KC.screenToWorld = function (cam, p) {
    return { x: (p.x - cam.x) / cam.z, y: (p.y - cam.y) / cam.z };
  };

  KC.rectToScreen = function (cam, r) {
    return { x: r.x * cam.z + cam.x, y: r.y * cam.z + cam.y, w: r.w * cam.z, h: r.h * cam.z };
  };

  KC.unionRects = function (rects) {
    var x1 = Infinity;
    var y1 = Infinity;
    var x2 = -Infinity;
    var y2 = -Infinity;
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i];
      if (!r) continue;
      x1 = Math.min(x1, r.x);
      y1 = Math.min(y1, r.y);
      x2 = Math.max(x2, r.x + r.w);
      y2 = Math.max(y2, r.y + r.h);
    }
    return x1 === Infinity ? null : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  };

  KC.rectsIntersect = function (a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  };

  /**
   * A camera fitting a world rectangle into the screen area `view` {x,y,w,h}
   * with padding `pad`; zoom no higher than `maxZoom` and no lower than the minimum.
   */
  KC.fitRect = function (rect, view, pad, maxZoom) {
    var availW = Math.max(view.w - pad * 2, 40);
    var availH = Math.max(view.h - pad * 2, 40);
    var z = Math.min(availW / Math.max(rect.w, 1), availH / Math.max(rect.h, 1));
    z = clampZoom(Math.min(z, maxZoom == null ? MAX_ZOOM : maxZoom));
    return {
      x: view.x + view.w / 2 - (rect.x + rect.w / 2) * z,
      y: view.y + view.h / 2 - (rect.y + rect.h / 2) * z,
      z: z,
    };
  };

  /** Cubic-bezier(p1x,p1y,p2x,p2y) solver → f(t) for rAF camera animations. */
  KC.cubicBezier = function (p1x, p1y, p2x, p2y) {
    function sample(a1, a2, u) {
      var c = 3 * a1;
      var b = 3 * (a2 - a1) - c;
      var a = 1 - c - b;
      return ((a * u + b) * u + c) * u;
    }
    return function (t) {
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      var lo = 0;
      var hi = 1;
      var u = t;
      for (var i = 0; i < 24; i++) {
        var x = sample(p1x, p2x, u);
        if (Math.abs(x - t) < 1e-5) break;
        if (x < t) lo = u;
        else hi = u;
        u = (lo + hi) / 2;
      }
      return sample(p1y, p2y, u);
    };
  };

  /**
   * Camera interpolation: zoom geometrically, the center of the visible world point linearly,
   * so the path does not "drift away" with a big scale difference.
   */
  KC.lerpCamera = function (a, b, t, view) {
    if (t >= 1) return { x: b.x, y: b.y, z: b.z };
    var cx = view.x + view.w / 2;
    var cy = view.y + view.h / 2;
    var wa = KC.screenToWorld(a, { x: cx, y: cy });
    var wb = KC.screenToWorld(b, { x: cx, y: cy });
    var z = a.z * Math.pow(b.z / a.z, t);
    var wx = wa.x + (wb.x - wa.x) * t;
    var wy = wa.y + (wb.y - wa.y) * t;
    return { x: cx - wx * z, y: cy - wy * z, z: z };
  };

  /**
   * Frame on the path from `from` to `to` ({rect: rectangle on screen, z}) at fraction
   * `k`: camera and frame size for a board with top-left corner `origin` in the world.
   * The rectangle and zoom go linearly: the path is straight, the size does not overshoot the target, and
   * with equal size at both ends the frame does not change it at all (no relayout).
   */
  KC.morphFrame = function (from, to, k, origin) {
    var mix = function (a, b) { return a + (b - a) * k; };
    var z = mix(from.z, to.z);
    return {
      camera: { x: mix(from.rect.x, to.rect.x) - origin.x * z, y: mix(from.rect.y, to.rect.y) - origin.y * z, z: z },
      size: { w: mix(from.rect.w, to.rect.w) / z, h: mix(from.rect.h, to.rect.h) / z },
    };
  };

  /** Wheel deltaX/deltaY in pixels (line/page modes are converted). */
  KC.wheelDelta = function (e) {
    var k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    return { dx: (e.deltaX || 0) * k, dy: (e.deltaY || 0) * k };
  };

  /** Zoom multiplier for Ctrl/Cmd+wheel and trackpad pinch. */
  KC.wheelZoomFactor = function (dy) {
    return Math.exp(-clamp(dy, -30, 30) * 0.01);
  };

  // --- names and anchors --------------------------------------------------------

  var SUFFIX = '.dc.html';
  var NAME_RE = /^(?:[A-Za-z0-9_.!~*'()-]|%[0-9A-F]{2}){1,200}\.dc\.html$/;
  var TARGET_RE =
    /^((?:[A-Za-z0-9_.!~*'()-]|%[0-9A-F]{2}){1,200}\.dc\.html)#(\d{1,4}):(\d{1,2}(?:\/\d{1,2}){0,8})(?:@(\d{1,3}))?$/;
  var PATH_RE = /^\d{1,2}(?:\/\d{1,2}){0,8}$/;

  KC.boardTitle = function (key, entry) {
    if (entry && typeof entry.title === 'string' && entry.title) return entry.title;
    return key.slice(-SUFFIX.length) === SUFFIX ? key.slice(0, -SUFFIX.length) : key;
  };

  /** File name for view-state: encodeURIComponent of the part before .dc.html, or null. */
  KC.encodeBoardName = function (key) {
    if (typeof key !== 'string' || key.slice(-SUFFIX.length) !== SUFFIX) return null;
    var stem;
    try {
      stem = encodeURIComponent(key.slice(0, -SUFFIX.length));
    } catch (e) {
      return null;
    }
    var out = stem + SUFFIX;
    return out.length <= 220 && NAME_RE.test(out) ? out : null;
  };

  /** `<File>.dc.html#<tid>:<path>` or null if the grammar cannot express the element. */
  KC.formatTarget = function (key, tid, path) {
    var name = KC.encodeBoardName(key);
    if (!name || !Number.isInteger(tid) || typeof path !== 'string') return null;
    var out = name + '#' + tid + ':' + path;
    return TARGET_RE.test(out) ? out : null;
  };

  KC.parseTarget = function (str) {
    if (typeof str !== 'string' || str.length > 260) return null;
    var m = TARGET_RE.exec(str);
    if (!m) return null;
    return { name: m[1], tid: Number(m[2]), path: m[3] };
  };

  KC.isPath = function (path) {
    return typeof path === 'string' && PATH_RE.test(path);
  };

  // --- view-state (view-state.md) ---------------------------------------------

  var LIST_CHARS = 1200;

  function names(keys, max) {
    var out = [];
    var chars = 0;
    for (var i = 0; i < keys.length && out.length < max; i++) {
      var n = KC.encodeBoardName(keys[i]);
      if (!n) continue;
      chars += n.length;
      if (chars > LIST_CHARS) break;
      out.push(n);
    }
    return out;
  }

  /**
   * input: { mode, pages, page, visible: [key], selectedBoards: [key],
   *          elements: [{board, tid, path, kind, label}] (the last is the freshest),
   *          errored: [{board, message}] }
   */
  KC.buildViewState = function (input) {
    var focused = input.mode === 'focused';
    var pages = Array.isArray(input.pages) ? input.pages : [];
    var page = null;
    var pageName;
    for (var i = 0; i < pages.length; i++) {
      if (pages[i] && pages[i].id === input.page) {
        page = pages[i].id;
        pageName = truncate(pages[i].name || pages[i].id, 60);
      }
    }
    if (page !== null && !/^[A-Za-z0-9_-]{1,40}$/.test(page)) {
      page = null;
      pageName = undefined;
    }

    var elements = focused ? [] : input.elements || [];
    var selected = [];
    var selection = [];
    for (var j = 0; j < elements.length; j++) {
      var el = elements[j];
      var id = KC.formatTarget(el.board, el.tid, el.path);
      if (!id) continue;
      selected.push(id);
      var item = { id: id, kind: el.kind || 'other' };
      if (el.label) item.label = truncate(el.label, 60);
      selection.push(item);
    }
    selected = selected.slice(-20);
    selection = selection.slice(-5);

    var boards = [];
    if (!focused) {
      var seen = {};
      (input.selectedBoards || []).concat((input.elements || []).map(function (e) { return e.board; }))
        .forEach(function (k) {
          if (!seen[k]) {
            seen[k] = true;
            boards.push(k);
          }
        });
    }

    var state = {
      mode: focused ? 'focused' : 'canvas',
      page: page,
      visibleArtboards: names(input.visible || [], 20),
      selectedArtboards: names(boards, 20),
      dirty: false,
      selected: selected,
      selection: selection,
    };
    if (pageName !== undefined) state.pageName = pageName;
    var errored = input.errored || [];
    if (errored.length) {
      var list = names(errored.map(function (e) { return e.board; }), 10);
      if (list.length) {
        state.erroredArtboards = list;
        state.firstError = truncate(errored[0].message, 60);
      }
    }
    return state;
  };

  // --- messages from the iframe (untrusted data) ------------------------------

  var KINDS = { text: 1, image: 1, shape: 1, line: 1, other: 1 };

  function rect(r) {
    if (!isObject(r) || !num(r.x) || !num(r.y) || !num(r.w) || !num(r.h)) return null;
    var L = 1e6;
    return { x: clamp(r.x, -L, L), y: clamp(r.y, -L, L), w: clamp(r.w, 0, L), h: clamp(r.h, 0, L) };
  }

  function element(d) {
    if (!isObject(d) || !Number.isInteger(d.tid) || d.tid < 0 || d.tid > 9999) return null;
    if (typeof d.path !== 'string' || d.path.length > 200 || !/^\d+(?:\/\d+)*$/.test(d.path)) return null;
    var r = rect(d.rect);
    if (!r) return null;
    var out = { tid: d.tid, path: d.path, kind: KINDS[d.kind] === 1 ? d.kind : 'other', rect: r };
    if (typeof d.label === 'string' && d.label) out.label = truncate(d.label, 60);
    if (tagName(d.tag)) out.tag = d.tag;
    out.crumbs = crumbs(d.crumbs);
    var style = textStyle(d.style);
    if (style) out.style = style;
    return out;
  }

  function tagName(v) {
    return typeof v === 'string' && /^[a-z][a-z0-9-]{0,23}$/.test(v);
  }

  function crumbs(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    for (var i = Math.max(0, list.length - 12); i < list.length; i++) {
      var c = list[i];
      if (!isObject(c) || !Number.isInteger(c.tid) || c.tid < 0 || c.tid > 9999 || !tagName(c.tag)) continue;
      if (typeof c.path !== 'string' || c.path.length > 200 || !/^\d+(?:\/\d+)*$/.test(c.path)) continue;
      out.push({ tid: c.tid, path: c.path, tag: c.tag });
    }
    return out;
  }

  /** Computed font of the element: strings only, shown as text. */
  function textStyle(s) {
    if (!isObject(s)) return null;
    var out = {};
    if (typeof s.fontFamily === 'string') out.fontFamily = truncate(s.fontFamily, 200);
    if (typeof s.fontSize === 'string' && /^\d{1,4}(?:\.\d{1,6})?px$/.test(s.fontSize)) out.fontSize = s.fontSize;
    if (typeof s.fontWeight === 'string' && /^(?:\d{1,4}|normal|bold)$/.test(s.fontWeight)) out.fontWeight = s.fontWeight;
    return out.fontFamily || out.fontSize ? out : null;
  }

  // A color from the frame goes into the host's style: only color functions and hex pass,
  // no url() and other values capable of loading anything.
  var COLOR_RE = /^(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?|hwb|oklab|oklch|lab|lch|color)\([a-z0-9.,%\s\/+-]{0,80}\))$/i;
  KC.isColor = function (v) {
    return typeof v === 'string' && COLOR_RE.test(v);
  };

  /** A value that can be given to the host's style: a color, including a named one. */
  KC.isPaint = function (v) {
    if (KC.isColor(v)) return true;
    var css = global.CSS;
    return typeof v === 'string' && /^[a-z]{3,24}$/i.test(v) && !!(css && css.supports && css.supports('color', v));
  };

  /** 'Cormorant Garamond · 64px · 600' from the computed style. */
  KC.styleLine = function (style) {
    if (!style) return '';
    var family = String(style.fontFamily || '').split(',')[0].replace(/["']/g, '').trim();
    var weight = style.fontWeight === 'normal' ? '400' : style.fontWeight === 'bold' ? '700' : style.fontWeight;
    var size = style.fontSize ? String(Math.round(parseFloat(style.fontSize) * 10) / 10) + 'px' : '';
    return [family, size, weight].filter(Boolean).join(' · ');
  };

  function point(p) {
    return isObject(p) && num(p.x) && num(p.y) ? { x: clamp(p.x, -1e6, 1e6), y: clamp(p.y, -1e6, 1e6) } : null;
  }

  function seqOf(d) {
    return Number.isInteger(d.seq) ? d.seq : null;
  }

  /**
   * Validates an iframe → host message. `nonce` is a one-time secret of the current
   * mount: a page the artboard may have navigated to does not know it.
   * Returns a normalized copy or null.
   */
  KC.parseFrameMessage = function (data, nonce) {
    if (!isObject(data) || data.nonce !== nonce || typeof data.type !== 'string') return null;
    var type = data.type;
    if (type === 'kc:ready') return { type: type, mounted: data.mounted !== false };
    if (type === 'kc:error') {
      var warn = data.level === 'warn';
      var out = { type: type };
      if (warn) {
        // the warning carries the frame window size: width, and for check, height
        var check = data.check;
        if (check !== undefined && check !== 'height' && check !== 'bar') return null;
        var side = check === undefined ? 'width' : 'height';
        var size = data[side];
        if (!(num(size) && size > 0 && size <= 1e6)) return null;
        out.level = 'warn';
        if (check !== undefined) out.check = check;
        out[side] = size;
        if (data.cleared === true) {
          out.cleared = true;
          return out;
        }
      }
      if (typeof data.message !== 'string' || !data.message) return null;
      out.message = truncate(data.message, 300);
      if (Number.isInteger(data.line) && data.line >= 0 && data.line < 1e7) out.line = data.line;
      return out;
    }
    if (type === 'kc:select') {
      var sel = element(data);
      if (!sel) return null;
      sel.type = type;
      sel.seq = seqOf(data);
      sel.additive = data.additive === true;
      sel.point = point(data.point);
      return sel;
    }
    if (type === 'kc:miss') return { type: type, seq: seqOf(data), point: point(data.point) };
    if (type === 'kc:escape') return { type: type };
    if (type === 'kc:size') {
      if (!num(data.h) || data.h < 0) return null;
      var size = { type: type, h: Math.min(data.h, 1e6) };
      if (KC.isColor(data.bg)) size.bg = data.bg;
      return size;
    }
    if (type === 'kc:rects') {
      if (!Array.isArray(data.items)) return null;
      var items = [];
      for (var i = 0; i < Math.min(data.items.length, 200); i++) {
        var it = data.items[i];
        if (!isObject(it) || !Number.isInteger(it.tid) || !Array.isArray(it.rects)) continue;
        var rects = [];
        for (var j = 0; j < Math.min(it.rects.length, 50); j++) {
          var rr = rect(it.rects[j]);
          if (rr) rects.push(rr);
        }
        var item = { tid: it.tid, path: typeof it.path === 'string' ? truncate(it.path, 200) : '', rects: rects };
        if (Number.isInteger(it.at) && it.at >= 0 && it.at <= 9999) item.at = it.at;
        if (typeof it.atPath === 'string' && it.atPath.length <= 200 && /^\d+(?:\/\d+)*$/.test(it.atPath)) item.atPath = it.atPath;
        if (it.lost === true) item.lost = true;
        items.push(item);
      }
      var sc = isObject(data.scroll) && num(data.scroll.x) && num(data.scroll.y)
        ? { x: data.scroll.x, y: data.scroll.y }
        : { x: 0, y: 0 };
      return { type: type, items: items, scroll: sc };
    }
    if (type === 'kc:navigate') {
      return typeof data.href === 'string' && data.href && data.href.length <= 2000
        ? { type: type, href: data.href }
        : null;
    }
    if (type === 'kc:key') {
      if (typeof data.key !== 'string' || data.key.length > 20) return null;
      return {
        type: type,
        key: data.key,
        code: typeof data.code === 'string' ? truncate(data.code, 20) : '',
        shiftKey: data.shiftKey === true,
      };
    }
    return null;
  };

  // --- live-live events (SSE) ------------------------------------------------------

  var FILE_KINDS = { board: 1, index: 1, tokens: 1, asset: 1 };

  /** SSE event → {type, ...} or null. `data` is the string from event.data. */
  KC.parseLiveEvent = function (type, data) {
    if (type === 'ping' || type === 'comments') return { type: type };
    var body;
    try {
      body = JSON.parse(data);
    } catch (e) {
      return null;
    }
    if (!isObject(body)) return null;
    if (type === 'hello') return num(body.version) ? { type: type, version: body.version } : null;
    if (type === 'file') {
      if (typeof body.path !== 'string' || !body.path || FILE_KINDS[body.kind] !== 1) return null;
      return { type: type, path: body.path, kind: body.kind, deleted: body.deleted === true };
    }
    return null;
  };

  // --- address bar ---------------------------------------------------------

  /**
   * '#artboard-<enc>' (focus) or '#play-<enc>' (Play) → {view, key}; otherwise null.
   * Broken percent-encoding does not throw.
   */
  KC.parseHash = function (hash) {
    var m = /^#(artboard|play)-(.+)$/.exec(hash || '');
    if (!m) return null;
    try {
      return { view: m[1] === 'play' ? 'play' : 'focused', key: decodeURIComponent(m[2]) };
    } catch (e) {
      return null;
    }
  };

  /** '#artboard-<enc>' → file name or null. */
  KC.boardFromHash = function (hash) {
    var at = KC.parseHash(hash);
    return at && at.view === 'focused' ? at.key : null;
  };

  /**
   * Where a link from artboard `from` leads: {external, host} for http(s), {board}
   * for a path (relative to the artboard file, a leading '/' is the canvas root) or null.
   */
  KC.resolveLink = function (from, href) {
    if (/^https?:\/\//i.test(href)) {
      try {
        return { external: href, host: new URL(href).host };
      } catch (e) {
        return null;
      }
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
    var clean = href.split('#')[0].split('?')[0];
    try {
      clean = decodeURIComponent(clean);
    } catch (e) {
      /* leave as is */
    }
    var parts = clean.charAt(0) === '/' ? [] : from.split('/').slice(0, -1);
    clean.split('/').forEach(function (seg) {
      if (seg === '..') parts.pop();
      else if (seg && seg !== '.') parts.push(seg);
    });
    return { board: parts.join('/') };
  };
})(typeof window !== 'undefined' ? window : globalThis);

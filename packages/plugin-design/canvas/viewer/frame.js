/*!
 * Molly Design — viewer/frame.js
 * Bridge inside the artboard iframe (opaque origin: sandbox="allow-scripts"). Mounts
 * the artboard with the runtime and talks to the host only via postMessage.
 *
 * Host → iframe: kc:init {nonce} (first, once), kc:props {values},
 *   kc:mode {mode}, kc:highlight {tid|null},
 *   kc:hit {x, y, seq, intent: "select"|"hover", additive?}, kc:watch {targets},
 *   kc:pick {seq, tid?, path?, label?, near?} | {seq, tid?, path?, step: 1|-1}.
 * Iframe → host: kc:hello (first, without a nonce: a request for it); everything else
 * always with a nonce: kc:ready, kc:error {message, line?} or
 *   {level: "warn", message | cleared, width} — width overflow;
 *   {level: "warn", check: "height" | "bar", message | cleared, height},
 *   kc:select, kc:size {h, bg},
 *   kc:miss {seq}, kc:rects {items, scroll}, kc:navigate {href}, kc:key {key},
 *   kc:escape — only in mode "play": an Esc the artboard did not handle itself
 *   (other keys in Play are not forwarded to the host).
 */
(function () {
  'use strict';

  var cfg = window.__KC_FRAME__ || {};
  try {
    delete window.__KC_FRAME__;
  } catch (e) {
    /* the config is not a secret, removal is hygiene */
  }
  var host = window.parent;
  var doc = document;

  // The artboard code lives in the same window. Everything the nonce passes through is taken before
  // it: swapped prototypes will see neither kc:init nor outgoing messages.
  var bound = Function.prototype.call.bind(Function.prototype.bind);
  var call = Function.prototype.call;
  var getter = function (proto, name) {
    return bound(call, Object.getOwnPropertyDescriptor(proto, name).get);
  };
  var eventData = getter(window.MessageEvent.prototype, 'data');
  var eventSource = getter(window.MessageEvent.prototype, 'source');
  var stopEvent = bound(call, window.Event.prototype.stopImmediatePropagation);
  var hasOwn = bound(call, Object.prototype.hasOwnProperty);
  var define = Object.defineProperty;
  var post = bound(host.postMessage, host);
  var nonce = null;
  var queue = [];

  // document.open() (and write after load) erases the window's listeners, including
  // this bridge: the next kc:init would reach the artboard.
  ['open', 'write', 'writeln'].forEach(function (name) {
    var stub = name === 'open' ? function () { return this; } : function () {};
    [window.Document, window.HTMLDocument].forEach(function (Ctor) {
      if (Ctor) define(Ctor.prototype, name, { configurable: false, writable: false, value: stub });
    });
  });
  var handle = null;
  var mode = cfg.mode || 'canvas';
  var watched = [];
  var lastRects = '';
  var lastSize = '';
  var ui = null;
  var hoverTarget = null;
  var highlightTid = null;
  var errorCount = 0;
  var overflow = { timer: 0, width: { px: 0, size: 0 }, height: { px: 0, size: 0 }, bar: { px: 0, size: 0 } };

  /** The object with the nonce is created here and goes out at once: prototype setters do not see it. */
  function deliver(type, payload) {
    var msg = { type: type, nonce: nonce };
    for (var k in payload) {
      if (hasOwn(payload, k)) define(msg, k, { enumerable: true, value: payload[k] });
    }
    post(msg, '*');
  }

  function send(type, payload) {
    if (nonce !== null) {
      deliver(type, payload);
      return;
    }
    // Before kc:init messages wait. For states (height, rectangles, overflow)
    // only the last matters: the host will not ask again. The limit guards against an error loop.
    var state = type === 'kc:size' || type === 'kc:rects' || !!(payload && payload.level === 'warn');
    // each overflow kind has its own state
    var slot = type + ((payload && payload.check) || '');
    var at = 0;
    while (at < queue.length && !(state && queue[at].state && queue[at].slot === slot)) at++;
    if (at < 50) queue[at] = { type: type, payload: payload, state: state, slot: slot };
  }

  // The first window listener, in the capture phase: kc:init does not reach the artboard.
  window.addEventListener('message', function (e) {
    // isTrusted: an event created by the artboard script with source = parent does not count
    if (!e.isTrusted || eventSource(e) !== host) return;
    var m = eventData(e);
    if (!m || m.type !== 'kc:init') return;
    stopEvent(e);
    if (nonce !== null || typeof m.nonce !== 'string' || !m.nonce) return;
    nonce = m.nonce;
    for (var i = 0; i < queue.length; i++) deliver(queue[i].type, queue[i].payload);
    queue = [];
  }, true);

  // The listener is already in place and the artboard has not run yet: ask for the nonce at once,
  // without waiting for load (a slow font or image would delay it).
  post({ type: 'kc:hello' }, '*');

  function reportError(message, line) {
    if (errorCount >= 10) return;
    errorCount++;
    var payload = { message: String(message || 'Unknown error').slice(0, 300) };
    if (typeof line === 'number') payload.line = line;
    send('kc:error', payload);
  }

  // WebRTC sends packets past the CSP. It can be bypassed (nested srcdoc), but not
  // with one line: the remaining risk is described in spec §2.
  ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel'].forEach(function (name) {
    delete window[name];
  });

  // Opaque origin: accessing storage throws SecurityError. The artboard is fine with
  // in-memory storage for the lifetime of the frame.
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try {
      window[name].getItem('kc');
    } catch (e) {
      var mem = Object.create(null);
      try {
        Object.defineProperty(window, name, {
          configurable: true,
          value: {
            getItem: function (k) { return k in mem ? mem[k] : null; },
            setItem: function (k, v) { mem[k] = String(v); },
            removeItem: function (k) { delete mem[k]; },
            clear: function () { mem = Object.create(null); },
            key: function (i) { return Object.keys(mem)[i] || null; },
            get length() { return Object.keys(mem).length; },
          },
        });
      } catch (err) {
        /* leave as is */
      }
    }
  });

  window.addEventListener('error', function (e) {
    if (e.message) reportError(e.message);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    reportError(r && r.message ? r.message : String(r));
  });

  // --- template nodes -------------------------------------------------------------

  function nodesFor(tid) {
    return Array.prototype.slice.call(doc.querySelectorAll('[data-kc-tid="' + tid + '"]'), 0, 50);
  }

  function docRect(el) {
    var r = el.getBoundingClientRect();
    return { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height };
  }

  /** The template element under the point: the nearest ancestor with a stamp; dc-import as a whole. */
  function stamped(node) {
    if (!node || node.nodeType !== 1) node = node && node.parentElement;
    if (!node || !node.closest) return null;
    var imported = node.closest('dc-import[data-kc-tid]');
    if (imported) return imported;
    return node.closest('[data-kc-tid]');
  }

  // Template wrappers that are not visible on the sheet: they are absent from breadcrumbs and traversal.
  var INVISIBLE = { helmet: 1, 'sc-if': 1, 'sc-for': 1, style: 1, link: 1, meta: 1, script: 1, title: 1 };

  function crumbsOf(el) {
    var out = [];
    for (var up = el.parentElement; up && out.length < 12; up = up.parentElement) {
      var tag = up.tagName.toLowerCase();
      if (tag === 'x-dc') break;
      if (!up.hasAttribute('data-kc-tid') || INVISIBLE[tag]) continue;
      out.unshift({ tid: Number(up.getAttribute('data-kc-tid')), path: up.getAttribute('data-kc-path') || '', tag: tag });
    }
    return out;
  }

  function describe(el) {
    var tid = Number(el.getAttribute('data-kc-tid'));
    var info = handle && handle.templateInfo ? handle.templateInfo[tid] : null;
    var out = {
      tid: tid,
      path: el.getAttribute('data-kc-path') || '',
      kind: info ? info.kind : 'other',
      rect: docRect(el),
      tag: el.tagName.toLowerCase(),
      crumbs: crumbsOf(el),
    };
    if (info && info.label) out.label = info.label;
    if (window.getComputedStyle) {
      var css = window.getComputedStyle(el);
      out.style = { fontFamily: css.fontFamily, fontSize: css.fontSize, fontWeight: css.fontWeight };
    }
    return out;
  }

  /** Visible template nodes in document order, for keyboard selection. */
  function walkable() {
    return Array.prototype.filter.call(doc.querySelectorAll('x-dc [data-kc-tid]'), function (el) {
      if (INVISIBLE[el.tagName.toLowerCase()]) return false;
      var r = el.getBoundingClientRect();
      // Without layout (jsdom) all sizes are zero: then take everything.
      return (r.width > 0 && r.height > 0) || !doc.body.getBoundingClientRect().width;
    });
  }

  function nearest(list, point) {
    if (!point || list.length < 2) return list[0] || null;
    var best = list[0];
    var dist = Infinity;
    list.forEach(function (el) {
      var r = docRect(el);
      var dx = Math.max(r.x - point.x, 0, point.x - (r.x + r.w));
      var dy = Math.max(r.y - point.y, 0, point.y - (r.y + r.h));
      if (dx * dx + dy * dy < dist) {
        dist = dx * dx + dy * dy;
        best = el;
      }
    });
    return best;
  }

  /** Select by anchor (breadcrumbs, comment) or by a step from it (keyboard). */
  function pickBy(m) {
    var seq = Number.isInteger(m.seq) ? m.seq : null;
    var target = null;
    if (m.step === 1 || m.step === -1) {
      var list = walkable();
      var at = -1;
      for (var i = 0; i < list.length; i++) {
        if (Number(list[i].getAttribute('data-kc-tid')) === m.tid) {
          at = i;
          break;
        }
      }
      var next = at === -1 ? (m.step === 1 ? 0 : list.length - 1) : (at + m.step + list.length) % list.length;
      target = list[next] || null;
    } else if (Number.isInteger(m.tid) && typeof m.path === 'string') {
      var tid = anchorTid(m);
      if (tid !== null) target = nearest(nodesFor(tid), m.near);
    }
    if (!target) {
      send('kc:miss', { seq: seq });
      return;
    }
    var out = describe(target);
    out.seq = seq;
    send('kc:select', out);
  }

  /** Sheet background for the sidebar swatch: the first opaque one at the artboard root. */
  function sheetBackground() {
    if (!window.getComputedStyle) return '';
    var root = doc.querySelector('x-dc > :not(helmet)');
    var list = [root, doc.body, doc.documentElement];
    for (var i = 0; i < list.length; i++) {
      if (!list[i]) continue;
      var color = window.getComputedStyle(list[i]).backgroundColor;
      if (color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') return color;
    }
    return 'rgb(255, 255, 255)';
  }

  // --- highlight ----------------------------------------------------------------

  function layer() {
    if (ui && ui.isConnected) return ui;
    ui = doc.createElement('div');
    ui.setAttribute('data-kc-ui', '');
    ui.style.cssText =
      'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:block;';
    doc.documentElement.appendChild(ui);
    return ui;
  }

  function drawHighlight() {
    if (highlightTid === null && !hoverTarget) {
      if (ui) ui.textContent = '';
      return;
    }
    var l = layer();
    l.textContent = '';
    var list = hoverTarget ? [hoverTarget] : nodesFor(highlightTid);
    list.forEach(function (el) {
      var r = el.getBoundingClientRect();
      var box = doc.createElement('div');
      // pointer-events on the frame itself: all:initial would give it back auto, and it
      // would intercept elementFromPoint from the highlighted element.
      box.style.cssText =
        'all:initial;pointer-events:none;position:fixed;box-sizing:border-box;border:2px solid #1264d6;border-radius:3px;' +
        'background:rgba(18,100,214,.08);box-shadow:0 0 0 1px rgba(255,255,255,.85);' +
        'left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;';
      l.appendChild(box);
    });
  }

  // --- geometry for pins ------------------------------------------------------

  /**
   * tid of the template node for an anchor. Numbers are positional: after an insertion into the template
   * the same tid may go to a neighbor, so the label is checked, and on a mismatch
   * the node is searched by it (only if there is exactly one). null means the anchor is lost.
   */
  function anchorTid(t) {
    var info = (handle && handle.templateInfo) || [];
    var here = info[t.tid];
    if (here && here.path === t.path && (!t.label || here.label === t.label)) return t.tid;
    if (!t.label) return null;
    var same = info.filter(function (i) { return i && i.label === t.label; });
    return same.length === 1 ? same[0].tid : null;
  }

  function sendRects(force) {
    var items = watched.map(function (t) {
      var tid = anchorTid(t);
      var item = { tid: t.tid, path: t.path, rects: tid === null ? [] : nodesFor(tid).map(docRect) };
      if (tid === null) item.lost = true;
      else if (tid !== t.tid || handle.templateInfo[tid].path !== t.path) {
        item.at = tid;
        item.atPath = handle.templateInfo[tid].path;
      }
      return item;
    });
    var scroll = { x: window.scrollX, y: window.scrollY };
    var sig = JSON.stringify([items, scroll]);
    if (!force && sig === lastRects) return;
    lastRects = sig;
    send('kc:rects', { items: items, scroll: scroll });
  }

  function sendSize() {
    var h = doc.documentElement ? doc.documentElement.scrollHeight : 0;
    var bg = sheetBackground();
    var sig = h + '|' + bg;
    if (sig === lastSize) return;
    lastSize = sig;
    send('kc:size', { h: h, bg: bg });
  }

  var MAX_NODES = 3000;
  // Bottom bar: pinned to the bottom, low, half-width or wider, and it is navigation
  // (nav, role, two links or buttons), not a poster caption.
  var BAR = { minH: 24, maxH: 140, edge: 48 };

  function bottomBars(height, width, styleOf) {
    var all = doc.querySelectorAll('x-dc *');
    var out = [];
    // From the end: the bar is usually last, and the node limit must not cut it off.
    for (var i = all.length - 1; i >= 0 && all.length - i <= MAX_NODES && out.length < 3; i--) {
      var el = all[i];
      var r = el.getBoundingClientRect();
      if (r.height < BAR.minH || r.height > BAR.maxH || r.width < width / 2) continue;
      if (r.bottom > height + 2 || r.bottom < height - BAR.edge) continue;
      var position = styleOf(el).position;
      if (position !== 'absolute' && position !== 'fixed') continue;
      var role = el.getAttribute('role');
      if (el.tagName.toLowerCase() !== 'nav' && role !== 'navigation' && role !== 'tablist' &&
        el.querySelectorAll('a[href], button').length < 2) continue;
      out.push({ el: el, top: r.top, left: r.left, right: r.right, midX: r.left + r.width / 2, midY: r.top + r.height / 2 });
    }
    return out;
  }

  /**
   * An absolute/fixed full-screen layer under the bar is content. A small one
   * or one drawn over the bar (a curtain, a pop-up button) is an overlay.
   */
  function contentLayer(el, bar, height) {
    if (el.getBoundingClientRect().height < height * 0.6) return false;
    var hit = doc.elementFromPoint ? doc.elementFromPoint(bar.midX, bar.midY) : null;
    return !hit || !el.contains(hit);
  }

  /**
   * The window height this text reaches after scrolling everything that
   * scrolls, and accounting for what clips ancestors. null means an overlay
   * or a hidden node.
   */
  function reach(node, bar, bottom, height, styleOf) {
    var root = doc.documentElement;
    for (var el = node; el && el !== doc.body && el !== root && el.nodeType === 1; el = el.parentElement) {
      var css = styleOf(el);
      // ancestors of the bar itself are a common background: they cannot be an overlay
      if (!el.contains(bar.el)) {
        if (css.visibility === 'hidden' || css.display === 'none' || css.opacity === '0') return null;
        if ((css.position === 'absolute' || css.position === 'fixed') && !contentLayer(el, bar, height)) return null;
      }
      var y = css.overflowY;
      if (y && y !== 'visible') {
        if (y === 'auto' || y === 'scroll') bottom -= Math.max(0, el.scrollHeight - el.clientHeight - el.scrollTop);
        bottom = Math.min(bottom, el.getBoundingClientRect().bottom);
      }
    }
    // the page itself scrolls
    return bottom - Math.max(0, root.scrollHeight - height - (window.scrollY || 0));
  }

  /** How many pixels of text go under the bottom bar and are not reachable by scrolling. */
  function underBar(height, width) {
    var range = doc.createRange ? doc.createRange() : null;
    var root = doc.querySelector('x-dc');
    if (!range || !range.getClientRects || !root || !window.getComputedStyle) return 0;
    var styles = new Map(); // per pass: neighboring rows share ancestors
    var styleOf = function (el) {
      var css = styles.get(el);
      if (!css) styles.set(el, (css = window.getComputedStyle(el)));
      return css;
    };
    var worst = 0;
    bottomBars(height, width, styleOf).forEach(function (bar) {
      var walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */);
      var seen = 0;
      for (var text = walker.nextNode(); text && seen < MAX_NODES; text = walker.nextNode()) {
        var parent = text.parentElement;
        if (!parent || bar.el.contains(text) || !/\S/.test(text.nodeValue)) continue;
        if (/^(script|style)$/i.test(parent.tagName)) continue;
        seen++;
        range.selectNodeContents(text);
        var rects = range.getClientRects();
        for (var i = 0; i < rects.length; i++) {
          var r = rects[i];
          if (r.right <= bar.left || r.left >= bar.right || r.bottom - bar.top <= worst) continue;
          var low = reach(parent, bar, r.bottom, height, styleOf);
          if (low !== null) worst = Math.max(worst, low - bar.top);
        }
      }
    });
    return Math.round(worst);
  }

  /** Reports a change of one overflow kind. */
  function report(check, px, size, message) {
    var last = overflow[check];
    if (px === last.px && (px === 0 || size === last.size)) return;
    last.px = px;
    last.size = size;
    var payload = { level: 'warn' };
    if (check !== 'width') payload.check = check;
    if (px) payload.message = message + px + 'px';
    else payload.cleared = true;
    payload[check === 'width' ? 'width' : 'height'] = size;
    send('kc:error', payload);
  }

  /**
   * Content wider or taller than the board, rows under the bottom bar: warnings, not
   * errors: their own channel, outside the error limit. The host checks the window size against the board (in
   * focus the frame is stretched) and drops the height for pages with expand "fill".
   */
  function checkOverflow() {
    overflow.timer = 0;
    var width = window.innerWidth;
    var height = window.innerHeight;
    var root = doc.documentElement;
    if (!root) return;
    // A rounding pixel does not count as overflow.
    var beyond = function (px) { return px < 2 ? 0 : Math.round(px); };
    if (width) report('width', beyond(root.scrollWidth - width), width, 'content overflows board width by ');
    if (!height) return;
    report('height', beyond(root.scrollHeight - height), height, 'content overflows board height by ');
    var hidden = width ? underBar(height, width) : 0;
    report('bar', hidden < 4 ? 0 : hidden, height, 'content is hidden under the bottom bar by ');
  }

  /** At most once per 400 ms: animation must not flood the host with messages. */
  function scheduleOverflow() {
    if (!overflow.timer) overflow.timer = setTimeout(checkOverflow, 400);
  }

  var scheduled = false;
  function layoutChanged() {
    if (scheduled) return;
    scheduled = true;
    var run = function () {
      scheduled = false;
      // The host needs scroll even without anchors: dots and frames are positioned by it.
      sendRects(false);
      sendSize();
      drawHighlight();
      scheduleOverflow();
    };
    if (window.requestAnimationFrame) window.requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  function observe() {
    window.addEventListener('scroll', layoutChanged, true);
    window.addEventListener('resize', layoutChanged);
    doc.addEventListener('load', layoutChanged, true);
    if (window.ResizeObserver && doc.body) new window.ResizeObserver(layoutChanged).observe(doc.body);
    if (window.MutationObserver && doc.body) {
      new window.MutationObserver(layoutChanged).observe(doc.body, {
        childList: true, subtree: true, attributes: true, characterData: true,
      });
    }
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(layoutChanged);
  }

  // --- input -----------------------------------------------------------------------

  function pick(x, y, seq, additive) {
    var el = typeof doc.elementFromPoint === 'function' ? stamped(doc.elementFromPoint(x, y)) : null;
    if (!el) {
      send('kc:miss', { seq: seq });
      return;
    }
    var out = describe(el);
    out.seq = seq;
    if (additive) out.additive = true;
    send('kc:select', out);
  }

  function setMode(next) {
    mode = next;
    hoverTarget = null;
    if (doc.documentElement) doc.documentElement.style.cursor = next === 'comment' ? 'crosshair' : '';
    drawHighlight();
  }

  doc.addEventListener('mousemove', function (e) {
    if (mode !== 'comment') return;
    var el = stamped(e.target);
    if (el === hoverTarget) return;
    hoverTarget = el;
    drawHighlight();
  }, true);

  // Comment mode (in focus, without the host overlay): a click selects an element and does not
  // reach the artboard handlers.
  ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'submit'].forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (mode !== 'comment') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (type !== 'click') return;
      var el = stamped(e.target);
      var point = { x: e.pageX, y: e.pageY };
      if (!el) {
        send('kc:miss', { seq: null, point: point });
        return;
      }
      var out = describe(el);
      out.point = point;
      send('kc:select', out);
    }, true);
  });

  // Links: with <base> a relative href would take the frame to a raw file.
  window.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a') : null;
    if (!a) return;
    var href = a.getAttribute('href') || a.getAttribute('xlink:href');
    if (href === null || href === undefined) return;
    if (e.defaultPrevented) return;
    e.preventDefault();
    if (href.charAt(0) === '#') {
      var id = href.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch (err) {
        /* broken percent-encoding: search as is */
      }
      var target = id ? doc.getElementById(id) || doc.getElementsByName(id)[0] : doc.documentElement;
      if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    send('kc:navigate', { href: href.slice(0, 2000) });
  });

  /** Focus in a field where Esc belongs to typing (buttons and checkboxes are not fields). */
  function inField(t) {
    if (!t) return false;
    if (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName || '')) return true;
    return t.tagName === 'INPUT' && !/^(button|checkbox|color|file|image|radio|range|reset|submit)$/.test(t.type);
  }

  /** A modal dialog or popover is open: Esc closes it itself, without a cancel event. */
  function overlayOpen() {
    return ['dialog:modal', '[popover]:not([popover="manual"]):popover-open'].some(function (selector) {
      try {
        return !!doc.querySelector(selector);
      } catch (e) {
        return false; // the engine does not know the pseudo-class
      }
    });
  }

  /**
   * Esc in Play is an exit if the artboard did not take it itself. The bridge listener sits on
   * window before the artboard code, so defaultPrevented is read after the whole
   * event delivery; a field and an open dialog are checked before it.
   */
  function playEscape(e) {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.repeat) return;
    if (e.metaKey || e.ctrlKey || e.altKey || inField(e.target) || overlayOpen()) return;
    setTimeout(function () {
      if (!e.defaultPrevented) send('kc:escape');
    }, 0);
  }

  window.addEventListener('keydown', function (e) {
    if (mode === 'play') {
      playEscape(e);
      return;
    }
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    var t = e.target;
    var typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
    if (typing && e.key !== 'Escape') return;
    var known = ['Escape', 'ArrowLeft', 'ArrowRight', 'c', 'C', 'l', 'L', 'p', 'P', '?', ']', '['];
    if (known.indexOf(e.key) === -1 && e.code !== 'KeyP' && !(e.shiftKey && /^Digit[012]$/.test(e.code))) return;
    send('kc:key', { key: e.key, code: e.code, shiftKey: e.shiftKey });
  });

  // Pinch/Ctrl+wheel inside the prototype must not zoom the whole page.
  window.addEventListener('wheel', function (e) {
    if (e.ctrlKey) e.preventDefault();
  }, { passive: false });

  window.addEventListener('message', function (e) {
    if (e.source !== host) return;
    var m = e.data;
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return;
    if (m.type === 'kc:props') {
      if (!handle || !m.values || typeof m.values !== 'object') return;
      try {
        handle.setProps(m.values);
      } catch (err) {
        /* the runtime already reported via onError */
      }
      layoutChanged();
    } else if (m.type === 'kc:mode') {
      if (m.mode === 'canvas' || m.mode === 'focused' || m.mode === 'comment' || m.mode === 'play') setMode(m.mode);
    } else if (m.type === 'kc:highlight') {
      highlightTid = Number.isInteger(m.tid) ? m.tid : null;
      hoverTarget = null;
      drawHighlight();
    } else if (m.type === 'kc:hit') {
      if (typeof m.x !== 'number' || typeof m.y !== 'number') return;
      if (m.intent === 'hover') {
        var el = typeof doc.elementFromPoint === 'function' ? stamped(doc.elementFromPoint(m.x, m.y)) : null;
        if (el !== hoverTarget) {
          hoverTarget = el;
          drawHighlight();
        }
        return;
      }
      pick(m.x, m.y, Number.isInteger(m.seq) ? m.seq : null, m.additive === true);
    } else if (m.type === 'kc:pick') {
      pickBy(m);
    } else if (m.type === 'kc:watch') {
      if (!Array.isArray(m.targets)) return;
      watched = m.targets.slice(0, 200).filter(function (t) {
        return t && Number.isInteger(t.tid) && typeof t.path === 'string';
      });
      lastRects = '';
      sendRects(true);
    }
  });

  // --- mounting -----------------------------------------------------------------

  function boot() {
    var mounted = false;
    var script = doc.querySelector('script[type="text/x-dc"][data-dc-script]');
    // A broken data-props would break the whole mount. Show the artboard with defaults and report
    // the problem.
    if (script && script.getAttribute('data-props') !== null) {
      var ok = false;
      try {
        var parsed = JSON.parse(script.getAttribute('data-props'));
        ok = !!parsed && typeof parsed === 'object' && !Array.isArray(parsed);
      } catch (e) {
        ok = false;
      }
      if (!ok) {
        script.removeAttribute('data-props');
        reportError('data-props: invalid JSON, artboard shown with default values');
      }
    }
    try {
      handle = window.ArtRuntime.mount({
        root: doc.body,
        props: cfg.props || {},
        filename: cfg.filename,
        onError: function (err) {
          var where = err && err.path ? '[' + err.path + '] ' : '';
          reportError(where + (err && err.message ? err.message : String(err)),
            err && typeof err.line === 'number' ? err.line : undefined);
        },
      });
      mounted = true;
    } catch (e) {
      if (!errorCount) reportError(e && e.message ? e.message : String(e));
    }
    setMode(mode);
    observe();
    send('kc:ready', { mounted: mounted });
    sendSize();
    scheduleOverflow();
    if (watched.length) sendRects(true);
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

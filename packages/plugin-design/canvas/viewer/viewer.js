/*!
 * Molly Design — viewer.js
 * Viewer application: canvas with a camera, boards in opaque-origin iframes, notes,
 * pages, selection, focus, Play, comments, live updates. One codebase for
 * the live / hosted / static modes. No dependencies.
 */
(function (global) {
  'use strict';

  var KC = global.KC;
  var win = global;
  var doc = win.document;

  var SIDEBAR = 316;
  var FOCUS_TOP = 64;
  // Play: a strip for the control panel if its height cannot be measured, and the gap above it.
  var PLAY_BAR = 64;
  var PLAY_GAP = 8;
  var PLAY_IN = 280;
  var PLAY_OUT = 220;
  var DRAG_THRESHOLD = 4;
  var THEMES = ['auto', 'light', 'dark'];
  var THEME_NAMES = { auto: 'auto', light: 'light', dark: 'dark' };
  var easeCamera = KC.cubicBezier(0.32, 0.72, 0, 1);
  var easePlay = KC.cubicBezier(0.23, 1, 0.32, 1);
  // Marks history entries of this document: after a reload their depth cannot be trusted.
  var docId = Math.random().toString(36).slice(2, 10);

  var options = win.__KC_OPTIONS__ || {};

  var state = {
    booted: false,
    mode: 'static',
    view: 'canvas',
    data: null,
    page: null,
    camera: { x: 0, y: 0, z: 1 },
    autoFit: true,
    selected: null,
    selection: { boards: [], elements: [] },
    commentMode: false,
    focus: null,
    play: null,
    hash: null,
    props: {},
    theme: 'auto',
    live: 'off',
    sidebar: false,
  };

  var store = null;
  var frames = null;
  var comments = null;
  var inspector = null;
  var sidebar = null;
  var connection = null;
  /** key → { entry, section, ui, props, rects, scroll, posted } */
  var boards = new Map();
  var noteRects = [];
  var pageCameras = {};
  var returnCamera = null;
  /** The view Play was entered from: exiting returns it whole. */
  var playReturn = null;
  /** history.go is in progress after leaving Play: {hash, rewrite, next}; the address catches up with the view. */
  var leaving = null;
  var anim = null;
  var hits = {};
  var hitSeq = 0;
  var pinOffsets = {};
  var suppressClick = false;
  var spaceDown = false;

  function $(id) {
    return doc.getElementById(id);
  }
  function el(tag, cls, text) {
    var node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function on(id, type, fn) {
    $(id).addEventListener(type, fn);
  }
  function media(query) {
    return !!(win.matchMedia && win.matchMedia(query).matches);
  }
  function reducedMotion() {
    return options.motion === false || media('(prefers-reduced-motion: reduce)');
  }
  function raf(fn) {
    return win.requestAnimationFrame ? win.requestAnimationFrame(fn) : win.setTimeout(function () { fn(Date.now()); }, 16);
  }
  function caf(id) {
    if (win.cancelAnimationFrame) win.cancelAnimationFrame(id);
    else win.clearTimeout(id);
  }
  function debounce(fn, ms) {
    var t = 0;
    return function () {
      var args = arguments;
      if (t) win.clearTimeout(t);
      t = win.setTimeout(function () {
        t = 0;
        fn.apply(null, args);
      }, ms);
    };
  }

  // --- board data ------------------------------------------------------------

  function canvasData() {
    return (state.data && state.data.canvas) || {};
  }
  function boardEntries() {
    var b = canvasData().boards;
    return KC.isObject(b) ? b : {};
  }
  function entryOf(key) {
    var b = boardEntries()[key];
    return Object.prototype.hasOwnProperty.call(boardEntries(), key) && KC.isObject(b) ? b : null;
  }
  /** All boards in canvas.order (unlisted ones at the end). */
  function allKeys() {
    var order = Array.isArray(canvasData().order) ? canvasData().order : [];
    var seen = {};
    var out = [];
    order.concat(Object.keys(boardEntries())).forEach(function (k) {
      if (typeof k === 'string' && !seen[k] && entryOf(k)) {
        seen[k] = true;
        out.push(k);
      }
    });
    return out;
  }
  function pages() {
    var p = canvasData().pages;
    return Array.isArray(p)
      ? p.filter(function (x) { return KC.isObject(x) && typeof x.id === 'string' && x.id; })
      : [];
  }
  function firstPage() {
    var p = pages();
    return p.length ? p[0].id : null;
  }
  function pageOf(key) {
    var list = pages();
    if (!list.length) return null;
    var id = entryOf(key) && entryOf(key).page;
    return list.some(function (p) { return p.id === id; }) ? id : list[0].id;
  }
  function pageKeys() {
    return allKeys().filter(function (k) { return pageOf(k) === state.page; });
  }
  function titleOf(key) {
    return KC.boardTitle(key, entryOf(key));
  }
  /** The board that currently occupies the screen: in focus or in Play. */
  function activeKey() {
    return state.view === 'focused' ? state.focus : state.view === 'play' ? state.play : null;
  }
  function boardRect(key) {
    var b = entryOf(key) || {};
    return {
      x: KC.num(b.x) ? b.x : 0,
      y: KC.num(b.y) ? b.y : 0,
      w: KC.num(b.w) && b.w > 0 ? b.w : 400,
      h: KC.num(b.h) && b.h > 0 ? b.h : 300,
    };
  }
  /** The frame rectangle as it is drawn now (in focus and Play the size is different). */
  function shownRect(key) {
    var r = boardRect(key);
    var rec = boards.get(key);
    if (rec && rec.size) {
      r.w = rec.size.w;
      r.h = rec.size.h;
    }
    return r;
  }

  // --- camera --------------------------------------------------------------------

  function stageSize() {
    var s = $('kc-stage');
    return { w: s.clientWidth || win.innerWidth || 1024, h: s.clientHeight || win.innerHeight || 768 };
  }
  function isMobile() {
    return (win.innerWidth || 1024) < 768;
  }
  function viewArea() {
    var s = stageSize();
    if (isMobile()) {
      var sheet = state.sidebar ? Math.round(s.h * 0.55) : 72;
      return { x: 0, y: 56, w: s.w, h: Math.max(s.h - 56 - sheet, 120) };
    }
    var right = state.sidebar ? SIDEBAR : 0;
    return { x: 0, y: 0, w: Math.max(s.w - right, 200), h: s.h };
  }
  function viewCenter() {
    var v = viewArea();
    return { x: v.x + v.w / 2, y: v.y + v.h / 2 };
  }
  function fitPadding() {
    return isMobile() ? 20 : 64;
  }

  var movingTimer = 0;
  function markMoving() {
    doc.body.classList.add('kc-moving');
    if (movingTimer) win.clearTimeout(movingTimer);
    movingTimer = win.setTimeout(function () { doc.body.classList.remove('kc-moving'); }, 180);
  }

  function applyCamera() {
    var c = state.camera;
    $('kc-canvas').style.transform = 'translate(' + c.x + 'px, ' + c.y + 'px) scale(' + c.z + ')';
    $('kc-zoom-label').textContent = Math.round(c.z * 100) + '%';
    layoutOverlay();
    if (comments) comments.renderPins();
    scheduleView();
  }

  function stopAnimation() {
    if (!anim) return;
    var a = anim;
    anim = null;
    caf(a.id);
    // The camera stays where it was caught; the frame size is brought to the end.
    if (a.step) a.step(1);
    doc.body.classList.remove('kc-animating');
  }

  function setCamera(cam) {
    state.camera = { x: cam.x, y: cam.y, z: KC.clampZoom(cam.z) };
    applyCamera();
  }

  function crossfade() {
    var s = $('kc-stage');
    s.classList.remove('kc-fade-in');
    void s.offsetWidth;
    s.classList.add('kc-fade-in');
  }

  /**
   * Smooth camera transition. Interrupted by any input and continues from the current
   * value. `step(t)` moves along with the camera whatever is needed (the frame size).
   * With reduced motion: instant, with a crossfade.
   * opts: ease: own curve; path(k): own camera path; quiet: no crossfade.
   */
  function moveCamera(target, duration, step, opts) {
    var o = opts || {};
    var ease = o.ease || easeCamera;
    stopAnimation();
    if (!duration || reducedMotion() || doc.visibilityState === 'hidden') {
      if (step) step(1);
      setCamera(target);
      if (duration && options.motion !== false && !o.quiet) crossfade();
      return;
    }
    var from = state.camera;
    var area = viewArea();
    var start = null;
    anim = { step: step, target: target, morph: !!o.path };
    doc.body.classList.add('kc-animating');
    var tick = function (now) {
      if (!anim) return;
      if (start === null) start = now;
      var t = Math.min(1, (now - start) / duration);
      var k = ease(t);
      if (step) step(k);
      setCamera(o.path ? o.path(k) : KC.lerpCamera(from, target, k, area));
      if (t < 1) anim.id = raf(tick);
      else {
        anim = null;
        doc.body.classList.remove('kc-animating');
        layoutOverlay();
      }
    };
    anim.id = raf(tick);
  }

  function contentBounds() {
    return KC.unionRects(pageKeys().map(boardRect).concat(noteRects));
  }

  function fitCamera(rect, maxZoom) {
    return KC.fitRect(rect, viewArea(), fitPadding(), maxZoom);
  }

  function fitAll(duration) {
    if (state.view !== 'canvas') return;
    var b = contentBounds();
    state.autoFit = true;
    moveCamera(b ? fitCamera(b, 1) : { x: 0, y: 0, z: 1 }, duration);
  }

  function fitSelection(duration) {
    if (state.view !== 'canvas') return;
    var rects = state.selection.elements.map(function (e) {
      var rec = boards.get(e.board);
      if (!rec) return null;
      var r = elementRect(e.board, e.tid, e.path) || e.rect;
      var b = boardRect(e.board);
      return r ? { x: b.x + r.x - rec.scroll.x, y: b.y + r.y - rec.scroll.y, w: r.w, h: r.h } : null;
    }).filter(Boolean);
    if (!rects.length) rects = state.selection.boards.map(boardRect);
    if (!rects.length) {
      fitAll(duration);
      return;
    }
    state.autoFit = false;
    moveCamera(fitCamera(KC.unionRects(rects), 2), duration);
  }

  function zoomTo(z, point, duration) {
    if (state.view !== 'canvas') return;
    state.autoFit = false;
    moveCamera(KC.zoomAt(state.camera, point || viewCenter(), z), duration);
  }

  function setZoom(z) {
    zoomTo(z, null, 0);
  }

  function panBy(dx, dy) {
    stopAnimation();
    state.autoFit = false;
    setCamera({ x: state.camera.x + dx, y: state.camera.y + dy, z: state.camera.z });
  }

  // --- frames ----------------------------------------------------------------------

  function sourceOf(key) {
    return state.data && Object.prototype.hasOwnProperty.call(state.data.sources, key)
      ? state.data.sources[key]
      : null;
  }

  function frameMode(key) {
    if (state.view === 'play') return state.play === key ? 'play' : 'canvas';
    if (state.commentMode) return 'comment';
    return state.view === 'focused' && state.focus === key ? 'focused' : 'canvas';
  }

  function sizeSection(key) {
    var rec = boards.get(key);
    if (!rec) return;
    var r = shownRect(key);
    var s = rec.section;
    s.style.left = r.x + 'px';
    s.style.top = r.y + 'px';
    s.style.width = r.w + 'px';
    s.style.height = r.h + 'px';
  }

  function createBoard(key) {
    var section = el('section', 'kc-frame kc-loading');
    section.dataset.board = key;
    $('kc-canvas').appendChild(section);

    var ui = el('div', 'kc-board-ui');
    ui.dataset.board = key;
    var shield = el('div', 'kc-shield');
    var label = el('button', 'kc-label');
    label.type = 'button';
    var play = playChip(key);
    var error = el('div', 'kc-error');
    error.hidden = true;
    var rings = el('div', 'kc-element-rings');
    ui.appendChild(shield);
    ui.appendChild(rings);
    ui.appendChild(label);
    ui.appendChild(play);
    ui.appendChild(error);
    $('kc-overlay').appendChild(ui);

    var rec = {
      section: section, ui: ui, shield: shield, label: label, play: play, error: error, rings: rings,
      props: { meta: {}, preview: null, broken: false }, rects: {}, moved: {}, scroll: { x: 0, y: 0 },
      source: undefined, posted: null, size: null,
    };
    boards.set(key, rec);

    shield.addEventListener('click', function (e) { onBoardClick(key, e); });
    shield.addEventListener('dblclick', function (e) {
      e.preventDefault();
      if (!state.commentMode) focusBoard(key);
    });
    shield.addEventListener('mousemove', function (e) { onShieldMove(key, e); });
    shield.addEventListener('mouseleave', function () {
      if (state.commentMode) frames.send(key, { type: 'kc:highlight', tid: null });
    });
    label.addEventListener('click', function (e) {
      e.stopPropagation();
      if (suppressClick) return;
      if (state.commentMode) commentOnBoard(key);
      else selectBoard(key, e.shiftKey);
    });
    label.addEventListener('dblclick', function (e) {
      e.stopPropagation();
      focusBoard(key);
    });
    label.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (state.commentMode) commentOnBoard(key);
      else focusBoard(key);
    });
    label.addEventListener('focus', function () { revealBoard(key); });
    return rec;
  }

  /** The Play button on the name strip: every board has one. */
  function playChip(key) {
    var button = el('button', 'kc-play');
    button.type = 'button';
    button.title = 'Play (P)';
    button.hidden = true;
    var pill = el('span', 'kc-play-pill');
    pill.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 2.3v7.4L9.8 6z"/></svg>';
    pill.appendChild(el('span', 'kc-play-text', 'Play'));
    button.appendChild(pill);
    // Mouse focus would move the camera (revealBoard) right before entering.
    button.addEventListener('mousedown', function (e) { e.preventDefault(); });
    button.addEventListener('click', function (e) {
      e.stopPropagation();
      if (!suppressClick) playBoard(key);
    });
    button.addEventListener('focus', function () { revealBoard(key); });
    return button;
  }

  function removeBoard(key) {
    var rec = boards.get(key);
    if (!rec) return;
    frames.unmount(key);
    if (store.mode === 'live') store.postErrors(key, []).catch(function () {});
    if (rec.section.parentNode) rec.section.parentNode.removeChild(rec.section);
    if (rec.ui.parentNode) rec.ui.parentNode.removeChild(rec.ui);
    boards.delete(key);
    delete state.props[key];
  }

  function mountBoard(key) {
    var rec = boards.get(key);
    if (!rec) return null;
    var source = sourceOf(key);
    var changedSource = rec.source !== source;
    rec.source = source;
    rec.rects = {};
    rec.moved = {};
    rec.scroll = { x: 0, y: 0 };
    rec.navError = null;
    if (changedSource) rec.navigations = 0;
    rec.props = KC.readBoardProps(win, source);
    if (source === null) {
      frames.unmount(key);
      rec.section.classList.remove('kc-loading');
      updateError(key);
      return null;
    }
    // A broken frame is pointless to keep on screen; a healthy one stays until the new one is ready.
    var broken = frames.slot(key);
    if (broken && broken.errors && broken.errors.length) frames.unmount(key);
    var slot = frames.mount(key, rec.section, source, Object.assign({}, state.props[key]), frameMode(key), titleOf(key));
    slot.errors = [];
    updateError(key);
    return slot;
  }

  /** Brings the DOM in line with the data: geometry, page visibility, mounting. */
  function syncBoards(changed) {
    var keys = allKeys();
    Array.from(boards.keys()).forEach(function (k) {
      if (keys.indexOf(k) === -1) removeBoard(k);
    });
    keys.forEach(function (key, i) {
      var rec = boards.get(key) || createBoard(key);
      var entry = entryOf(key);
      var visible = pageOf(key) === state.page;
      rec.section.style.zIndex = String(i + 1);
      var radius = KC.num(entry.radius) && entry.radius >= 0 ? entry.radius : 0;
      rec.section.style.borderRadius = radius + 'px';
      rec.radius = radius;
      sizeSection(key);
      rec.section.hidden = !visible;
      rec.ui.hidden = !visible;
      rec.label.textContent = titleOf(key);
      rec.label.setAttribute('aria-label', 'Artboard ' + titleOf(key) + ': Enter to open, Space to select');
      rec.play.hidden = false;
      rec.play.setAttribute('aria-label', 'Play: start ' + titleOf(key));
      rec.shield.setAttribute('aria-hidden', 'true');
      var source = sourceOf(key);
      var stale = rec.source !== source || (changed && changed[key]);
      // Hidden pages are mounted on first show.
      if (rec.source === undefined ? visible : stale) mountBoard(key);
      else {
        updateError(key);
        // expand in the index changes which frame warnings go into the report
        var held = frames.slot(key);
        if (held && held.warnings) reportErrors(key);
      }
    });
    // DOM order of the board UI = Tab order.
    keys.forEach(function (key) {
      var rec = boards.get(key);
      if (rec.ui !== doc.activeElement && !rec.ui.contains(doc.activeElement)) $('kc-overlay').appendChild(rec.ui);
    });
    var empty = $('kc-empty');
    empty.hidden = keys.length > 0;
  }

  function renderNotes() {
    var items = KC.pageNotes(canvasData().notes, state.page, firstPage());
    noteRects = KC.renderNotes($('kc-canvas'), items, pageKeys().map(boardRect));
  }

  // --- screen layer ------------------------------------------------------------------

  function layoutOverlay() {
    var cam = state.camera;
    var stage = stageSize();
    boards.forEach(function (rec, key) {
      if (rec.ui.hidden) return;
      var r = KC.rectToScreen(cam, shownRect(key));
      var ui = rec.ui;
      ui.style.transform = 'translate(' + r.x + 'px, ' + r.y + 'px)';
      ui.style.width = r.w + 'px';
      ui.style.height = r.h + 'px';
      ui.style.setProperty('--kc-radius', (rec.radius || 0) * cam.z + 'px');
      // The Play button shares the strip with the name: on a narrow board, only the icon.
      var chip = rec.play.hidden || r.w < 64 ? 0 : r.w < 160 ? (isMobile() ? 48 : 30) : (isMobile() ? 72 : 60);
      rec.label.style.maxWidth = Math.max(r.w - chip, 0) + 'px';
      rec.label.classList.toggle('kc-tiny', r.w < 28);
      ui.classList.toggle('kc-play-icon', r.w < 160);
      ui.classList.toggle('kc-play-none', r.w < 64);
      ui.classList.toggle('kc-offscreen', !KC.rectsIntersect(r, { x: -200, y: -200, w: stage.w + 400, h: stage.h + 400 }));
      ui.classList.toggle('kc-compact', r.w < 220 || r.h < 170);
      drawRings(key, rec, cam.z);
    });
  }

  function drawRings(key, rec, z) {
    var list = state.view === 'canvas'
      ? state.selection.elements.filter(function (e) { return e.board === key; })
      : [];
    while (rec.rings.children.length > list.length) rec.rings.removeChild(rec.rings.lastChild);
    list.forEach(function (e, i) {
      var ring = rec.rings.children[i] || rec.rings.appendChild(el('div', 'kc-element-ring'));
      var r = elementRect(key, e.tid, e.path, e.rect) || e.rect;
      ring.style.transform = 'translate(' + (r.x - rec.scroll.x) * z + 'px, ' + (r.y - rec.scroll.y) * z + 'px)';
      ring.style.width = r.w * z + 'px';
      ring.style.height = r.h * z + 'px';
    });
  }

  /** Moves the camera so the board gets into view (keyboard focus). */
  function revealBoard(key) {
    if (state.view !== 'canvas' || !doc.activeElement) return;
    var r = KC.rectToScreen(state.camera, boardRect(key));
    var v = viewArea();
    var inside = r.x >= v.x && r.y - 20 >= v.y && r.x + r.w <= v.x + v.w && r.y + r.h <= v.y + v.h;
    if (inside) return;
    var visible = KC.rectsIntersect(r, v) && r.x >= v.x - 4 && r.y - 24 >= v.y - 4;
    if (visible && (r.w > v.w || r.h > v.h)) return;
    state.autoFit = false;
    var cam = state.camera;
    var next = r.w <= v.w - 32 && r.h <= v.h - 64
      ? { x: cam.x + (v.x + v.w / 2) - (r.x + r.w / 2), y: cam.y + (v.y + v.h / 2) - (r.y + r.h / 2), z: cam.z }
      : fitCamera(boardRect(key), cam.z);
    moveCamera(next, 220);
  }

  // --- selection --------------------------------------------------------------------

  function refreshSelection() {
    boards.forEach(function (rec, key) {
      var picked = state.selection.boards.indexOf(key) !== -1;
      rec.ui.classList.toggle('kc-selected', picked);
      rec.section.classList.toggle('kc-selected', picked);
      rec.label.setAttribute('aria-pressed', String(picked));
    });
    watchTargets();
    layoutOverlay();
    renderSidebar();
    scheduleView();
  }

  function selectBoard(key, additive) {
    if (!entryOf(key)) return;
    var sel = state.selection;
    if (additive) {
      var i = sel.boards.indexOf(key);
      if (i === -1) sel.boards.push(key);
      else sel.boards.splice(i, 1);
      sel.elements = sel.elements.filter(function (e) { return sel.boards.indexOf(e.board) !== -1; });
      state.selected = i === -1 ? key : sel.boards[sel.boards.length - 1] || null;
    } else {
      state.selection = { boards: [key], elements: [] };
      state.selected = key;
    }
    refreshSelection();
  }

  function selectElement(key, hit, additive) {
    var item = {
      board: key, tid: hit.tid, path: hit.path, kind: hit.kind, label: hit.label, rect: hit.rect,
      tag: hit.tag, crumbs: hit.crumbs || [], style: hit.style,
    };
    var sel = state.selection;
    var rest = additive
      ? sel.elements.filter(function (e) { return !(e.board === key && e.tid === hit.tid && e.path === hit.path); })
      : [];
    var list = rest.concat([item]);
    var picked = [];
    list.forEach(function (e) { if (picked.indexOf(e.board) === -1) picked.push(e.board); });
    state.selection = { boards: picked, elements: list };
    state.selected = key;
    refreshSelection();
  }

  function clearSelection() {
    if (!state.selection.boards.length && !state.selected) return false;
    state.selection = { boards: [], elements: [] };
    state.selected = null;
    refreshSelection();
    return true;
  }

  // --- hitting an element ------------------------------------------------------------

  function stagePoint(e) {
    var r = $('kc-stage').getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** A frame point (viewport) → a point of the artboard document: the frame may have been scrolled. */
  function toDocument(key, p) {
    var rec = boards.get(key);
    var s = rec ? rec.scroll : { x: 0, y: 0 };
    return { x: p.x + s.x, y: p.y + s.y };
  }

  /** The event point in CSS px of the visible part of the artboard. */
  function boardPoint(key, e) {
    var p = KC.screenToWorld(state.camera, stagePoint(e));
    var b = shownRect(key);
    return { x: KC.clamp(p.x - b.x, 0, b.w), y: KC.clamp(p.y - b.y, 0, b.h) };
  }

  /** A question to the frame about an element; done(hit|null) exactly once. */
  function askFrame(key, message, done) {
    var slot = frames.slot(key);
    if (!slot || !slot.ready) {
      done(null);
      return;
    }
    var seq = ++hitSeq;
    hits[seq] = {
      key: key,
      done: done,
      timer: win.setTimeout(function () { settleHit(seq, key, null); }, 800),
    };
    message.seq = seq;
    frames.send(key, message);
  }

  /** Which element is at the point. */
  function hitTest(key, point, additive, done) {
    askFrame(key, { type: 'kc:hit', x: point.x, y: point.y, intent: 'select', additive: additive }, done);
  }

  /** Select an element by anchor: breadcrumb, comment. */
  function pickElement(key, anchor, near, done) {
    var msg = { type: 'kc:pick', tid: anchor.tid, path: anchor.path };
    if (anchor.label) msg.label = anchor.label;
    if (near) msg.near = { x: near.x, y: near.y };
    askFrame(key, msg, function (hit) {
      if (hit) selectElement(key, hit, false);
      if (done) done(hit);
    });
  }

  /**
   * The artboard was re-rendered: for the selected elements the style, label and
   * frame are re-read. Only if the same template node stands at the same anchor; otherwise
   * the selection stays as it was, replacing it with another element is not allowed.
   */
  function refreshElements(key) {
    state.selection.elements.filter(function (e) { return e.board === key; }).forEach(function (item) {
      askFrame(key, { type: 'kc:pick', tid: item.tid, path: item.path }, function (hit) {
        if (!hit || hit.tid !== item.tid || hit.path !== item.path) return;
        if (state.selection.elements.indexOf(item) === -1) return;
        item.rect = hit.rect;
        item.label = hit.label;
        item.kind = hit.kind;
        item.tag = hit.tag;
        item.crumbs = hit.crumbs || [];
        item.style = hit.style;
        layoutOverlay();
        renderSidebar();
        scheduleView();
      });
    });
  }

  /** Alt+↑/↓: the previous or next element of the selected board. */
  function stepElement(delta) {
    var key = state.view === 'focused' ? state.focus : state.selected;
    if (!key) return false;
    var picked = state.selection.elements.filter(function (e) { return e.board === key; }).pop();
    var msg = { type: 'kc:pick', step: delta };
    if (picked) {
      msg.tid = picked.tid;
      msg.path = picked.path;
    }
    askFrame(key, msg, function (hit) {
      if (!hit) return;
      selectElement(key, hit, false);
      frames.send(key, { type: 'kc:highlight', tid: state.view === 'focused' ? hit.tid : null });
    });
    return true;
  }

  function settleHit(seq, key, hit) {
    var h = hits[seq];
    if (!h || h.key !== key) return false;
    delete hits[seq];
    win.clearTimeout(h.timer);
    h.done(hit);
    return true;
  }

  function onBoardClick(key, e) {
    e.stopPropagation();
    if (suppressClick) return;
    if (state.commentMode) {
      commentAt(key, boardPoint(key, e));
      return;
    }
    var sel = state.selection;
    var deep = e.metaKey || e.ctrlKey || (!e.shiftKey && sel.boards.length === 1 && sel.boards[0] === key);
    if (deep) {
      if (sel.boards.indexOf(key) === -1 && !e.shiftKey) selectBoard(key);
      var additive = e.shiftKey;
      hitTest(key, boardPoint(key, e), additive, function (hit) {
        // A double click may have already taken us into focus.
        if (hit && state.view === 'canvas') selectElement(key, hit, additive);
      });
      return;
    }
    selectBoard(key, e.shiftKey);
  }

  var hoverPending = null;
  function onShieldMove(key, e) {
    if (!state.commentMode || suppressClick) return;
    var p = boardPoint(key, e);
    var first = !hoverPending;
    hoverPending = { key: key, p: p };
    if (!first) return;
    raf(function () {
      var h = hoverPending;
      hoverPending = null;
      if (h && state.commentMode) frames.send(h.key, { type: 'kc:hit', x: h.p.x, y: h.p.y, intent: 'hover' });
    });
  }

  // --- comments ---------------------------------------------------------------------

  function setCommentMode(on) {
    if (!store.hasComments || (on && state.view === 'play')) return;
    state.commentMode = !!on;
    doc.body.classList.toggle('kc-commenting', state.commentMode);
    $('kc-comment-toggle').setAttribute('aria-pressed', String(state.commentMode));
    boards.forEach(function (rec, key) {
      frames.send(key, { type: 'kc:mode', mode: frameMode(key) });
      if (!state.commentMode) frames.send(key, { type: 'kc:highlight', tid: null });
    });
    if (!state.commentMode) comments.closeComposer();
    else toast(isMobile() ? 'Tap an element to leave a comment' : 'Click an element to leave a comment. Esc exits the mode');
  }

  function compose(key, point, hit) {
    var d = { board: key, point: point };
    if (hit) selectElement(key, hit, false);
    else if (state.view === 'canvas') selectBoard(key);
    if (hit) {
      var target = KC.formatTarget(key, hit.tid, hit.path);
      if (target) d.target = target;
      if (hit.label) d.label = hit.label;
      d.kind = hit.kind;
      frames.send(key, { type: 'kc:highlight', tid: hit.tid });
    }
    hideToast();
    comments.openComposer(d);
  }

  function commentAt(key, point) {
    hitTest(key, point, false, function (hit) { compose(key, toDocument(key, point), hit); });
  }

  /** Keyboard path: a comment on the selected element of the board, or on the board. */
  function commentOnBoard(key) {
    var picked = state.selection.elements.filter(function (e) { return e.board === key; }).pop();
    if (picked) {
      var r = elementRect(key, picked.tid, picked.path, picked.rect) || picked.rect;
      compose(key, { x: r.x + r.w / 2, y: r.y + r.h / 2 }, picked);
      return;
    }
    var b = boardRect(key);
    compose(key, toDocument(key, { x: b.w / 2, y: Math.min(48, b.h / 2) }), null);
  }

  function watchTargets(only) {
    var byBoard = {};
    var add = function (key, tid, path, label) {
      var list = byBoard[key] || (byBoard[key] = []);
      if (list.some(function (t) { return t.tid === tid && t.path === path; })) return;
      var target = { tid: tid, path: path };
      if (label) target.label = label;
      list.push(target);
    };
    if (comments) {
      comments.list().forEach(function (c) {
        var t = KC.parseTarget(c.target);
        if (t && t.name === KC.encodeBoardName(c.board)) add(c.board, t.tid, t.path, c.label);
      });
    }
    state.selection.elements.forEach(function (e) { add(e.board, e.tid, e.path, e.label); });
    boards.forEach(function (rec, key) {
      if (only && key !== only) return;
      var list = byBoard[key] || [];
      var sig = JSON.stringify(list);
      if (!only && sig === rec.watched) return;
      rec.watched = sig;
      if (list.length) frames.send(key, { type: 'kc:watch', targets: list });
    });
  }

  /** The element for the sidebar: the last selected one, with a point and an anchor for the comment. */
  function currentElement() {
    var e = state.selection.elements[state.selection.elements.length - 1];
    if (!e || !entryOf(e.board)) return null;
    if (state.view !== 'canvas' && e.board !== activeKey()) return null;
    var r = elementRect(e.board, e.tid, e.path, e.rect) || e.rect;
    var target = KC.formatTarget(e.board, e.tid, e.path);
    return {
      board: e.board, tid: e.tid, path: e.path, kind: e.kind, label: e.label, tag: e.tag,
      crumbs: e.crumbs, style: e.style, target: target || undefined,
      point: { x: Math.round(r.x + r.w / 2), y: Math.round(r.y + r.h / 2) },
    };
  }

  function boardModel(key) {
    var r = boardRect(key);
    var rec = boards.get(key);
    var page = pages().filter(function (p) { return p.id === pageOf(key); })[0];
    var error = boardErrors(key)[0];
    return {
      key: key,
      title: titleOf(key),
      file: key,
      w: r.w,
      h: r.h,
      pageName: page ? page.name || page.id : '',
      bg: rec ? rec.bg : '',
      error: error ? error.message : '',
    };
  }

  function sidebarModel() {
    if (!state.data) return null;
    var element = currentElement();
    if (element) return { view: 'element', element: element, board: boardModel(element.board) };
    var active = activeKey();
    if (active && entryOf(active)) return { view: 'board', board: boardModel(active) };
    var picked = state.selection.boards.filter(entryOf);
    if (picked.length > 1) return { view: 'boards', boards: picked };
    var key = picked[0];
    return key ? { view: 'board', board: boardModel(key) } : { view: 'list' };
  }

  function renderSidebar() {
    if (sidebar) sidebar.render();
  }

  /** A comment from a pin or the list: to the board, to the element and into the sidebar. */
  function openComment(c) {
    if (!entryOf(c.board) || state.view === 'play') return;
    setSidebar(true);
    if (state.view === 'focused') {
      if (state.focus !== c.board) focusBoard(c.board);
    } else {
      if (pageOf(c.board) !== state.page) setPage(pageOf(c.board), { keepCamera: true });
      var r = KC.rectToScreen(state.camera, boardRect(c.board));
      if (!KC.rectsIntersect(r, viewArea()) || r.w < 160) {
        state.autoFit = false;
        moveCamera(fitCamera(boardRect(c.board), 1), 300);
      }
      selectBoard(c.board);
    }
    var showList = function () { sidebar.showComments(c.board); };
    var t = KC.parseTarget(c.target);
    if (!t || t.name !== KC.encodeBoardName(c.board)) {
      showList();
      return;
    }
    pickElement(c.board, { tid: t.tid, path: t.path, label: c.label }, c.point, function (hit) {
      // The anchor is lost: show the board's comments.
      if (!hit) showList();
    });
  }

  /** The element's rectangle (artboard document px) closest to the point. */
  function elementRect(key, tid, path, near) {
    var rec = boards.get(key);
    var list = rec && rec.rects[tid + ':' + path];
    if (!list || !list.length) return null;
    if (!near || list.length === 1) return list[0];
    var px = near.x + (near.w || 0) / 2;
    var py = near.y + (near.h || 0) / 2;
    var best = list[0];
    var dist = Infinity;
    list.forEach(function (r) {
      var dx = Math.max(r.x - px, 0, px - (r.x + r.w));
      var dy = Math.max(r.y - py, 0, py - (r.y + r.h));
      var d = dx * dx + dy * dy;
      if (d < dist) {
        dist = d;
        best = r;
      }
    });
    return best;
  }

  /** A pin point in artboard px: by the element (target), otherwise by point. */
  function pinBoardPoint(c) {
    var t = KC.parseTarget(c.target);
    if (!t || t.name !== KC.encodeBoardName(c.board)) return c.point;
    var r = elementRect(c.board, t.tid, t.path, c.point);
    if (!r) return c.point;
    var off = pinOffsets[c.id];
    if (!off) {
      var inside = c.point.x >= r.x && c.point.x <= r.x + r.w && c.point.y >= r.y && c.point.y <= r.y + r.h;
      off = pinOffsets[c.id] = inside ? { x: c.point.x - r.x, y: c.point.y - r.y } : { x: r.w, y: 0 };
    }
    return { x: r.x + Math.min(off.x, r.w), y: r.y + Math.min(off.y, r.h) };
  }

  function screenOf(key, point) {
    var rec = boards.get(key);
    if (!rec || rec.ui.hidden || (state.view !== 'canvas' && activeKey() !== key)) return null;
    var b = shownRect(key);
    var x = point.x - rec.scroll.x;
    var y = point.y - rec.scroll.y;
    if (x < -1 || y < -1 || x > b.w + 1 || y > b.h + 1) {
      if (state.view !== 'canvas') return null;
      x = KC.clamp(x, 0, b.w);
      y = KC.clamp(y, 0, b.h);
    }
    return { x: (b.x + x) * state.camera.z + state.camera.x, y: (b.y + y) * state.camera.z + state.camera.y };
  }

  // --- errors ------------------------------------------------------------------------

  function boardErrors(key) {
    if (sourceOf(key) === null) return [{ message: 'Artboard file not found: ' + key }];
    var rec = boards.get(key);
    if (rec && rec.navError) return [{ message: rec.navError }];
    var slot = frames.slot(key);
    return slot && slot.errors ? slot.errors : [];
  }

  var WARNINGS = [
    ['width', /^content overflows board width by (\d+)px$/, 'Content is wider than the artboard by '],
    ['height', /^content overflows board height by (\d+)px$/, 'Content is taller than the artboard by '],
    ['bar', /^content is hidden under the bottom bar by (\d+)px$/, 'Content goes under the bottom bar by '],
  ];

  /** Frame warnings (overflow by width, height, under the bar): not errors, no overlay. */
  function boardWarnings(key) {
    var slot = frames.slot(key);
    var held = (slot && slot.warnings) || {};
    // For an expand "fill" page the board height is not a limit: it scrolls.
    var entry = entryOf(key);
    var page = !!entry && entry.expand === 'fill';
    return WARNINGS.filter(function (w) { return held[w[0]] && !(page && w[0] !== 'width'); }).map(function (w) {
      var message = held[w[0]];
      var found = w[1].exec(message);
      return { message: message, text: found ? w[2] + found[1] + 'px' : message };
    });
  }

  function updateWarning(key) {
    var rec = boards.get(key);
    if (!rec) return;
    var warnings = boardWarnings(key);
    var text = warnings.map(function (w) { return w.text; }).join('. ');
    rec.ui.classList.toggle('kc-warned', warnings.length > 0);
    rec.label.title = text;
    rec.label.setAttribute('aria-label',
      'Artboard ' + titleOf(key) + (text ? '. ' + text : '') + ': Enter to open, Space to select');
  }

  var postErrors = {};
  function reportErrors(key) {
    if (store.mode !== 'live') return;
    if (!postErrors[key]) {
      postErrors[key] = debounce(function () {
        var rec = boards.get(key);
        var slot = frames.slot(key);
        if (!rec || (slot && !slot.ready && !(slot.errors && slot.errors.length))) return;
        var errors = boardErrors(key).map(function (e) {
          var out = { message: e.message };
          if (e.line !== undefined) out.line = e.line;
          return out;
        });
        // POST replaces the board's list: errors and warnings go together.
        boardWarnings(key).forEach(function (w) { errors.push({ message: w.message, level: 'warn' }); });
        var sig = JSON.stringify(errors);
        if (sig === rec.posted) return;
        rec.posted = sig;
        store.postErrors(key, errors).catch(function () { rec.posted = null; });
      }, 300);
    }
    postErrors[key]();
  }

  function fixError(key, button) {
    var error = boardErrors(key)[0];
    if (!error) return;
    button.disabled = true;
    var r = boardRect(key);
    var middle = { x: Math.round(r.w / 2), y: Math.round(r.h / 2) };
    comments.createAndSend(KC.errorComment(key, error.message, middle)).then(function () { button.disabled = false; });
  }

  function copyError(key) {
    copyText(key + ': ' + boardErrors(key).map(function (e) { return e.message; }).join('\n'));
  }

  function updateError(key) {
    var rec = boards.get(key);
    if (!rec) return;
    updateWarning(key);
    var errors = boardErrors(key);
    rec.section.classList.toggle('kc-errored', errors.length > 0);
    if (state.selected === key || activeKey() === key) renderSidebar();
    var card = rec.error;
    var sig = errors.map(function (e) { return e.message; }).join('\n');
    if (card.dataset.sig === sig) return;
    card.dataset.sig = sig;
    card.textContent = '';
    card.hidden = errors.length === 0;
    if (!errors.length) return;

    var body = el('div', 'kc-error-card');
    body.setAttribute('role', 'alert');
    body.appendChild(el('strong', 'kc-error-title', 'Render error'));
    body.appendChild(el('p', 'kc-error-text', errors[0].message));
    if (errors.length > 1) body.appendChild(el('p', 'kc-error-more', 'More errors: ' + (errors.length - 1)));
    var actions = el('div', 'kc-error-actions');
    var button = function (cls, text, fn) {
      var b = el('button', 'kc-btn ' + cls, text);
      b.type = 'button';
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        fn(b);
      });
      actions.appendChild(b);
      return b;
    };
    if (store.hasComments) {
      button('kc-btn-primary kc-error-fix', store.mode === 'live' ? 'Ask the agent to fix it' : 'Report the error', function (b) {
        fixError(key, b);
      });
    } else {
      button('kc-error-copy', 'Copy error', function () { copyError(key); });
    }
    button('kc-error-retry', 'Retry', function () {
      rec.navigations = 0;
      mountBoard(key);
    });
    var badge = el('button', 'kc-error-badge', '!');
    badge.type = 'button';
    badge.setAttribute('aria-label', 'Render error in ' + titleOf(key) + ', zoom in');
    badge.addEventListener('click', function (e) {
      e.stopPropagation();
      selectBoard(key);
      state.autoFit = false;
      moveCamera(fitCamera(boardRect(key), 1), 280);
    });
    body.appendChild(actions);
    card.appendChild(body);
    card.appendChild(badge);
  }

  // --- frame messages --------------------------------------------------------------

  function onFrameMessage(key, msg, slot) {
    var rec = boards.get(key);
    if (!rec) return;
    var current = frames.slot(key) === slot;
    switch (msg.type) {
      case 'kc:error':
        if (msg.level === 'warn') {
          var board = boardRect(key);
          // In focus the frame is stretched to the window: this is not the board's measure.
          if (Math.abs(msg.check ? msg.height - board.h : msg.width - board.w) > 1) break;
          if (!slot.warnings) slot.warnings = {};
          slot.warnings[msg.check || 'width'] = msg.cleared ? '' : msg.message;
          if (current) {
            updateWarning(key);
            reportErrors(key);
          }
          break;
        }
        if (!slot.errors) slot.errors = [];
        if (slot.errors.length < 5 && !slot.errors.some(function (e) { return e.message === msg.message; })) {
          slot.errors.push({ message: msg.message, line: msg.line, timeout: msg.timeout === true });
        }
        if (current) {
          updateError(key);
          rec.section.classList.remove('kc-loading');
          reportErrors(key);
          scheduleView();
        }
        break;
      case 'kc:ready':
        if (current) boardReady(key);
        break;
      case 'kc:select':
        if (!current) break;
        if (msg.seq !== null) settleHit(msg.seq, key, msg);
        else if (state.commentMode && state.view === 'focused' && state.focus === key) {
          compose(key, msg.point || { x: msg.rect.x, y: msg.rect.y }, msg);
        }
        break;
      case 'kc:miss':
        if (!current) break;
        if (msg.seq !== null) settleHit(msg.seq, key, null);
        else if (state.commentMode && state.view === 'focused' && state.focus === key && msg.point) {
          compose(key, msg.point, null);
        }
        break;
      case 'kc:size':
        if (!current) break;
        rec.contentHeight = msg.h;
        if (msg.bg && msg.bg !== rec.bg) {
          rec.bg = msg.bg;
          if (state.selected === key || activeKey() === key) renderSidebar();
        }
        break;
      case 'kc:rects': {
        if (!current) break;
        var map = {};
        var moved = {};
        var anchors = {};
        msg.items.forEach(function (it) {
          var id = it.tid + ':' + it.path;
          map[id] = it.rects;
          anchors[id] = it;
          if (it.at !== undefined) moved[it.tid] = it.at;
        });
        rec.rects = map;
        rec.moved = moved;
        rec.scroll = msg.scroll;
        if (followAnchors(key, anchors)) refreshSelection();
        else {
          layoutOverlay();
          renderSidebar();
        }
        if (comments) comments.renderPins();
        break;
      }
      case 'kc:navigate':
        if (activeKey() === key) navigate(key, msg.href);
        break;
      case 'kc:escape':
        if (state.view === 'play' && state.play === key) exitPlay();
        break;
      case 'kc:key':
        // Keys are accepted only from the prototype in focus.
        if (state.view === 'focused' && state.focus === key) {
          handleKey({ key: msg.key, code: msg.code, shiftKey: msg.shiftKey, target: doc.body, preventDefault: function () {} });
        }
        break;
      default:
        break;
    }
  }

  /**
   * The selection is held by the node, not by the number: after a template edit tid:path
   * are rewritten, lost elements are dropped. true means the selection changed.
   */
  function followAnchors(key, anchors) {
    var changed = false;
    var rec = boards.get(key);
    state.selection.elements = state.selection.elements.filter(function (e) {
      var a = e.board === key ? anchors[e.tid + ':' + e.path] : null;
      if (!a) return true;
      if (a.lost) {
        changed = true;
        return false;
      }
      if (a.at !== undefined && a.atPath) {
        rec.rects[a.at + ':' + a.atPath] = a.rects;
        e.tid = a.at;
        e.path = a.atPath;
        changed = true;
      }
      return true;
    });
    return changed;
  }

  function boardReady(key) {
    var rec = boards.get(key);
    if (!rec) return;
    rec.section.classList.remove('kc-loading');
    var slot = frames.slot(key);
    if (slot) slot.iframe.setAttribute('tabindex', activeKey() === key ? '0' : '-1');
    frames.send(key, { type: 'kc:mode', mode: frameMode(key) });
    if (state.props[key]) frames.send(key, { type: 'kc:props', values: state.props[key] });
    rec.watched = null;
    watchTargets(key);
    refreshElements(key);
    updateError(key);
    reportErrors(key);
    scheduleView();
    // A fresh frame (restart, file edit) gets the keyboard again if it is not
    // on the Play panel: an agent edit must not pull focus from under a button.
    if (state.view === 'play' && state.play === key && !$('kc-playbar').contains(doc.activeElement)) focusPlayFrame();
  }

  function navigate(from, href) {
    var to = KC.resolveLink(from, href);
    if (!to) return;
    if (to.external) {
      // The artboard does not open tabs itself: a person confirms the navigation.
      // The real domain is at the end of the name: a long name is cut from the start.
      var host = to.host.length > 64 ? '…' + to.host.slice(-63) : to.host;
      toast('The artboard suggests opening ' + host, 'info', {
        label: 'Open',
        run: function () { win.open(to.external, '_blank', 'noopener,noreferrer'); },
      });
      return;
    }
    if (!entryOf(to.board)) toast('No artboard ' + KC.truncate(to.board || href, 80), 'error');
    else if (state.view === 'play') playBoard(to.board);
    else focusBoard(to.board);
  }

  // --- props ---------------------------------------------------------------------------

  function inspectedBoard() {
    var key = state.view === 'focused' ? state.focus : state.selected;
    var rec = key && boards.get(key);
    if (!rec) return null;
    return { key: key, title: titleOf(key), props: rec.props, tweaks: state.props[key] };
  }

  function setProp(key, name, value) {
    if (!state.props[key]) state.props[key] = {};
    state.props[key][name] = value;
    var patch = {};
    patch[name] = value;
    frames.send(key, { type: 'kc:props', values: patch });
    if (inspector) inspector.sync();
  }

  function resetProp(key, name) {
    var rec = boards.get(key);
    if (!rec || !state.props[key]) return;
    delete state.props[key][name];
    var def = rec.props.meta[name];
    if (def) {
      var patch = {};
      patch[name] = def.default;
      frames.send(key, { type: 'kc:props', values: patch });
    }
  }

  function copyText(text, message) {
    var done = function () { toast(message || 'Copied'); };
    var fallback = function () {
      var area = el('textarea', 'kc-offscreen-input');
      area.value = text;
      doc.body.appendChild(area);
      area.select();
      var ok = false;
      try {
        ok = doc.execCommand('copy');
      } catch (e) {
        ok = false;
      }
      doc.body.removeChild(area);
      if (ok) done();
      else toast('Could not copy', 'error');
    };
    var clipboard = win.navigator && win.navigator.clipboard;
    if (clipboard && typeof clipboard.writeText === 'function') {
      try {
        var p = clipboard.writeText(text);
        if (p && p.then) p.then(done, fallback);
        else done();
        return;
      } catch (e) {
        /* fall back to the alternative path */
      }
    }
    fallback();
  }

  function copyDefaults(key) {
    var rec = boards.get(key);
    var json = JSON.stringify(KC.defaultsPayload(rec ? rec.props.meta : {}, state.props[key]));
    copyText(json);
    return json;
  }

  function sendDefaults(key) {
    var rec = boards.get(key);
    if (!rec) return Promise.resolve();
    return comments.createAndSend(KC.defaultsComment(key, KC.defaultsPayload(rec.props.meta, state.props[key])));
  }

  /** A link to a board: the viewer address with #artboard-… (in live, without the token). */
  function copyBoardLink(key) {
    if (!entryOf(key)) return null;
    var link = win.location.href.split('#')[0] + '#artboard-' + encodeURIComponent(key);
    copyText(link, store.mode === 'live' ? 'Link copied, it will open where the canvas is already open' : 'Link copied');
    return link;
  }

  // --- pages and focus -------------------------------------------------------------

  function renderPages() {
    var nav = $('kc-pages');
    nav.textContent = '';
    var list = pages();
    nav.hidden = list.length === 0;
    list.forEach(function (p) {
      var tab = el('button', 'kc-page', typeof p.name === 'string' && p.name ? p.name : p.id);
      tab.type = 'button';
      tab.dataset.page = p.id;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(p.id === state.page));
      tab.tabIndex = p.id === state.page ? 0 : -1;
      tab.addEventListener('click', function () { setPage(p.id); });
      nav.appendChild(tab);
    });
  }

  function setPage(id, opts) {
    if (!pages().some(function (p) { return p.id === id; }) || id === state.page) return;
    if (state.view === 'canvas') pageCameras[state.page] = state.camera;
    state.page = id;
    state.selection = { boards: [], elements: [] };
    state.selected = null;
    if (comments) comments.closeComposer();
    syncBoards();
    renderNotes();
    renderPages();
    refreshSelection();
    if (opts && opts.keepCamera) return;
    if (pageCameras[id]) {
      state.autoFit = false;
      moveCamera(pageCameras[id], 0);
    } else fitAll(0);
    crossfade();
  }

  function focusLayout(key) {
    var s = stageSize();
    var b = boardRect(key);
    var entry = entryOf(key);
    var rec = boards.get(key);
    var top = isMobile() ? 60 : FOCUS_TOP;
    var bottom = isMobile() ? 72 : 0;
    // Open panels must not cover the prototype (on a phone they are sheets).
    var side = isMobile() ? { x: 0, w: s.w } : viewArea();
    var area = { x: side.x, y: top, w: side.w, h: Math.max(s.h - top - bottom, 120) };
    if (entry.expand === 'fill') {
      return { size: { w: area.w, h: area.h }, camera: { x: area.x - b.x, y: top - b.y, z: 1 } };
    }
    var preview = rec.props.preview;
    var natural = preview || { w: b.w, h: b.h };
    var camera = KC.fitRect({ x: b.x, y: b.y, w: natural.w, h: natural.h }, area, isMobile() ? 8 : 24, 1);
    return { size: { w: natural.w, h: natural.h }, camera: camera };
  }

  function applyViewClasses() {
    var active = activeKey();
    boards.forEach(function (rec, key) {
      var target = active === key;
      rec.section.classList.toggle('kc-focus-target', target);
      rec.section.classList.toggle('kc-play-fill', target && state.view === 'play' && entryOf(key).expand === 'fill');
      rec.ui.classList.toggle('kc-focus-target', target);
      Array.prototype.forEach.call(rec.section.querySelectorAll('iframe'), function (frame) {
        frame.setAttribute('tabindex', target ? '0' : '-1');
      });
      frames.send(key, { type: 'kc:mode', mode: frameMode(key) });
    });
    var list = pageKeys();
    if (state.view === 'focused') {
      $('kc-focus-label').textContent = titleOf(state.focus) + ' · ' + (list.indexOf(state.focus) + 1) + '/' + list.length;
      $('kc-prev').disabled = $('kc-next').disabled = list.length < 2;
    }
  }

  /** The size of the focused board's frame is animated together with the camera. */
  function resizeTween(key, from, to) {
    return function (t) {
      var rec = boards.get(key);
      if (!rec) return;
      rec.size = t >= 1 && !to.keep ? null : { w: from.w + (to.w - from.w) * t, h: from.h + (to.h - from.h) * t };
      sizeSection(key);
    };
  }

  /** The keyboard must not stay in a frame or panel that leaves the screen. */
  function releaseFrameFocus(keep) {
    var active = doc.activeElement;
    if (!active) return;
    var leaving = active.tagName === 'IFRAME' && active.dataset.board !== keep;
    if (!leaving && !$('kc-playbar').contains(active)) return;
    active.blur();
    var stage = $('kc-stage');
    // Focus is moved by the program, not Tab: a ring around the whole scene is not needed.
    stage.classList.add('kc-quiet-focus');
    stage.addEventListener('blur', function () { stage.classList.remove('kc-quiet-focus'); }, { once: true });
    stage.focus({ preventScroll: true });
  }

  function focusBoard(key, opts) {
    var o = opts || {};
    if (!entryOf(key)) return;
    if (state.view === 'play') closePlay({ instant: true });
    var wasFocused = state.view === 'focused';
    var previous = state.focus;
    // The return camera belongs to the page the focus was entered from.
    // A frame still returning from Play hands the camera to its target.
    if (!wasFocused) {
      returnCamera = { camera: anim && anim.morph ? anim.target : state.camera, autoFit: state.autoFit, page: state.page };
    }
    if (pageOf(key) !== state.page) setPage(pageOf(key), { keepCamera: true });
    var from = shownRect(key);
    stopAnimation();
    if (wasFocused && previous !== key && boards.get(previous)) {
      boards.get(previous).size = null;
      sizeSection(previous);
    }
    comments && comments.closeComposer();
    releaseFrameFocus(key);
    // On a phone a bottom sheet would cover half of the artboard the focus is for.
    if (!wasFocused && isMobile() && state.sidebar) setSidebar(false);
    state.view = 'focused';
    state.focus = key;
    state.selected = key;
    state.selection = { boards: [], elements: [] };
    doc.body.dataset.view = 'focused';
    var layout = focusLayout(key);
    layout.size.keep = true;
    refreshSelection();
    applyViewClasses();
    var instant = o.instant || wasFocused;
    moveCamera(layout.camera, instant ? 0 : 360, resizeTween(key, from, layout.size));
    if (wasFocused) crossfade();
    if (o.push !== false) pushHash('#artboard-' + encodeURIComponent(key));
  }

  function exitFocus(opts) {
    var o = opts || {};
    if (state.view !== 'focused') return false;
    var key = state.focus;
    var rec = boards.get(key);
    var from = rec ? shownRect(key) : null;
    stopAnimation();
    comments && comments.closeComposer();
    releaseFrameFocus(null);
    state.view = 'canvas';
    state.focus = null;
    doc.body.dataset.view = 'canvas';
    var to = rec ? boardRect(key) : null;
    applyViewClasses();
    if (rec) {
      state.selection = { boards: [key], elements: [] };
      state.selected = key;
    }
    refreshSelection();
    moveCamera(takeReturnCamera(), o.instant ? 0 : 320, rec ? resizeTween(key, from, to) : null);
    if (o.push !== false) pushHash('');
    return true;
  }

  /** The canvas camera after focus: the one it was entered with, otherwise the fitted canvas. */
  function takeReturnCamera() {
    var back = returnCamera;
    returnCamera = null;
    var target = null;
    if (back && back.page === state.page) target = back.autoFit ? null : back.camera;
    else target = pageCameras[state.page] || null;
    state.autoFit = !target;
    if (target) return target;
    var bounds = contentBounds();
    return bounds ? fitCamera(bounds, 1) : { x: 0, y: 0, z: 1 };
  }

  function focusStep(delta) {
    var list = pageKeys();
    if (list.length < 2) return;
    var i = list.indexOf(state.focus);
    focusBoard(list[(i + delta + list.length) % list.length]);
  }

  function pushHash(hash, data) {
    state.hash = hash;
    if ((win.location.hash || '') === hash) return;
    try {
      win.history.pushState(data || null, '', hash || win.location.pathname + win.location.search);
    } catch (e) {
      /* file:// in some browsers */
    }
  }

  function replaceHash(hash) {
    state.hash = hash;
    if ((win.location.hash || '') === hash) return;
    try {
      win.history.replaceState(null, '', hash || win.location.pathname + win.location.search);
    } catch (e) {
      /* file:// in some browsers */
    }
  }

  /** Address → view. One history step brings both popstate and hashchange. */
  function applyHash(opts) {
    if (!state.data) return;
    if (leaving) {
      arrive();
      return;
    }
    var hash = win.location.hash || '';
    if (hash === state.hash) return;
    state.hash = hash;
    var at = KC.parseHash(hash);
    if (at && !entryOf(at.key)) at = null;
    if (at && at.view === 'play') {
      playBoard(at.key, { push: false, instant: !!(opts && opts.instant) });
      return;
    }
    if (state.view === 'play') {
      // The address is the one entered from: exactly the previous view is returned.
      var back = playReturn.hash === hash;
      closePlay({ instant: !back });
      if (back && hashFits(hash)) return;
    }
    if (at) {
      if (!(state.view === 'focused' && state.focus === at.key)) focusBoard(at.key, { push: false });
    } else if (state.view === 'focused') exitFocus({ push: false });
  }

  // --- Play --------------------------------------------------------------------------
  // The board as a product: the same live frame on the whole window, without the editor interface.

  /** The screen rectangle for the artboard: without phone cutouts and the panel strip. */
  function playArea() {
    var s = stageSize();
    var safe = $('kc-play-safe');
    var bar = $('kc-playbar');
    var x = safe.offsetLeft || 0;
    var y = safe.offsetTop || 0;
    // Without layout (jsdom) all sizes are zero.
    var bottom = bar.offsetHeight ? bar.offsetTop - PLAY_GAP : y + (safe.offsetHeight || s.h) - PLAY_BAR;
    return { x: x, y: y, w: safe.offsetWidth || s.w, h: Math.max(bottom - y, 120) };
  }

  /** PAGE fills the area, a fixed-size board is fitted into it no larger than 1×. */
  function playLayout(key) {
    var area = playArea();
    var b = boardRect(key);
    if (entryOf(key).expand === 'fill') {
      return { size: { w: area.w, h: area.h }, camera: { x: area.x - b.x, y: area.y - b.y, z: 1 } };
    }
    var natural = boards.get(key).props.preview || { w: b.w, h: b.h };
    var camera = KC.fitRect({ x: b.x, y: b.y, w: natural.w, h: natural.h }, area, isMobile() ? 8 : 24, 1);
    return { size: { w: natural.w, h: natural.h }, camera: camera };
  }

  function screenFrame(key) {
    return { rect: KC.rectToScreen(state.camera, shownRect(key)), z: state.camera.z };
  }

  /**
   * The frame unfolds from its rectangle on screen (`from`) to the target: camera
   * `camera` and size `size` (null means the board size from canvas.json).
   */
  function morph(key, from, camera, size, duration) {
    var rec = boards.get(key);
    var b = boardRect(key);
    var end = size || b;
    var to = { rect: KC.rectToScreen(camera, { x: b.x, y: b.y, w: end.w, h: end.h }), z: camera.z };
    moveCamera(camera, duration, function (k) {
      rec.size = k >= 1 ? size : KC.morphFrame(from, to, k, b).size;
      sizeSection(key);
    }, {
      ease: easePlay,
      quiet: true,
      path: function (k) { return k >= 1 ? camera : KC.morphFrame(from, to, k, b).camera; },
    });
  }

  /** Reduced motion in Play: no animation, CSS transitions of the view change are muted too. */
  function holdStill() {
    if (!reducedMotion()) return;
    doc.body.classList.add('kc-still');
    raf(function () {
      raf(function () { doc.body.classList.remove('kc-still'); });
    });
  }

  function focusPlayFrame() {
    if (state.view !== 'play') return;
    var slot = frames.slot(state.play);
    if (!slot) return;
    slot.iframe.setAttribute('tabindex', '0');
    // Focus given before the document loaded does not reach inside the frame, and a repeated
    // focus() on an already active iframe does nothing: it is removed and set again.
    if (slot.ready && slot.focusedEarly && doc.activeElement === slot.iframe) slot.iframe.blur();
    slot.focusedEarly = !slot.ready;
    slot.iframe.focus({ preventScroll: true });
  }

  /** The Play history entry of this document, or null. */
  function playEntry() {
    var s = win.history.state;
    return s && s.kcDoc === docId ? s : null;
  }

  /** Marks the current history entry without changing the address: it was not created by us. */
  function markEntry(entry) {
    try {
      win.history.replaceState(entry, '', win.location.href);
    } catch (e) {
      /* file:// in some browsers */
    }
  }

  /** Whether the current view matches the address entered from (without a board, any, and launch). */
  function hashFits(hash) {
    var at = KC.parseHash(hash);
    return !at || (state.view === 'focused' && state.focus === at.key);
  }

  /** history.go after exit completed: the address is brought to the view, a deferred entry is run. */
  function arrive() {
    var done = leaving;
    leaving = null;
    if (done.rewrite) replaceHash(done.hash);
    else state.hash = done.hash;
    if (done.next) playBoard(done.next);
  }

  /** Entering Play or moving to another board inside it. */
  function playBoard(key, opts) {
    var o = opts || {};
    if (!entryOf(key)) return;
    // The previous exit is still walking the history: an entry on top of this transition would be lost.
    if (leaving) {
      leaving.next = key;
      return;
    }
    var playing = state.view === 'play';
    if (playing && state.play === key) {
      focusPlayFrame();
      return;
    }
    // There is somewhere to unfold from only if the board is on the shown page.
    var from = !playing && !o.instant && pageOf(key) === state.page ? screenFrame(key) : null;
    var previous = activeKey();
    // A camera in motion (exit from Play, "Fit") returns to its target, not halfway.
    var resting = anim ? anim.target : state.camera;
    stopAnimation();
    var mine = o.push === false ? playEntry() : null;
    if (!playing) {
      var here = state.view === 'focused' ? '#artboard-' + encodeURIComponent(state.focus) : '';
      playReturn = {
        view: state.view, focus: state.focus, page: state.page, camera: resting, autoFit: state.autoFit,
        selection: state.selection, selected: state.selected, stage: stageSize(),
        hash: o.push !== false ? win.location.hash || '' : mine ? mine.kcFrom : here,
        entry: null,
      };
      if (state.commentMode) setCommentMode(false);
      comments.closeComposer();
      setHelp(false);
      hideToast();
    }
    releaseFrameFocus(key);
    if (previous && previous !== key && boards.get(previous)) {
      boards.get(previous).size = null;
      sizeSection(previous);
    }
    if (pageOf(key) !== state.page) setPage(pageOf(key), { keepCamera: true });
    state.view = 'play';
    state.play = key;
    state.selection = { boards: [], elements: [] };
    state.selected = null;
    doc.body.dataset.view = 'play';
    $('kc-play-title').textContent = titleOf(key);
    boards.forEach(function (rec, k) { frames.send(k, { type: 'kc:highlight', tid: null }); });
    refreshSelection();
    applyViewClasses();
    // Entry mark: kcDepth is how many entries back Play started, kcRoot is whether the
    // start itself is already Play (a direct address), not a view entered from.
    var last = playReturn.entry;
    playReturn.entry = mine || {
      kcDoc: docId,
      kcDepth: last ? last.kcDepth + 1 : o.push !== false ? 1 : 0,
      kcRoot: last ? last.kcRoot : o.push === false,
      kcFrom: playReturn.hash,
    };
    if (o.push !== false) pushHash('#play-' + encodeURIComponent(key), playReturn.entry);
    else if (!mine) markEntry(playReturn.entry);
    holdStill();
    var layout = playLayout(key);
    if (from) morph(key, from, layout.camera, layout.size, PLAY_IN);
    else {
      relayoutPlay();
      if (playing && !reducedMotion()) crossfade();
    }
    focusPlayFrame();
  }

  function relayoutPlay() {
    var rec = boards.get(state.play);
    if (!rec) return;
    stopAnimation();
    var layout = playLayout(state.play);
    rec.size = layout.size;
    sizeSection(state.play);
    applyViewClasses();
    setCamera(layout.camera);
  }

  /** Removes Play and returns the previous view; leaves history alone. */
  function closePlay(opts) {
    var o = opts || {};
    if (state.view !== 'play') return false;
    var key = state.play;
    var back = playReturn;
    var rec = boards.get(key);
    var from = rec && !o.instant ? screenFrame(key) : null;
    stopAnimation();
    releaseFrameFocus(null);
    // The artboard's offer to open a link and its errors stay in Play.
    hideToast();
    if (rec) {
      rec.size = null;
      sizeSection(key);
    }
    // While the view is still Play, a page change will not remember the Play camera as the canvas camera.
    if (back.page !== state.page && pages().some(function (p) { return p.id === back.page; })) {
      setPage(back.page, { keepCamera: true });
      from = null;
    }
    var focus = back.view === 'focused' && entryOf(back.focus) ? back.focus : null;
    var lost = back.view === 'focused' && !focus;
    playReturn = null;
    state.play = null;
    state.view = focus ? 'focused' : 'canvas';
    state.focus = focus;
    doc.body.dataset.view = state.view;
    state.selection = {
      boards: back.selection.boards.filter(entryOf),
      elements: back.selection.elements.filter(function (e) { return entryOf(e.board); }),
    };
    state.selected = back.selected && entryOf(back.selected) ? back.selected : null;
    refreshSelection();
    applyViewClasses();
    holdStill();
    var camera = back.camera;
    var size = null;
    if (focus) {
      var layout = focusLayout(focus);
      camera = layout.camera;
      size = layout.size;
    } else if (lost) {
      // The focus board was deleted while playing: as when leaving focus.
      camera = takeReturnCamera();
    } else {
      state.autoFit = back.autoFit;
      var s = stageSize();
      // The window changed while playing: the fitted canvas is fitted again.
      if (back.autoFit && (s.w !== back.stage.w || s.h !== back.stage.h) && contentBounds()) {
        camera = fitCamera(contentBounds(), 1);
      }
    }
    if (from && (!focus || focus === key)) morph(key, from, camera, size, PLAY_OUT);
    else {
      moveCamera(camera, 0, focus ? function () {
        boards.get(focus).size = size;
        sizeSection(focus);
      } : null);
      if (!o.instant && !reducedMotion()) crossfade();
    }
    return true;
  }

  /** Exit by button or Esc: the view is as before entry, Play history entries removed. */
  function exitPlay(opts) {
    if (state.view !== 'play') return false;
    var entry = playEntry();
    var hash = playReturn.hash;
    closePlay(opts);
    // The view may have diverged from the entry address: the focus board was deleted, entry by a history jump.
    var stale = !hashFits(hash);
    if (stale) hash = state.view === 'focused' ? '#artboard-' + encodeURIComponent(state.focus) : '';
    if (entry && entry.kcDepth > 0) {
      leaving = { hash: hash, rewrite: stale || entry.kcRoot, next: null };
      win.history.go(-entry.kcDepth);
    } else replaceHash(hash);
    return true;
  }

  /** The same board with a fresh state; the old frame is visible until the new one is ready. */
  function restartPlay() {
    if (state.view !== 'play') return;
    boards.get(state.play).navigations = 0;
    mountBoard(state.play);
    focusPlayFrame();
  }

  function launchBoard() {
    var l = canvasData().launch;
    if (!KC.isObject(l) || l.view !== 'focused') return null;
    return typeof l.file === 'string' && entryOf(l.file) ? l.file : null;
  }

  // --- view-state --------------------------------------------------------------------

  var lastView = '';
  function viewState() {
    var stage = stageSize();
    var screen = { x: 0, y: 0, w: stage.w, h: stage.h };
    var keys = pageKeys();
    return KC.buildViewState({
      // Contract §4 knows canvas and focused: for the agent, Play is the same board, large.
      mode: state.view === 'canvas' ? 'canvas' : 'focused',
      pages: pages(),
      page: state.page,
      visible: activeKey()
        ? [activeKey()]
        : keys.filter(function (k) { return KC.rectsIntersect(KC.rectToScreen(state.camera, boardRect(k)), screen); }),
      selectedBoards: state.selection.boards,
      elements: state.selection.elements,
      errored: keys
        .map(function (k) { var e = boardErrors(k)[0]; return e ? { board: k, message: e.message } : null; })
        .filter(Boolean),
    });
  }

  var postView = debounce(function () {
    if (!store || store.mode !== 'live' || !state.data) return;
    var vs = viewState();
    var sig = JSON.stringify(vs);
    if (sig === lastView) return;
    lastView = sig;
    store.postView(vs).catch(function () { lastView = ''; });
  }, 500);

  function scheduleView() {
    if (store && store.mode === 'live') postView();
  }

  // --- chrome: toasts, panels, theme, help -------------------------------------------

  var toastTimer = 0;
  function hideToast() {
    if (toastTimer) win.clearTimeout(toastTimer);
    $('kc-toast').classList.remove('kc-show');
  }
  function toast(text, tone, action) {
    var box = $('kc-toast');
    box.textContent = '';
    box.dataset.tone = tone || 'info';
    box.appendChild(el('span', 'kc-toast-text', text));
    if (action) {
      var b = el('button', 'kc-toast-action', action.label);
      b.type = 'button';
      b.addEventListener('click', function () {
        hideToast();
        action.run();
      });
      box.appendChild(b);
    }
    box.classList.add('kc-show');
    if (toastTimer) win.clearTimeout(toastTimer);
    toastTimer = win.setTimeout(hideToast, action ? 8000 : tone === 'error' ? 7000 : 3200);
  }

  function setSidebar(open) {
    var next = !!open;
    var changed = next !== state.sidebar;
    state.sidebar = next;
    var node = $('kc-panel');
    node.dataset.open = String(next);
    node.style.transform = '';
    $('kc-panel-toggle').setAttribute('aria-expanded', String(next));
    if (sidebar) sidebar.syncToggle();
    doc.body.classList.toggle('kc-sidebar-open', next);
    if (!changed || !state.data) return;
    if (state.view === 'focused') relayoutFocus();
    // In Play the panel is hidden and does not change the layout.
    else if (state.view === 'canvas') {
      if (state.autoFit) fitAll(240);
      else applyCamera();
    }
  }

  function listShown() {
    var view = $('kc-panel').dataset.state;
    return view === 'list' || view === 'boards';
  }

  /** The button and [: canvas comments (in focus, this board's comments). */
  function toggleComments() {
    if (!store.hasComments) return;
    if (state.view === 'focused') {
      if (state.sidebar && !$('kc-view-list').hidden) setSidebar(false);
      else {
        state.selection = { boards: [], elements: [] };
        refreshSelection();
        sidebar.showComments(state.focus);
        setSidebar(true);
      }
    } else if (state.sidebar && listShown()) setSidebar(false);
    else {
      clearSelection();
      setSidebar(true);
    }
  }

  function applyTheme(theme) {
    state.theme = THEMES.indexOf(theme) === -1 ? 'auto' : theme;
    var root = doc.documentElement;
    if (state.theme === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', state.theme);
    var b = $('kc-theme');
    b.dataset.theme = state.theme;
    b.setAttribute('aria-label', 'Theme: ' + THEME_NAMES[state.theme]);
    b.title = 'Theme: ' + THEME_NAMES[state.theme];
  }

  function cycleTheme() {
    applyTheme(THEMES[(THEMES.indexOf(state.theme) + 1) % THEMES.length]);
    try {
      win.localStorage.setItem('kc-theme', state.theme);
    } catch (e) {
      /* private mode */
    }
    toast('Theme: ' + THEME_NAMES[state.theme]);
  }

  var helpReturn = null;
  function setHelp(open) {
    var h = $('kc-help');
    if (open === !h.hidden) return;
    h.hidden = !open;
    if (open) {
      helpReturn = doc.activeElement;
      $('kc-help-close').focus();
    } else if (helpReturn && helpReturn.focus) helpReturn.focus();
  }

  function setLiveStatus(status) {
    var was = state.live;
    state.live = status;
    var node = $('kc-live');
    node.hidden = store.mode !== 'live';
    node.dataset.status = status;
    var text = { connecting: 'connecting', live: 'live', reconnecting: 'reconnecting', lost: 'no connection' }[status] || status;
    $('kc-live-text').textContent = text;
    node.title = status === 'lost' ? 'The server is not responding. Restart it: design_init' : 'Live update status';
    if (status === 'lost' && was !== 'lost') toast('No connection to the canvas server. Restart it: design_init', 'error');
  }

  // --- data and live -----------------------------------------------------------------

  function showLoading(text, retry) {
    var box = $('kc-loading');
    box.hidden = !text;
    $('kc-loading-text').textContent = text || '';
    var b = $('kc-loading-retry');
    b.hidden = !retry;
    b.onclick = retry || null;
  }

  function applyData(data, changedAssets) {
    var first = !state.data;
    var old = state.data;
    state.data = data;
    $('kc-title').textContent = data.title;
    doc.title = data.title;

    var list = pages();
    if (!list.length) state.page = null;
    else if (!list.some(function (p) { return p.id === state.page; })) {
      var l = canvasData().launch;
      var wanted = first && KC.isObject(l) ? l.page : null;
      state.page = list.some(function (p) { return p.id === wanted; }) ? wanted : list[0].id;
    }

    // A changed asset remounts the boards that reference it (or all).
    var changed = {};
    if (changedAssets && changedAssets.length && old) {
      var keys = allKeys();
      changedAssets.forEach(function (path) {
        var users = path === '*' ? [] : keys.filter(function (k) { return (sourceOf(k) || '').indexOf(path) !== -1; });
        (users.length ? users : keys).forEach(function (k) { changed[k] = true; });
      });
    }

    syncBoards(changed);
    renderNotes();
    renderPages();
    KC.renderTokens(doc, $('kc-tokens'), $('kc-tokens-body'), data.tokens);

    var sel = state.selection;
    sel.boards = sel.boards.filter(entryOf);
    sel.elements = sel.elements.filter(function (e) { return entryOf(e.board); });
    if (state.selected && !entryOf(state.selected)) state.selected = null;
    pinOffsets = old ? pinOffsets : {};

    if (state.view === 'focused') {
      if (!entryOf(state.focus)) exitFocus({ instant: true });
      else relayoutFocus();
    } else if (state.view === 'play') {
      if (!entryOf(state.play)) exitPlay({ instant: true });
      else {
        if (pageOf(state.play) !== state.page) setPage(pageOf(state.play), { keepCamera: true });
        $('kc-play-title').textContent = titleOf(state.play);
        relayoutPlay();
      }
    }
    refreshSelection();
    if (comments) comments.renderPins();
    if (first) {
      fitAll(0);
      var hashed = /^#(artboard|play)-/.test(win.location.hash);
      var launch = hashed ? null : launchBoard();
      if (launch) {
        focusBoard(launch, { push: false, instant: true });
        state.hash = win.location.hash || '';
      } else applyHash({ instant: true });
      crossfade();
    } else applyCamera();
  }

  function relayoutFocus() {
    var rec = boards.get(state.focus);
    if (!rec) return;
    var layout = focusLayout(state.focus);
    rec.size = layout.size;
    sizeSection(state.focus);
    applyViewClasses();
    setCamera(layout.camera);
  }

  var pendingAssets = [];
  var loadGeneration = 0;
  function reload(retry) {
    var mine = ++loadGeneration;
    // Assets known at the start of the request are taken only by the current response.
    var known = pendingAssets.length;
    return store.load().then(
      function (data) {
        if (mine !== loadGeneration) return;
        showLoading('');
        applyData(data, pendingAssets.splice(0, known));
      },
      function (err) {
        if (!state.data) showLoading(loadError(err), typeof retry === 'function' ? retry : reload);
        // 422: canvas.json is being written right now. Keep the previous state until the next event.
        else if (err.status !== 422) toast('Could not update the canvas' + (err.status ? ' (HTTP ' + err.status + ')' : ''), 'error');
        if (err.status === 422 && !state.data) connect();
      },
    );
  }
  var scheduleReload = debounce(reload, 120);

  function loadError(err) {
    if (err && err.status === 422) return 'canvas.json is unreadable right now. The canvas will open as soon as the file is whole.';
    if (err && (err.status === 401 || err.status === 403)) {
      return 'No access to the canvas. Open the link from design_init again.';
    }
    return 'Could not load the canvas' + (err && err.status ? ' (HTTP ' + err.status + ')' : '') + '. Restart it: design_init.';
  }

  function connect() {
    if (connection) return;
    setLiveStatus('connecting');
    connection = store.connect({
      onStatus: setLiveStatus,
      onEvent: function (e) {
        if (e.type === 'hello') {
          // After a (re)connect events may have been missed. A different version means
          // unknown assets changed too: all boards are remounted.
          if (state.data && state.data.version !== null && e.version !== state.data.version) pendingAssets.push('*');
          scheduleReload();
          comments.refresh();
        } else if (e.type === 'file') {
          if (e.kind === 'asset') pendingAssets.push(e.path);
          scheduleReload();
        } else if (e.type === 'comments') comments.refresh();
      },
    });
  }

  /** The first load of the live canvas; after it, comments and SSE. */
  function start() {
    return reload(start).then(function () {
      if (!state.data) return;
      comments.refresh();
      connect();
    });
  }

  // --- input -------------------------------------------------------------------------------

  function isTyping(t) {
    return !!t && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) ||
      (t.tagName === 'INPUT' && !/^(checkbox|radio|button|submit)$/.test(t.type)));
  }

  function handleKey(e) {
    if (!state.data) return;
    var key = e.key;
    // A held Esc exits one step, not everything at once.
    if (key === 'Escape' && e.repeat) {
      e.preventDefault();
      return;
    }
    // There is no editor in Play: of the host keys only exit remains.
    if (state.view === 'play') {
      if (key === 'Escape') {
        e.preventDefault();
        exitPlay();
      }
      return;
    }
    var help = $('kc-help');
    if (!help.hidden) {
      if (key === 'Escape' || key === '?') {
        e.preventDefault();
        setHelp(false);
      } else if (key === 'Tab') {
        e.preventDefault();
        $('kc-help-close').focus();
      }
      return;
    }
    if (key === 'Escape') {
      e.preventDefault();
      if (comments.closeComposer()) return;
      if (state.commentMode) setCommentMode(false);
      else if (state.view === 'focused') exitFocus();
      else if (!clearSelection() && isMobile()) setSidebar(false);
      return;
    }
    if (isTyping(e.target) || e.metaKey || e.ctrlKey) return;
    if (e.altKey) {
      if ((key === 'ArrowUp' || key === 'ArrowDown') && stepElement(key === 'ArrowDown' ? 1 : -1)) e.preventDefault();
      return;
    }
    var onControl = e.target && e.target.closest && e.target.closest('button, a, input, [role="tab"]');
    if (key === ' ' || e.code === 'Space') {
      if (!onControl) {
        e.preventDefault();
        spaceDown = true;
        doc.body.classList.add('kc-space');
      }
      return;
    }
    if (e.shiftKey && (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit0')) {
      e.preventDefault();
      if (e.code === 'Digit1') fitAll(250);
      else if (e.code === 'Digit2') fitSelection(250);
      else zoomTo(1, null, 250);
      return;
    }
    if (key === 'c' || key === 'C' || (e.code === 'KeyC' && !e.shiftKey)) {
      if (store.hasComments) {
        e.preventDefault();
        setCommentMode(!state.commentMode);
      }
    } else if (key === '?') {
      e.preventDefault();
      setHelp(true);
    } else if (key === ']' || e.code === 'BracketRight') {
      e.preventDefault();
      setSidebar(!state.sidebar);
    } else if (key === '[' || e.code === 'BracketLeft') {
      e.preventDefault();
      toggleComments();
    } else if (e.code === 'KeyL' || key === 'l' || key === 'L') {
      var linked = state.view === 'focused' ? state.focus : state.selected;
      if (linked) {
        e.preventDefault();
        copyBoardLink(linked);
      }
    } else if (e.code === 'KeyP' || key === 'p' || key === 'P') {
      var playable = activeKey() || state.selected;
      if (playable) {
        e.preventDefault();
        playBoard(playable);
      }
    } else if (state.view === 'canvas' && (e.code === 'KeyF' || key === 'f' || key === 'F')) {
      if (state.selected) {
        e.preventDefault();
        focusBoard(state.selected);
      }
    } else if (state.view === 'focused') {
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        e.preventDefault();
        focusStep(key === 'ArrowRight' ? 1 : -1);
      }
    } else if (/^Arrow/.test(key)) {
      if (e.target && e.target.closest && e.target.closest('.kc-panel, [role="tablist"]')) return;
      e.preventDefault();
      var step = e.shiftKey ? 256 : 64;
      panBy(key === 'ArrowLeft' ? step : key === 'ArrowRight' ? -step : 0,
        key === 'ArrowUp' ? step : key === 'ArrowDown' ? -step : 0);
    } else if (key === '+' || key === '=') {
      e.preventDefault();
      zoomTo(state.camera.z * 1.25, null, 160);
    } else if (key === '-' || key === '_') {
      e.preventDefault();
      zoomTo(state.camera.z / 1.25, null, 160);
    }
  }

  function scrollsNote(target, dy) {
    var note = target && target.closest ? target.closest('.kc-note-sticky') : null;
    if (!note || note.scrollHeight <= note.clientHeight) return false;
    return dy < 0 ? note.scrollTop > 0 : note.scrollTop + note.clientHeight < note.scrollHeight - 1;
  }

  function wireStage() {
    var stage = $('kc-stage');

    stage.addEventListener('wheel', function (e) {
      var zoom = e.ctrlKey || e.metaKey;
      if (state.view !== 'canvas') {
        if (zoom) e.preventDefault();
        return;
      }
      var d = KC.wheelDelta(e);
      if (!zoom && scrollsNote(e.target, d.dy)) return;
      e.preventDefault();
      stopAnimation();
      markMoving();
      state.autoFit = false;
      if (zoom) setCamera(KC.zoomAt(state.camera, stagePoint(e), state.camera.z * KC.wheelZoomFactor(d.dy)));
      else if (e.shiftKey && !d.dx) panBy(-d.dy, 0);
      else panBy(-d.dx, -d.dy);
    }, { passive: false });

    // Safari on Mac delivers trackpad pinch as gestures, not as Ctrl+wheel.
    var gestureZoom = 1;
    var pointers = new Map();
    stage.addEventListener('gesturestart', function (e) {
      e.preventDefault();
      gestureZoom = state.camera.z;
    });
    stage.addEventListener('gesturechange', function (e) {
      e.preventDefault();
      if (pointers.size || state.view !== 'canvas') return;
      state.autoFit = false;
      setCamera(KC.zoomAt(state.camera, stagePoint(e), gestureZoom * e.scale));
    });

    var drag = null;
    var pinch = null;
    var lastTap = null;
    var momentum = 0;

    function stopMomentum() {
      if (momentum) caf(momentum);
      momentum = 0;
    }

    function startPinch() {
      var pts = Array.from(pointers.values());
      pinch = {
        dist: Math.max(Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), 1),
        mid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
        camera: state.camera,
      };
      if (drag) drag.moved = true;
    }

    stage.addEventListener('pointerdown', function (e) {
      stopMomentum();
      if (state.view !== 'canvas') return;
      if (e.target.closest && e.target.closest('.kc-error-card, .kc-error-badge, .kc-pin, #kc-empty')) return;
      var p = stagePoint(e);
      var forced = e.button === 1 || spaceDown;
      if (e.button !== 0 && e.button !== 1) return;
      stopAnimation();
      if (e.pointerType === 'touch') pointers.set(e.pointerId, p);
      if (pointers.size === 2) {
        startPinch();
        return;
      }
      suppressClick = false;
      drag = {
        id: e.pointerId, start: p, last: p, moved: false, forced: forced,
        touch: e.pointerType === 'touch', trail: [{ x: p.x, y: p.y, t: Date.now() }],
      };
      if (forced) {
        e.preventDefault();
        beginPan(e.pointerId);
      }
    });

    function beginPan(id) {
      if (!drag) return;
      drag.moved = true;
      doc.body.classList.add('kc-panning');
      try {
        stage.setPointerCapture(id);
      } catch (err) {
        /* the pointer is already released */
      }
    }

    win.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch' && pointers.has(e.pointerId)) pointers.set(e.pointerId, stagePoint(e));
      if (pinch && pointers.size >= 2) {
        var pts = Array.from(pointers.values());
        var dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        var mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        var zoomed = KC.zoomAt(pinch.camera, pinch.mid, pinch.camera.z * (dist / pinch.dist));
        state.autoFit = false;
        markMoving();
        setCamera({ x: zoomed.x + mid.x - pinch.mid.x, y: zoomed.y + mid.y - pinch.mid.y, z: zoomed.z });
        return;
      }
      if (!drag || e.pointerId !== drag.id) return;
      var p = stagePoint(e);
      if (!drag.moved) {
        if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < (drag.touch ? 10 : DRAG_THRESHOLD)) return;
        beginPan(e.pointerId);
        drag.last = p;
        panBy(p.x - drag.start.x, p.y - drag.start.y);
      } else {
        markMoving();
        panBy(p.x - drag.last.x, p.y - drag.last.y);
        drag.last = p;
      }
      drag.trail.push({ x: p.x, y: p.y, t: Date.now() });
      if (drag.trail.length > 5) drag.trail.shift();
    });

    function glide(vx, vy) {
      var prev = Date.now();
      var tick = function () {
        var now = Date.now();
        var dt = Math.min(now - prev, 40);
        prev = now;
        var k = Math.pow(0.996, dt);
        vx *= k;
        vy *= k;
        panBy(vx * dt, vy * dt);
        momentum = Math.hypot(vx, vy) > 0.02 ? raf(tick) : 0;
      };
      momentum = raf(tick);
    }

    function end(e) {
      pointers.delete(e.pointerId);
      if (pinch) {
        if (pointers.size < 2) pinch = null;
        drag = null;
        suppressClick = true;
        win.setTimeout(function () { suppressClick = false; }, 80);
        return;
      }
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag;
      drag = null;
      doc.body.classList.remove('kc-panning');
      if (d.moved) {
        // The click the browser sends after a drag must not select.
        suppressClick = true;
        win.setTimeout(function () { suppressClick = false; }, 0);
        if (d.touch && e.type === 'pointerup' && !reducedMotion() && d.trail.length > 1) {
          var a = d.trail[0];
          var b = d.trail[d.trail.length - 1];
          var dt = Math.max(b.t - a.t, 1);
          if (Date.now() - b.t < 60) {
            var vx = (b.x - a.x) / dt;
            var vy = (b.y - a.y) / dt;
            if (Math.hypot(vx, vy) > 0.25) glide(vx, vy);
          }
        }
        return;
      }
      if (d.touch && e.type === 'pointerup') {
        var onPlay = e.target.closest && e.target.closest('.kc-play');
        var frame = !onPlay && e.target.closest ? e.target.closest('.kc-board-ui') : null;
        var key = frame ? frame.dataset.board : null;
        if (key && lastTap && lastTap.key === key && Date.now() - lastTap.t < 320 && !state.commentMode) {
          lastTap = null;
          focusBoard(key);
        } else lastTap = { key: key, t: Date.now() };
      }
    }
    win.addEventListener('pointerup', end);
    win.addEventListener('pointercancel', end);

    stage.addEventListener('click', function (e) {
      if (suppressClick || state.view !== 'canvas') return;
      if (e.target.closest && e.target.closest('.kc-board-ui, .kc-pin, .kc-note, #kc-empty')) return;
      if (comments.closeComposer()) return;
      clearSelection();
    });
    // Middle button: no browser autoscroll.
    stage.addEventListener('mousedown', function (e) {
      if (e.button === 1) e.preventDefault();
    });
  }

  /** The bottom sheet on a phone closes with a swipe on the handle. */
  function wireSheet() {
    var panel = $('kc-panel');
    var grip = panel.querySelector('.kc-grip');
    var start = null;
    grip.addEventListener('pointerdown', function (e) {
      start = { y: e.clientY, t: Date.now(), id: e.pointerId };
      panel.classList.add('kc-dragging');
      try {
        grip.setPointerCapture(e.pointerId);
      } catch (err) {
        /* no capture: dragging works anyway */
      }
    });
    grip.addEventListener('pointermove', function (e) {
      if (!start || e.pointerId !== start.id) return;
      var dy = e.clientY - start.y;
      panel.style.transform = 'translateY(' + (dy > 0 ? dy : dy / 6) + 'px)';
    });
    var done = function (e) {
      if (!start || e.pointerId !== start.id) return;
      var dy = e.clientY - start.y;
      var velocity = dy / Math.max(Date.now() - start.t, 1);
      start = null;
      panel.classList.remove('kc-dragging');
      panel.style.transform = '';
      if (dy > 96 || (dy > 16 && velocity > 0.4)) setSidebar(false);
    };
    grip.addEventListener('pointerup', done);
    grip.addEventListener('pointercancel', done);
  }

  function wireChrome() {
    on('kc-zoom-in', 'click', function () { zoomTo(state.camera.z * 1.25, null, 160); });
    on('kc-zoom-out', 'click', function () { zoomTo(state.camera.z / 1.25, null, 160); });
    on('kc-zoom-label', 'click', function () { zoomTo(1, null, 250); });
    on('kc-fit', 'click', function () { fitAll(250); });
    on('kc-fit-mobile', 'click', function () { fitAll(250); });
    on('kc-back', 'click', function () { exitFocus(); });
    on('kc-prev', 'click', function () { focusStep(-1); });
    on('kc-next', 'click', function () { focusStep(1); });
    on('kc-play-restart', 'click', restartPlay);
    on('kc-play-exit', 'click', function () { exitPlay(); });
    on('kc-comment-toggle', 'click', function () { setCommentMode(!state.commentMode); });
    on('kc-comments-open', 'click', toggleComments);
    on('kc-panel-toggle', 'click', function () { setSidebar(!state.sidebar); });
    on('kc-theme', 'click', cycleTheme);
    on('kc-help-open', 'click', function () { setHelp(true); });
    on('kc-help-close', 'click', function () { setHelp(false); });
    on('kc-help', 'click', function (e) {
      if (e.target === $('kc-help')) setHelp(false);
    });
    on('kc-panel-close', 'click', function () { setSidebar(false); });
    on('kc-pages', 'keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      var list = pages();
      var i = list.findIndex(function (p) { return p.id === state.page; });
      var next = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
      setPage(next.id);
      var tab = $('kc-pages').querySelector('[aria-selected="true"]');
      if (tab) tab.focus();
    });
    wireSheet();

    win.addEventListener('keydown', function (e) {
      if (!e.defaultPrevented) handleKey(e);
    });
    win.addEventListener('keyup', function (e) {
      if (e.key === ' ' || e.code === 'Space') {
        spaceDown = false;
        doc.body.classList.remove('kc-space');
      }
    });
    win.addEventListener('blur', function () {
      spaceDown = false;
      doc.body.classList.remove('kc-space');
    });
    win.addEventListener('hashchange', applyHash);
    win.addEventListener('popstate', applyHash);
    win.addEventListener('resize', function () {
      if (!state.data) return;
      if (state.view === 'focused') relayoutFocus();
      else if (state.view === 'play') relayoutPlay();
      else if (state.autoFit) fitAll(0);
      else applyCamera();
    });
  }

  // --- launch ----------------------------------------------------------------------------

  function init() {
    if (state.booted) return;
    state.booted = true;
    store = KC.createStore(win);
    state.mode = store.mode;
    doc.body.dataset.mode = store.mode;

    frames = KC.createFrameHost({
      supportSrc: $('kc-support-src').textContent,
      frameSrc: $('kc-frame-src').textContent,
      baseHref: store.filesBase,
      readyTimeout: options.readyTimeout,
      onMessage: onFrameMessage,
      onState: function (key) {
        var slot = frames.slot(key);
        if (slot && slot.ready) boardReady(key);
        else updateError(key);
      },
      onNavigated: function (key) {
        var rec = boards.get(key);
        if (!rec) return;
        rec.navigations = (rec.navigations || 0) + 1;
        // A foreign page does not stay in the frame even for a moment: it is removed at once.
        frames.unmount(key);
        if (rec.navigations === 1) {
          mountBoard(key);
          return;
        }
        rec.navError = 'The artboard leaves its page';
        rec.section.classList.remove('kc-loading');
        updateError(key);
        reportErrors(key);
        scheduleView();
      },
    });
    win.addEventListener('message', function (e) { frames.receive(e); });

    comments = KC.createComments(win, {
      store: store,
      boardTitle: function (key) { return entryOf(key) ? titleOf(key) : key; },
      toast: toast,
      pinPosition: function (c) { return state.data && entryOf(c.board) ? screenOf(c.board, pinBoardPoint(c)) : null; },
      screenOf: screenOf,
      viewport: stageSize,
      open: openComment,
      highlight: function (key, target) {
        if (!boards.has(key)) return;
        var t = target ? KC.parseTarget(target) : null;
        var rec = boards.get(key);
        var tid = null;
        if (t) {
          var found = rec.rects[t.tid + ':' + t.path];
          // A lost anchor does not highlight a foreign element.
          if (!found || found.length) tid = rec.moved && rec.moved[t.tid] !== undefined ? rec.moved[t.tid] : t.tid;
        }
        frames.send(key, { type: 'kc:highlight', tid: tid });
      },
      changed: function () {
        watchTargets();
        if (comments) comments.renderPins();
        renderSidebar();
      },
    });
    inspector = KC.createInspector(win, {
      getBoard: inspectedBoard,
      setProp: setProp,
      resetProp: resetProp,
      copyDefaults: copyDefaults,
      sendDefaults: sendDefaults,
    }, {
      canSend: store.hasComments,
      sendLabel: store.mode === 'hosted' ? 'Send as defaults' : 'Send to agent as defaults',
    });
    sidebar = KC.createSidebar(win, {
      model: sidebarModel,
      hasComments: store.hasComments,
      live: store.mode === 'live',
      comments: comments,
      inspector: inspector,
      selectBoard: function (key) {
        if (state.view === 'focused') {
          state.selection = { boards: [], elements: [] };
          refreshSelection();
        } else selectBoard(key);
      },
      pickAncestor: function (key, crumb) {
        var from = state.selection.elements[state.selection.elements.length - 1];
        var r = from && from.rect;
        pickElement(key, { tid: crumb.tid, path: crumb.path }, r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null);
      },
      focus: function (key) { if (state.view === 'canvas') focusBoard(key); },
      play: function (key) { playBoard(key); },
      comment: function (key) {
        setCommentMode(true);
        if (state.view === 'canvas') commentOnBoard(key);
      },
      link: copyBoardLink,
      fixError: fixError,
      copyError: copyError,
    });

    ['kc-comment-toggle', 'kc-comments-open'].forEach(function (id) { $(id).hidden = !store.hasComments; });
    $('kc-help-comments').hidden = !store.hasComments;
    $('kc-live').hidden = store.mode !== 'live';

    var saved = 'auto';
    try {
      saved = win.localStorage.getItem('kc-theme') || 'auto';
    } catch (e) {
      /* private mode */
    }
    applyTheme(saved);
    wireStage();
    wireChrome();
    setSidebar((win.innerWidth || 1024) >= 1100);

    if (store.mode === 'live') {
      if (!store.hasToken) {
        showLoading('No access to the canvas. Open the link from design_init again.');
        return;
      }
      showLoading('Loading the canvas…');
      start();
    } else {
      applyData(store.inline());
      if (store.mode === 'hosted') {
        comments.refresh();
        win.setInterval(function () {
          if (doc.visibilityState !== 'hidden') comments.refresh();
        }, 20000);
      }
    }
  }

  // Testable seam and an emergency exit for embedding.
  win.DesignViewer = {
    state: state,
    init: init,
    applyHash: applyHash,
    focusBoard: focusBoard,
    exitFocus: exitFocus,
    playBoard: playBoard,
    exitPlay: exitPlay,
    restartPlay: restartPlay,
    selectBoard: selectBoard,
    selectElement: selectElement,
    clearSelection: clearSelection,
    openComment: openComment,
    copyBoardLink: copyBoardLink,
    setPage: setPage,
    setProp: setProp,
    copyDefaults: copyDefaults,
    setZoom: setZoom,
    fitAll: function () { fitAll(0); },
    fitSelection: function () { fitSelection(0); },
    setCommentMode: setCommentMode,
    setSidebar: setSidebar,
    mountBoard: mountBoard,
    viewState: viewState,
    frames: function () { return frames; },
    store: function () { return store; },
    comments: function () { return comments; },
    disconnect: function () { if (connection) connection.close(); },
  };

  // --- Molly host bridge ---------------------------------------------------------------
  // Inside Molly's Design panel (`?host=molly`) the panel draws the header, the Tweaks and the comments itself and this page
  // keeps only the stage. They talk by postMessage: this side sends what is on the stage, the panel sends commands. Each
  // side checks who sent a message (`event.source`), and a command carries only a board name, a prop name and a plain value.
  function startHostBridge(params) {
    var root = doc.documentElement;
    var applyHostTheme = function (mode) {
      if (mode === 'dark' || mode === 'light') root.setAttribute('data-theme', mode);
    };
    root.setAttribute('data-host', 'molly');
    applyHostTheme(params.get('theme'));
    var plain = function (v) { return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'; };
    var last = '';

    function snapshot() {
      var keys = state.data ? pageKeys() : [];
      var selected = state.view === 'focused' ? state.focus : state.selection.boards[state.selection.boards.length - 1] || state.selected || null;
      var inspected = inspectedBoard();
      var controls = [];
      if (inspected && inspected.props && !inspected.props.broken) {
        controls = KC.editableProps(inspected.props.meta).slice(0, 40).map(function (name) {
          var def = inspected.props.meta[name];
          var out = { name: name, editor: def.editor, value: KC.propValue(inspected.tweaks, name, def) };
          if (typeof def.label === 'string') out.label = KC.truncate(def.label, 60);
          if (Array.isArray(def.options)) out.options = def.options.filter(plain).slice(0, 24);
          ['min', 'max', 'step'].forEach(function (k) { if (typeof def[k] === 'number') out[k] = def[k]; });
          if (typeof def.unit === 'string') out.unit = KC.truncate(def.unit, 8);
          return out;
        });
      }
      return {
        boards: keys.map(function (k) { return { key: k, title: titleOf(k) }; }),
        selected: selected && entryOf(selected) ? selected : null,
        controls: controls,
        interactive: !!(selected && entryOf(selected) && entryOf(selected).is_interactive),
        playing: state.view === 'play',
        commenting: !!state.commentMode,
      };
    }

    function publish() {
      var snap = snapshot();
      var sig = JSON.stringify(snap);
      if (sig === last) return;
      last = sig;
      try {
        win.parent.postMessage({ source: 'molly-design', type: 'state', state: snap }, '*');
      } catch (e) {
        /* the panel is gone */
      }
    }

    win.addEventListener('message', function (e) {
      var d = e.data;
      if (e.source !== win.parent || !KC.isObject(d) || d.source !== 'molly-design-host') return;
      if (d.type === 'theme') applyHostTheme(d.mode);
      else if (d.type === 'select' && typeof d.key === 'string' && entryOf(d.key)) {
        if (state.view === 'focused') focusBoard(d.key);
        else {
          selectBoard(d.key);
          fitSelection(0);
        }
      } else if (d.type === 'prop' && typeof d.key === 'string' && typeof d.name === 'string' && plain(d.value)) {
        var rec = boards.get(d.key);
        var def = rec && rec.props && rec.props.meta && KC.isObject(rec.props.meta[d.name]) ? rec.props.meta[d.name] : null;
        if (def && KC.editableProps(rec.props.meta).indexOf(d.name) !== -1) setProp(d.key, d.name, KC.coerceProp(def.editor, d.value));
      } else if (d.type === 'reset' && typeof d.key === 'string' && typeof d.name === 'string') resetProp(d.key, d.name);
      else if (d.type === 'play') {
        var key = snapshot().selected;
        if (key && entryOf(key) && entryOf(key).is_interactive) playBoard(key);
      } else if (d.type === 'exit-play') exitPlay();
      else if (d.type === 'comment-mode') setCommentMode(d.on === true);
      else if (d.type === 'fit') fitAll(0);
      publish();
    });

    var begin = function () {
      setSidebar(false);
      win.setInterval(publish, 300);
      publish();
    };
    if (state.data) begin();
    else {
      var wait = win.setInterval(function () {
        if (!state.data) return;
        win.clearInterval(wait);
        begin();
      }, 200);
    }
  }

  function hostParams() {
    try {
      var params = new win.URLSearchParams(win.location.search);
      return params.get('host') === 'molly' && win.parent && win.parent !== win ? params : null;
    } catch (e) {
      return null;
    }
  }

  var started = false;
  function startAll() {
    if (started) return;
    started = true;
    init();
    var params = hostParams();
    if (params) startHostBridge(params);
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', startAll);
  else startAll();
})(typeof window !== 'undefined' ? window : globalThis);

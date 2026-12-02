/*!
 * Molly Design — viewer/sidebar.js
 * Contextual right sidebar (spec §9): with no selection, the canvas comments;
 * a board selected: "Design" and "Comments" tabs; an element selected: breadcrumbs,
 * computed style and thread. Texts from the frame and the server go only into textContent.
 */
(function (global) {
  'use strict';

  var KC = global.KC;

  // Element kind icons from simple shapes; the strings are constant, not from data.
  var ICONS = {
    text: '<line x1="5" y1="5" x2="15" y2="5"/><line x1="10" y1="5" x2="10" y2="15"/>',
    image: '<rect x="3.5" y="4" width="13" height="12" rx="2"/><circle cx="7.5" cy="8" r="1.3"/><polyline points="4,14 9,10 12,13 14,11.5 16.5,14"/>',
    shape: '<rect x="4" y="4" width="12" height="12" rx="2.5"/>',
    line: '<line x1="4.5" y1="15.5" x2="15.5" y2="4.5"/>',
    other: '<circle cx="10" cy="10" r="6"/>',
  };
  var KIND_NAMES = { text: 'Text', image: 'Image', shape: 'Shape', line: 'Line', other: 'Element' };

  /**
   * api: { model() → {view, board, boards, element}, hasComments, live, comments,
   *        inspector, selectBoard(key), pickAncestor(key, crumb), focus(key),
   *        play(key), comment(key), link(key), fixError(key), copyError(key) }
   * model().view: 'list' | 'boards' | 'board' | 'element'.
   */
  KC.createSidebar = function (win, api) {
    var doc = win.document;
    var $ = function (id) { return doc.getElementById(id); };
    var tab = 'design';
    var tabOwner = null;
    var current = null;

    function el(tag, cls, text) {
      var node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    function header(title, sub, swatch) {
      $('kc-panel-title').textContent = title;
      $('kc-panel-sub').textContent = sub || '';
      $('kc-panel-sub').hidden = !sub;
      var box = $('kc-panel-swatch');
      box.hidden = swatch === undefined;
      if (swatch !== undefined) box.style.background = KC.isColor(swatch) ? swatch : '#ffffff';
    }

    function renderCrumbs(model) {
      var nav = $('kc-crumbs');
      nav.textContent = '';
      nav.hidden = model.view !== 'element';
      if (nav.hidden) return;
      var element = model.element;
      var add = function (text, onClick, here) {
        if (nav.children.length) {
          var sep = el('span', 'kc-crumb-sep', '›');
          sep.setAttribute('aria-hidden', 'true');
          nav.appendChild(sep);
        }
        var node = el(onClick ? 'button' : 'span', 'kc-crumb', text);
        if (onClick) {
          node.type = 'button';
          node.addEventListener('click', onClick);
        }
        if (here) node.setAttribute('aria-current', 'location');
        nav.appendChild(node);
      };
      add(model.board.title, function () { api.selectBoard(element.board); });
      (element.crumbs || []).forEach(function (c) {
        add(c.tag, function () { api.pickAncestor(element.board, c); });
      });
      add(element.tag || element.kind, null, true);
    }

    function renderElement(model) {
      var element = model.element;
      var kind = $('kc-element-kind');
      kind.textContent = '';
      var icon = el('span', 'kc-kind-icon');
      icon.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true">' + (ICONS[element.kind] || ICONS.other) + '</svg>';
      icon.setAttribute('title', KIND_NAMES[element.kind] || KIND_NAMES.other);
      kind.appendChild(icon);
      kind.appendChild(el('span', 'kc-sr', (KIND_NAMES[element.kind] || KIND_NAMES.other) + ': '));
      kind.appendChild(el('span', 'kc-kind-label', element.label ? '«' + element.label + '»' : KIND_NAMES[element.kind] || KIND_NAMES.other));
      var line = KC.styleLine(element.style);
      $('kc-element-style').textContent = line;
      $('kc-element-style').hidden = !line;
    }

    function renderError(model) {
      var box = $('kc-panel-error');
      var board = model.view === 'board' ? model.board : null;
      var message = board && board.error;
      var sig = message ? board.key + '\n' + message : '';
      if (box.dataset.sig === sig) return;
      box.dataset.sig = sig;
      box.textContent = '';
      box.hidden = !message;
      if (!message) return;
      box.appendChild(el('strong', 'kc-error-title', 'Render error'));
      box.appendChild(el('p', 'kc-error-text', message));
      var b = el('button', 'kc-btn kc-btn-primary kc-error-fix', api.hasComments
        ? (api.live ? 'Ask the agent to fix it' : 'Report the error')
        : 'Copy error');
      b.type = 'button';
      b.addEventListener('click', function () {
        if (api.hasComments) api.fixError(board.key, b);
        else api.copyError(board.key);
      });
      box.appendChild(b);
    }

    function render() {
      var model = api.model();
      if (!model) return;
      current = model;
      var panel = $('kc-panel');
      panel.dataset.state = model.view;
      var board = model.board;
      var owner = board ? board.key : null;
      if (owner !== tabOwner) {
        tabOwner = owner;
        tab = 'design';
      }
      var boardTabs = model.view === 'board' && api.hasComments;
      var showList = model.view === 'list' || model.view === 'boards' || (boardTabs && tab === 'comments');
      var showDesign = model.view === 'board' && !(boardTabs && tab === 'comments');
      var showElement = model.view === 'element';
      if (!api.hasComments) showList = false;

      if (model.view === 'board') {
        header(board.title, [board.file, board.w + '×' + board.h, board.pageName].filter(Boolean).join(' · '), board.bg || '');
      } else if (model.view === 'element') {
        header('Element');
      } else if (model.view === 'boards') {
        header('Artboards selected: ' + model.boards.length);
      } else {
        header(api.hasComments ? 'Comments' : 'Canvas');
      }

      renderCrumbs(model);
      renderError(model);
      $('kc-act-play').hidden = !board;

      var tabs = $('kc-tabs');
      tabs.hidden = !boardTabs;
      ['design', 'comments'].forEach(function (name) {
        var node = $('kc-tab-' + name);
        var on = tab === name;
        node.setAttribute('aria-selected', String(on));
        node.tabIndex = on ? 0 : -1;
      });
      if (board) $('kc-tab-count').textContent = String(api.comments.unresolved(board.key));

      $('kc-view-list').hidden = !showList;
      $('kc-view-design').hidden = !showDesign;
      $('kc-view-element').hidden = !showElement;
      $('kc-comment-filters').hidden = !showList;
      $('kc-send-all').hidden = !(showList && api.live);
      $('kc-reply').hidden = !(showElement && api.hasComments);
      $('kc-panel-foot').hidden = $('kc-send-all').hidden && $('kc-reply').hidden;

      api.comments.setScope(model.view === 'board' ? [board.key] : model.view === 'boards' ? model.boards : null);
      api.comments.setElement(showElement ? model.element : null);
      if (showDesign) api.inspector.render();
      if (showElement) renderElement(model);

      var tokens = $('kc-tokens');
      tokens.hidden = !(tokens.dataset.has === 'true' && (showDesign || (!api.hasComments && !showElement)));
      $('kc-panel-hint').hidden = !(!api.hasComments && (model.view === 'list' || model.view === 'boards'));
      syncToggle();
    }

    /** The comments button is "pressed" only while their list is on screen. */
    function syncToggle() {
      $('kc-comments-open').setAttribute('aria-expanded',
        String($('kc-panel').dataset.open === 'true' && !$('kc-view-list').hidden));
    }

    function showTab(name) {
      tab = name;
      render();
    }

    ['design', 'comments'].forEach(function (name) {
      $('kc-tab-' + name).addEventListener('click', function () { showTab(name); });
    });
    $('kc-tabs').addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      e.stopPropagation();
      showTab(tab === 'design' ? 'comments' : 'design');
      $('kc-tab-' + tab).focus();
    });
    var act = function (id, fn) {
      $(id).addEventListener('click', function () {
        if (current && current.board) fn(current.board.key);
      });
    };
    act('kc-act-play', api.play);
    act('kc-act-focus', api.focus);
    act('kc-act-comment', api.comment);
    act('kc-act-link', api.link);
    $('kc-act-comment').hidden = !api.hasComments;

    return {
      render: render,
      syncToggle: syncToggle,
      showTab: showTab,
      /** Open the board's comments tab (from a pin without an element, from the button). */
      showComments: function (key) {
        tabOwner = key;
        tab = 'comments';
        render();
      },
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);

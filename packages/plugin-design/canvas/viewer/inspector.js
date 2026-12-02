/*!
 * Molly Design — viewer/inspector.js
 * Right panel: props of the selected artboard from data-props, reset, defaults,
 * tokens.json palette. It does not move the board markup into the host DOM: data-props
 * is read from an inert DOMParser document.
 */
(function (global) {
  'use strict';

  var KC = global.KC;

  var NUMBER_EDITORS = { number: 1, int: 1, float: 1, range: 1 };
  var EDITORS = { text: 1, color: 1, number: 1, int: 1, float: 1, range: 1, select: 1, enum: 1, boolean: 1, size: 1 };

  /** { meta, preview, broken } from the artboard text. */
  KC.readBoardProps = function (win, source) {
    var none = { meta: {}, preview: null, broken: false };
    if (!source) return none;
    var parsedDoc;
    try {
      parsedDoc = new win.DOMParser().parseFromString(source, 'text/html');
    } catch (e) {
      return none;
    }
    var el = parsedDoc.querySelector('script[type="text/x-dc"][data-dc-script]');
    if (!el || el.getAttribute('data-props') === null) return none;
    try {
      var meta = JSON.parse(el.getAttribute('data-props'));
      if (KC.isObject(meta)) {
        var p = meta.$preview;
        var preview = KC.isObject(p) && KC.num(p.width) && KC.num(p.height) && p.width > 0 && p.height > 0
          ? { w: p.width, h: p.height }
          : null;
        return { meta: meta, preview: preview, broken: false };
      }
    } catch (e) {
      /* invalid JSON */
    }
    return { meta: {}, preview: null, broken: true };
  };

  KC.editableProps = function (meta) {
    return Object.keys(meta).filter(function (name) {
      var def = meta[name];
      return name.charAt(0) !== '$' && KC.isObject(def) && EDITORS[def.editor] === 1;
    });
  };

  KC.coerceProp = function (editor, raw) {
    if (NUMBER_EDITORS[editor]) {
      var n = Number(raw);
      return raw !== '' && isFinite(n) ? n : raw;
    }
    if (editor === 'boolean') return !!raw;
    return raw;
  };

  KC.propValue = function (tweaks, name, def) {
    return tweaks && tweaks[name] !== undefined ? tweaks[name] : def.default;
  };

  /**
   * Values changed by the person are what goes out as defaults. Untouched ones
   * were written by the artboard, and the panel does not always show them (the row at a toggle, a default
   * outside options): sending them on the user's behalf is not allowed.
   */
  KC.defaultsPayload = function (meta, tweaks) {
    var out = {};
    KC.editableProps(meta).forEach(function (name) {
      if (tweaks && tweaks[name] !== undefined && tweaks[name] !== meta[name].default) out[name] = tweaks[name];
    });
    return out;
  };

  function hexOf(value) {
    var s = typeof value === 'string' ? value.trim() : '';
    if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
    var m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
    if (m) return ('#' + m[1] + m[1] + m[2] + m[2] + m[3] + m[3]).toLowerCase();
    return null;
  }

  function el(doc, tag, cls, text) {
    var node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function control(doc, name, def, value, onChange, uid) {
    var wrap = el(doc, 'div', 'kc-prop');
    wrap.dataset.name = name;
    var head = el(doc, 'div', 'kc-prop-head');
    var label = el(doc, 'label', 'kc-prop-name', name);
    label.htmlFor = uid;
    var dot = el(doc, 'span', 'kc-prop-dot');
    dot.setAttribute('aria-hidden', 'true');
    var reset = el(doc, 'button', 'kc-prop-reset', 'Reset');
    reset.type = 'button';
    reset.setAttribute('aria-label', 'Reset ' + name);
    head.appendChild(label);
    head.appendChild(dot);
    head.appendChild(reset);
    wrap.appendChild(head);

    var editor = def.editor;
    var input;

    function tag(node, evt, read) {
      node.dataset.prop = name;
      node.dataset.editor = editor;
      node.addEventListener(evt, function () {
        onChange(KC.coerceProp(editor, read(node)));
      });
    }

    var options = Array.isArray(def.options) ? def.options : [];

    if (editor === 'color') {
      var row = el(doc, 'div', 'kc-color-row');
      input = el(doc, 'input', 'kc-swatch');
      input.type = 'color';
      input.id = uid;
      input.value = hexOf(value) || '#000000';
      var hex = el(doc, 'input', 'kc-input kc-hex');
      hex.type = 'text';
      hex.spellcheck = false;
      hex.value = value == null ? '' : String(value);
      hex.setAttribute('aria-label', name + ', color value');
      tag(input, 'input', function (n) {
        hex.value = n.value;
        return n.value;
      });
      hex.addEventListener('change', function () {
        var h = hexOf(hex.value);
        if (h) input.value = h;
        onChange(hex.value.trim());
      });
      row.appendChild(input);
      row.appendChild(hex);
      wrap.appendChild(row);
      if (options.length) {
        var swatches = el(doc, 'div', 'kc-swatches');
        options.slice(0, 8).forEach(function (opt) {
          if (!KC.isPaint(opt)) return;
          var b = el(doc, 'button', 'kc-swatch-option');
          b.type = 'button';
          b.style.background = opt;
          b.title = opt;
          b.setAttribute('aria-label', name + ': ' + opt);
          b.addEventListener('click', function () {
            input.value = hexOf(opt) || input.value;
            hex.value = opt;
            onChange(opt);
          });
          swatches.appendChild(b);
        });
        wrap.appendChild(swatches);
      }
    } else if (editor === 'boolean') {
      input = el(doc, 'input', 'kc-switch');
      input.type = 'checkbox';
      input.id = uid;
      input.setAttribute('role', 'switch');
      input.checked = !!value;
      tag(input, 'change', function (n) { return n.checked; });
      wrap.classList.add('kc-prop-inline');
      wrap.appendChild(input);
    } else if (editor === 'select' || editor === 'enum') {
      input = el(doc, 'select', 'kc-input');
      input.id = uid;
      options.forEach(function (opt) {
        var v = KC.isObject(opt) ? opt.value : opt;
        var text = KC.isObject(opt) && opt.label !== undefined ? opt.label : v;
        var o = el(doc, 'option', '', String(text));
        o.value = String(v);
        input.appendChild(o);
      });
      input.value = String(value);
      tag(input, 'change', function (n) { return n.value; });
      wrap.appendChild(input);
    } else if (NUMBER_EDITORS[editor]) {
      var holder = el(doc, 'div', 'kc-number-row');
      input = el(doc, 'input', 'kc-input kc-number');
      input.type = 'number';
      input.id = uid;
      input.value = value == null ? '' : String(value);
      ['min', 'max', 'step'].forEach(function (k) {
        if (KC.num(def[k])) input.setAttribute(k, String(def[k]));
      });
      var slider = null;
      if (editor === 'range' && KC.num(def.min) && KC.num(def.max)) {
        slider = el(doc, 'input', 'kc-range');
        slider.type = 'range';
        slider.min = String(def.min);
        slider.max = String(def.max);
        if (KC.num(def.step)) slider.step = String(def.step);
        slider.value = String(value);
        slider.setAttribute('aria-label', name);
        slider.addEventListener('input', function () {
          input.value = slider.value;
          onChange(Number(slider.value));
        });
        holder.appendChild(slider);
      }
      tag(input, 'input', function (n) {
        if (slider) slider.value = n.value;
        return n.value;
      });
      holder.appendChild(input);
      if (typeof def.unit === 'string') holder.appendChild(el(doc, 'span', 'kc-unit', def.unit));
      wrap.appendChild(holder);
    } else {
      input = el(doc, 'input', 'kc-input');
      input.type = 'text';
      input.id = uid;
      input.value = value === undefined || value === null ? '' : String(value);
      tag(input, 'input', function (n) { return n.value; });
      wrap.appendChild(input);
    }

    return { node: wrap, reset: reset };
  }

  function tokenRow(doc, name, value) {
    var row = el(doc, 'div', 'kc-token');
    if (KC.isPaint(value)) {
      var sw = el(doc, 'span', 'kc-token-swatch');
      sw.style.background = value;
      row.appendChild(sw);
    }
    row.appendChild(el(doc, 'span', 'kc-token-name', name));
    var v = el(doc, 'span', 'kc-token-value', String(value));
    v.title = String(value);
    row.appendChild(v);
    return row;
  }

  KC.renderTokens = function (doc, section, body, tokens) {
    // The sidebar decides section visibility; here only the content and the "has something" flag.
    body.textContent = '';
    if (tokens) {
      Object.keys(tokens).forEach(function (group) {
        var val = tokens[group];
        if (KC.isObject(val)) {
          body.appendChild(el(doc, 'div', 'kc-token-group', group));
          Object.keys(val).forEach(function (name) {
            body.appendChild(tokenRow(doc, name, val[name]));
          });
        } else {
          body.appendChild(tokenRow(doc, group, val));
        }
      });
    }
    section.dataset.has = String(body.children.length > 0);
  };

  /**
   * api: { getBoard() → {key, title, props, tweaks}|null, setProp(key, name, value),
   *        resetProp(key, name), copyDefaults(key), sendDefaults(key) }
   */
  KC.createInspector = function (win, api, opts) {
    var doc = win.document;
    var $ = function (id) { return doc.getElementById(id); };
    var current = null;
    var shown = null;

    function markDirty(wrap, board, name) {
      var dirty = !!(board.tweaks && board.tweaks[name] !== undefined && board.tweaks[name] !== board.props.meta[name].default);
      wrap.classList.toggle('kc-dirty', dirty);
    }

    /** There is something to copy and send only when the person changed something. */
    function sync() {
      var board = api.getBoard();
      var none = !board || board.props.broken ||
        Object.keys(KC.defaultsPayload(board.props.meta, board.tweaks)).length === 0;
      $('kc-copy').disabled = none;
      $('kc-send-defaults').disabled = none;
    }

    function render(force) {
      var board = api.getBoard();
      // Re-render only when the board or its schema changes: a live update
      // must not take focus from the field being typed in.
      var signature = board
        ? JSON.stringify([board.key, board.props.broken, board.props.meta])
        : '';
      if (force !== true && signature === shown) return;
      shown = signature;
      var controls = $('kc-controls');
      var empty = $('kc-panel-empty');
      controls.textContent = '';
      current = board ? board.key : null;
      sync();
      if (!board) {
        empty.hidden = true;
        return;
      }
      if (board.props.broken) {
        empty.textContent = 'Properties unavailable: data-props does not parse as JSON.';
        empty.hidden = false;
        return;
      }
      var meta = board.props.meta;
      var names = KC.editableProps(meta);
      empty.textContent = 'This artboard has no configurable properties.';
      empty.hidden = names.length > 0;
      var section = null;
      names.forEach(function (name, i) {
        var def = meta[name];
        if (typeof def.section === 'string' && def.section !== section) {
          section = def.section;
          controls.appendChild(el(doc, 'h3', 'kc-section', section));
        }
        var c = control(doc, name, def, KC.propValue(board.tweaks, name, def), function (value) {
          api.setProp(board.key, name, value);
          markDirty(c.node, api.getBoard(), name);
        }, 'kc-prop-' + i);
        c.reset.addEventListener('click', function () {
          api.resetProp(board.key, name);
          render(true);
        });
        markDirty(c.node, board, name);
        controls.appendChild(c.node);
      });
    }

    $('kc-copy').addEventListener('click', function () {
      if (current) api.copyDefaults(current);
    });
    $('kc-send-defaults').addEventListener('click', function () {
      if (current) api.sendDefaults(current);
    });
    $('kc-send-defaults').hidden = !opts.canSend;
    if (opts.sendLabel) $('kc-send-defaults').textContent = opts.sendLabel;

    return { render: render, sync: sync };
  };
})(typeof window !== 'undefined' ? window : globalThis);

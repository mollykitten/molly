/*!
 * Molly Design — viewer/frames.js
 * Host side of the frames: building the artboard's srcdoc and the iframe lifecycle
 * (sandbox="allow-scripts" without allow-same-origin: opaque origin). The host does not touch
 * contentDocument; all communication is postMessage with source and nonce checks. The nonce is
 * not in the frame document: the host hands it over in the first message (kc:init) in reply
 * to the bridge's kc:hello or after load, whichever comes first.
 */
(function (global) {
  'use strict';

  var KC = global.KC;

  var SUPPORT_TAG_RE =
    /<script\b[^>]*\bsrc\s*=\s*(?:"[^"]*support\.js"|'[^']*support\.js'|[^\s>]*support\.js)[^>]*>\s*<\/script\s*>\s*/gi;

  var READY_TIMEOUT = 10000;

  function escAttr(s) {
    return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  /** JSON safe inside <script>: not a single '<'. */
  function scriptJson(value) {
    return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  }

  /** Canvas files address as a CSP source: ";" and "," would end the directive. */
  function cspSource(url) {
    return String(url).replace(/[\s;,'"]/g, function (c) {
      return '%' + ('0' + c.charCodeAt(0).toString(16)).slice(-2).toUpperCase();
    });
  }

  /**
   * Frame CSP: HTTP requests only to canvas files and Google Fonts. 'unsafe-eval'
   * is needed by the runtime: it builds the artboard logic via new Function. Without filesBase
   * (static) all local assets are already data: URIs. This policy does not stop the frame
   * navigating to a foreign address: that is done by the viewer page's frame-src 'none'.
   * This is not a full network ban: WebRTC (STUN over UDP) and preconnect/dns-prefetch
   * are not restricted by CSP.
   */
  function frameCsp(filesBase) {
    var files = filesBase ? [cspSource(filesBase)] : [];
    var assets = filesBase ? files : ['data:'];
    return [
      ["default-src", "'none'"],
      ["script-src", "'unsafe-inline'", "'unsafe-eval'"].concat(assets),
      ["style-src", "'unsafe-inline'"].concat(assets, 'https://fonts.googleapis.com'),
      ['font-src'].concat(files, 'https://fonts.gstatic.com', 'data:'),
      ['img-src'].concat(files, 'data:', 'blob:'),
      ['media-src'].concat(files, 'data:', 'blob:'),
      ['connect-src', "'none'"],
      ['form-action', "'none'"],
      ['frame-src', "'none'"],
      ['worker-src', "'none'"],
      ['object-src', "'none'"],
      ['base-uri'].concat(files.length ? files : "'none'"),
    ].map(function (rule) { return rule.join(' '); }).join('; ');
  }

  /**
   * Frame document: our service tags go first inside <head> (after
   * the doctype, so as not to fall into quirks mode), then the artboard source as is.
   * The HTML parser merges the source's repeated <html>/<head> with the already open ones.
   */
  KC.buildFrameDoc = function (opts) {
    var source = String(opts.source || '')
      .replace(/^\uFEFF/, '')
      .replace(/^(\s*(?:<\!--[\s\S]*?-->\s*)*)<!doctype[^>]*>/i, '$1')
      .replace(SUPPORT_TAG_RE, '');
    var close = '</scr' + 'ipt>';
    return (
      '<!doctype html><html><head>' +
      '<meta http-equiv="Content-Security-Policy" content="' + escAttr(frameCsp(opts.baseHref)) + '">' +
      '<meta charset="utf-8">' +
      '<meta name="referrer" content="no-referrer">' +
      '<meta name="color-scheme" content="light">' +
      (opts.baseHref ? '<base href="' + escAttr(opts.baseHref) + '">' : '') +
      '<script>window.__KC_FRAME__=' + scriptJson(opts.config) + ';' + close +
      '<script>' + opts.supportSrc + close +
      '<script>' + opts.frameSrc + close +
      source
    );
  };

  function makeNonce() {
    var bytes = new Uint8Array(12);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  /**
   * opts: { supportSrc, frameSrc, baseHref, onMessage(key, msg), onState(key) }
   * Frame record: { key, el, current: Slot|null, pending: Slot|null }.
   * Slot: { iframe, nonce, inited, ready, loads, errors }.
   */
  KC.createFrameHost = function (opts) {
    var records = new Map();
    var win = global;

    function dropSlot(slot) {
      if (!slot) return;
      if (slot.timer) win.clearTimeout(slot.timer);
      if (slot.iframe.parentNode) slot.iframe.parentNode.removeChild(slot.iframe);
    }

    /** The first and only message with the nonce: the frame bridge accepts it once. */
    function sendInit(slot) {
      var child = slot.iframe.contentWindow;
      if (slot.inited || !child) return;
      slot.inited = true;
      // targetOrigin '*': a sandbox frame has origin 'null', it cannot be addressed otherwise.
      child.postMessage({ type: 'kc:init', nonce: slot.nonce }, '*');
    }

    function promote(rec) {
      var next = rec.pending;
      if (!next) return;
      var prev = rec.current;
      rec.current = next;
      rec.pending = null;
      next.iframe.classList.remove('kc-frame-pending');
      if (prev) {
        // The old frame leaves after the new one shows: no white flash.
        prev.iframe.classList.add('kc-frame-leaving');
        win.setTimeout(function () { dropSlot(prev); }, 220);
      }
      if (opts.onState) opts.onState(rec.key);
    }

    function makeSlot(rec, source, props, mode, title) {
      var nonce = makeNonce();
      var iframe = win.document.createElement('iframe');
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.setAttribute('referrerpolicy', 'no-referrer');
      iframe.setAttribute('tabindex', '-1');
      iframe.title = title || rec.key;
      iframe.dataset.board = rec.key;
      var slot = { iframe: iframe, nonce: nonce, inited: false, ready: false, mounted: false, loads: 0, timer: 0, source: source };
      iframe.addEventListener('load', function () {
        slot.loads++;
        if (rec.current !== slot && rec.pending !== slot) return;
        if (slot.loads === 1) sendInit(slot);
        // A second load without a new build means the artboard navigated the frame to another page.
        else if (opts.onNavigated) opts.onNavigated(rec.key);
      });
      iframe.srcdoc = KC.buildFrameDoc({
        source: source,
        supportSrc: opts.supportSrc,
        frameSrc: opts.frameSrc,
        baseHref: opts.baseHref,
        config: { filename: rec.key, props: props || {}, mode: mode || 'canvas' },
      });
      slot.timer = win.setTimeout(function () {
        if (slot.ready) return;
        if (rec.pending === slot) promote(rec);
        if (opts.onMessage) {
          opts.onMessage(rec.key, { type: 'kc:error', message: 'The artboard did not respond: it did not load within 10 seconds', timeout: true }, slot);
        }
      }, opts.readyTimeout || READY_TIMEOUT);
      return slot;
    }

    var api = {
      records: records,

      /** Creates or remounts the frame in container `el`. */
      mount: function (key, el, source, props, mode, title) {
        var rec = records.get(key);
        if (!rec) {
          rec = { key: key, el: el, current: null, pending: null };
          records.set(key, rec);
        }
        rec.el = el;
        if (rec.pending) {
          dropSlot(rec.pending);
          rec.pending = null;
        }
        var slot = makeSlot(rec, source, props, mode, title);
        if (rec.current) {
          slot.iframe.classList.add('kc-frame-pending');
          rec.pending = slot;
        } else {
          rec.current = slot;
        }
        el.appendChild(slot.iframe);
        return slot;
      },

      unmount: function (key) {
        var rec = records.get(key);
        if (!rec) return;
        dropSlot(rec.current);
        dropSlot(rec.pending);
        // Together with the frame, the one still dissolving after a replacement goes too.
        Array.prototype.slice.call(rec.el.querySelectorAll('iframe.kc-frame-leaving')).forEach(function (f) {
          rec.el.removeChild(f);
        });
        // Late events of removed frames must not recognize their record.
        rec.current = rec.pending = null;
        records.delete(key);
      },

      slot: function (key) {
        var rec = records.get(key);
        return rec ? rec.current : null;
      },

      isReady: function (key) {
        var s = api.slot(key);
        return !!(s && s.ready);
      },

      /** Message to the frame (the current one and, if any, one not yet shown). */
      send: function (key, msg) {
        var rec = records.get(key);
        if (!rec) return false;
        var sent = false;
        [rec.current, rec.pending].forEach(function (s) {
          var w = s && s.iframe.contentWindow;
          if (w) {
            // targetOrigin '*': a sandbox frame has origin 'null', it cannot be addressed otherwise.
            w.postMessage(msg, '*');
            sent = true;
          }
        });
        return sent;
      },

      /**
       * Handler for window 'message'. Accepts only from the contentWindow of our
       * frames and only with their nonce; silently drops the rest.
       */
      receive: function (event) {
        if (!event || !event.source) return false;
        var found = null;
        var slot = null;
        records.forEach(function (rec) {
          [rec.current, rec.pending].forEach(function (s) {
            if (s && s.iframe.contentWindow === event.source) {
              found = rec;
              slot = s;
            }
          });
        });
        if (!found) return false;
        // The bridge asks for the nonce right away: a slow font or image would delay load.
        if (event.data && event.data.type === 'kc:hello') {
          sendInit(slot);
          return true;
        }
        var msg = KC.parseFrameMessage(event.data, slot.nonce);
        if (!msg) return false;
        if (msg.type === 'kc:ready') {
          slot.ready = true;
          slot.mounted = msg.mounted;
          if (slot.timer) win.clearTimeout(slot.timer);
          // A slow frame came alive after all: "did not load" is no longer true.
          if (slot.errors) slot.errors = slot.errors.filter(function (e) { return !e.timeout; });
          if (found.pending === slot) promote(found);
          else if (opts.onState) opts.onState(found.key);
        }
        if (opts.onMessage) opts.onMessage(found.key, msg, slot);
        return true;
      },

      destroy: function () {
        Array.from(records.keys()).forEach(api.unmount);
      },
    };
    return api;
  };
})(typeof window !== 'undefined' ? window : globalThis);

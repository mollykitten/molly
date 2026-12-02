/*!
 * Molly Design — viewer/store.js
 * Viewer data for three modes: live (API and SSE of the plugin's live server),
 * hosted (inline data and the hosting comments API), static (inline, no network).
 */
(function (global) {
  'use strict';

  var KC = global.KC;
  var BACKOFF = [1000, 2000, 4000, 8000, 15000];
  var LOST_AFTER = 4;
  var SILENCE_MS = 45000;

  function readJsonScript(doc, id) {
    var el = doc.getElementById(id);
    if (!el) return null;
    try {
      return JSON.parse(el.textContent);
    } catch (e) {
      return null;
    }
  }

  function dirUrl(href) {
    var u = new URL(href);
    u.search = '';
    u.hash = '';
    if (/\/index\.html$/.test(u.pathname)) u.pathname = u.pathname.slice(0, -'index.html'.length);
    else if (u.pathname.slice(-1) !== '/') u.pathname += '/';
    return u.href;
  }

  function withSlash(url) {
    return url.slice(-1) === '/' ? url : url + '/';
  }

  /** {canvas, tokens, sources, title, version} in validated form. */
  KC.normalizeData = function (raw) {
    var d = KC.isObject(raw) ? raw : {};
    var canvas = KC.isObject(d.canvas) ? d.canvas : {};
    var sources = Object.create(null);
    if (KC.isObject(d.sources)) {
      Object.keys(d.sources).forEach(function (k) {
        if (typeof d.sources[k] === 'string') sources[k] = d.sources[k];
      });
    }
    return {
      canvas: canvas,
      sources: sources,
      tokens: KC.isObject(d.tokens) ? d.tokens : null,
      title:
        typeof d.title === 'string' && d.title
          ? d.title
          : typeof canvas.title === 'string' && canvas.title
            ? canvas.title
            : 'Molly Design',
      version: KC.num(d.version) ? d.version : null,
    };
  };

  /** Only strings, numbers and booleans: an object from a foreign comments.json would break rendering. */
  function plainValues(values) {
    if (!KC.isObject(values)) return null;
    var out = {};
    Object.keys(values).forEach(function (name) {
      var type = typeof values[name];
      if (type === 'string' || type === 'number' || type === 'boolean') out[name] = values[name];
    });
    return out;
  }

  /** Comments from the server response: an array or {comments}; garbage is dropped. */
  KC.normalizeComments = function (raw) {
    var list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.comments) ? raw.comments : [];
    var out = [];
    list.forEach(function (c) {
      if (!KC.isObject(c) || typeof c.id !== 'string' || typeof c.board !== 'string') return;
      var point = KC.isObject(c.point) && KC.num(c.point.x) && KC.num(c.point.y) ? c.point : { x: 0, y: 0 };
      out.push({
        id: c.id,
        board: c.board,
        target: typeof c.target === 'string' ? c.target : null,
        label: typeof c.label === 'string' ? c.label : '',
        kind: typeof c.kind === 'string' ? c.kind : '',
        point: point,
        text: typeof c.text === 'string' ? c.text : '',
        error: typeof c.error === 'string' ? c.error : '',
        values: plainValues(c.values),
        author: typeof c.author === 'string' ? c.author : '',
        createdAt: typeof c.createdAt === 'string' ? c.createdAt : '',
        status: c.status === 'sent' || c.status === 'resolved' ? c.status : 'open',
        replies: Array.isArray(c.replies)
          ? c.replies
            .filter(function (r) { return KC.isObject(r) && typeof r.text === 'string'; })
            .map(function (r) { return { author: typeof r.author === 'string' ? r.author : '', text: r.text }; })
          : [],
        // handed to the agent but no confirmation came: it is not resent on its own
        unconfirmed: c.status === 'sent' && c.unconfirmed === true && c.source !== 'imported',
        source: c.source === 'hosted' || c.source === 'imported' ? c.source : 'local',
      });
    });
    out.sort(function (a, b) {
      return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
    });
    return out;
  };

  KC.createStore = function (win) {
    var doc = win.document;
    var config = readJsonScript(doc, 'kc-config') || {};
    var mode = config.mode === 'live' || config.mode === 'hosted' ? config.mode : 'static';
    var token = null;
    var apiBase = null;
    var filesBase = null;

    if (mode === 'live') {
      var url = new URL(win.location.href);
      token = url.searchParams.get('t');
      if (token !== null) {
        // Before any iframe is created: the token must not stay in the address or in the referrer.
        url.searchParams.delete('t');
        try {
          win.history.replaceState(win.history.state, '', url.pathname + url.search + url.hash);
        } catch (e) {
          /* file:// etc. */
        }
      }
      apiBase = withSlash(new URL(config.apiBase || 'api/', win.location.href).href);
      filesBase = withSlash(new URL(config.filesBase || 'files/', win.location.href).href);
    } else if (mode === 'hosted') {
      var base = dirUrl(win.location.href);
      apiBase = withSlash(new URL(config.apiBase || 'api/', base).href);
      filesBase = withSlash(new URL(config.filesBase || './', base).href);
    }

    function request(path, opts) {
      var o = opts || {};
      var headers = { Accept: 'application/json' };
      if (token) headers['X-Design-Token'] = token;
      if (o.body !== undefined) headers['Content-Type'] = 'application/json';
      return win
        .fetch(apiBase + path, {
          method: o.method || 'GET',
          headers: headers,
          body: o.body === undefined ? undefined : JSON.stringify(o.body),
          cache: 'no-store',
          credentials: 'same-origin',
        })
        .then(function (res) {
          if (!res.ok) {
            var e = new Error('HTTP ' + res.status);
            e.status = res.status;
            throw e;
          }
          if (res.status === 204) return null;
          return res.json().catch(function () { return null; });
        });
    }

    var store = {
      mode: mode,
      filesBase: filesBase,
      hasComments: mode !== 'static',
      hasToken: mode !== 'live' || !!token,

      /** Inline data (static and hosted), synchronous. */
      inline: function () {
        return KC.normalizeData(readJsonScript(doc, 'kc-canvas-data'));
      },

      load: function () {
        return request('canvas').then(KC.normalizeData);
      },

      listComments: function () {
        return request('comments').then(KC.normalizeComments);
      },
      createComment: function (body) {
        return request('comments', { method: 'POST', body: body });
      },
      patchComment: function (id, patch) {
        return request('comments/' + encodeURIComponent(id), { method: 'PATCH', body: patch });
      },
      deleteComment: function (id) {
        return request('comments/' + encodeURIComponent(id), { method: 'DELETE' });
      },
      sendComments: function (ids) {
        return request('comments/send', { method: 'POST', body: { ids: ids } });
      },
      postView: function (state) {
        if (mode !== 'live') return Promise.resolve();
        return request('view', { method: 'POST', body: state });
      },
      postErrors: function (board, errors) {
        if (mode !== 'live') return Promise.resolve();
        return request('errors', { method: 'POST', body: { board: board, errors: errors } });
      },

      authorName: function () {
        try {
          return win.localStorage.getItem('kc-author') || '';
        } catch (e) {
          return store.sessionAuthor || '';
        }
      },
      setAuthorName: function (name) {
        store.sessionAuthor = name;
        try {
          win.localStorage.setItem('kc-author', name);
        } catch (e) {
          /* private mode: the name lives until reload */
        }
      },

      /**
       * SSE with reconnect and backoff. onStatus('live'|'reconnecting'|'lost'),
       * onEvent(parsed event). Returns { close() }.
       */
      connect: function (handlers) {
        var es = null;
        var attempts = 0;
        var retry = 0;
        var watchdog = 0;
        var closed = false;

        function arm() {
          if (watchdog) win.clearTimeout(watchdog);
          watchdog = win.setTimeout(fail, SILENCE_MS);
        }

        function fail() {
          if (closed) return;
          if (es) es.close();
          es = null;
          if (watchdog) win.clearTimeout(watchdog);
          if (retry) return;
          var delay = BACKOFF[Math.min(attempts, BACKOFF.length - 1)];
          attempts++;
          handlers.onStatus(attempts >= LOST_AFTER ? 'lost' : 'reconnecting');
          retry = win.setTimeout(function () {
            retry = 0;
            open();
          }, delay);
        }

        function open() {
          if (closed || !win.EventSource) return;
          es = new win.EventSource(apiBase + 'events?t=' + encodeURIComponent(token || ''));
          es.onopen = function () {
            attempts = 0;
            handlers.onStatus('live');
            arm();
          };
          es.onerror = fail;
          ['hello', 'file', 'comments', 'ping'].forEach(function (type) {
            es.addEventListener(type, function (e) {
              arm();
              var parsed = KC.parseLiveEvent(type, e.data);
              if (parsed) handlers.onEvent(parsed);
            });
          });
        }

        open();
        return {
          close: function () {
            closed = true;
            if (retry) win.clearTimeout(retry);
            if (watchdog) win.clearTimeout(watchdog);
            if (es) es.close();
          },
        };
      },
    };
    return store;
  };
})(typeof window !== 'undefined' ? window : globalThis);

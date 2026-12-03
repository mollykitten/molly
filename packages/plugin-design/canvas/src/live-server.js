// The live canvas server (spec §3): one listener on 127.0.0.1 serving any
// number of canvas folders under /c/<canvasId>/ — viewer page, files, comments
// API and a server-sent event stream. It knows nothing about opencode: what
// happens to sent comments is the injected `onSend` hook, so the viewer's dev
// server reuses this module as is.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, realpathSync, statSync, watch } from 'node:fs';
import http from 'node:http';
import { join, sep } from 'node:path';
import { pipeline } from 'node:stream';

import { resolveInside, rootProblem } from './paths.js';
import {
  canvasId as readCanvasId, canvasTitle, canvasVersion, listBoards, readCanvasFile, readIndex, tokensName,
  readComments, addComment, updateComment, deleteComment, markSent, writeView, writeBoardErrors, STATE_DIR,
  isOwnComment, publicComment,
} from './store.js';
import { createSeal, defaultStateDir } from './trust.js';
import { LIMITS, sanitizeComment, sanitizePatch, sanitizeView, sanitizeErrors } from './viewer-data.js';

const HOST = '127.0.0.1';
const BODY_LIMIT = 64 * 1024;
const MAX_STREAMS = 40;
const DEBOUNCE_MS = 60;

const MIME = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  ico: 'image/x-icon', bmp: 'image/bmp', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const escapeForScript = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

/** Shown while scripts/build-viewer.mjs has no buildLiveViewerHtml(). */
function stubViewerHtml({ apiBase }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Molly Design</title>
<style>body{margin:0;padding:48px;font:15px/1.5 system-ui,sans-serif;background:#f4f4f2;color:#1b1b1a}li{font-family:ui-monospace,monospace}</style></head>
<body><h1 id="title">Molly Design</h1><p>The live viewer is not built into this version. Artboards in this canvas:</p><ul id="boards"></ul>
<script>
const api = ${escapeForScript(apiBase)};
const token = new URLSearchParams(location.search).get('t');
history.replaceState(null, '', location.pathname);
async function load() {
  const res = await fetch(api + '/canvas', { headers: { 'X-Design-Token': token } });
  if (!res.ok) return;
  const data = await res.json();
  document.getElementById('title').textContent = data.title;
  document.getElementById('boards').replaceChildren(...Object.keys(data.sources).map((name) => {
    const li = document.createElement('li');
    li.textContent = name;
    return li;
  }));
}
load();
new EventSource(api + '/events?t=' + encodeURIComponent(token)).addEventListener('file', load);
</script></body></html>
`;
}

/**
 * The page without its token — usually a reload: the viewer removes ?t from the
 * address on purpose, so a person needs the link again, not a JSON error.
 */
const NO_TOKEN_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><title>Molly Design: link needed</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100dvh;display:grid;place-content:center;padding:24px;font:15px/1.55 system-ui,sans-serif;background:#eceef2;color:#171a21}
main{max-width:420px}h1{margin:0 0 8px;font-size:20px;line-height:1.25;letter-spacing:-0.01em}p{margin:0 0 8px;color:#4a5060}code{font:13px ui-monospace,Menlo,monospace}
@media (prefers-color-scheme:dark){body{background:#16171b;color:#eceef2}p{color:#a9aebb}}</style></head>
<body><main><h1>Open the canvas from the link again</h1>
<p>After the page reloads, access is lost: the key is intentionally removed from the address.</p>
<p>The agent provides the link when it calls <code>design_init</code>.</p></main></body></html>
`;

/** The viewer page of work package B, when this checkout has it. */
async function defaultViewerHtml(bases) {
  const mod = await import(new URL('../scripts/build-viewer.mjs', import.meta.url).href);
  if (typeof mod.buildLiveViewerHtml !== 'function') return null;
  return mod.buildLiveViewerHtml(bases);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const realOrNull = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};

/**
 * @param {object} [options]
 * @param {string} [options.stateDir] private state directory (sealing key)
 * @param {string} [options.token] reuse a token (restore after a reload)
 * @param {number} [options.port] preferred port, 0 = any
 * @param {number} [options.retries] attempts to get the preferred port back
 * @param {number} [options.retryDelayMs]
 * @param {number} [options.pingMs] event stream heartbeat
 * @param {(comments: object[], info: {canvasId: string, root: string, title: string}) => any} [options.onSend]
 *   delivers comments to the agent. Resolving to anything but
 *   {delivered: false, reason} counts as delivered; throwing does not.
 *   {delivered: true, unconfirmed: true, reason}: handed over without a receipt —
 *   the comments are `sent`, flagged, and not sent again until reopened.
 * @param {(bases: {apiBase: string, filesBase: string}) => string | Promise<string>} [options.buildViewerHtml]
 * @param {boolean} [options.embeddable] the viewer page may be framed by the app window that shows it (the Design
 *   panel). The page is only served with the token, so a page that frames it still has nothing to show.
 * @param {(message: string) => void} [options.log]
 */
export function createLiveServer(options = {}) {
  const {
    port: wantedPort = 0, retries = 0, retryDelayMs = 100, pingMs = 20000, onSend,
    buildViewerHtml = defaultViewerHtml, log = () => {}, embeddable = false,
  } = options;
  const stateDir = options.stateDir ?? defaultStateDir();
  const seal = createSeal(stateDir);
  const token = typeof options.token === 'string' && options.token.length >= 32 ? options.token : randomBytes(32).toString('base64url');
  const tokenBytes = Buffer.from(token);
  const canvases = new Map(); // canvasId → {id, root, watcher, streams, timers}
  const inFlight = new Set(); // comment keys being delivered right now
  let server = null;
  let port = 0;
  let ping = null;
  let closing = null;

  const tokenMatches = (given) => {
    const bytes = Buffer.from(typeof given === 'string' ? given : '');
    return bytes.length === tokenBytes.length && timingSafeEqual(bytes, tokenBytes);
  };

  // --- events ------------------------------------------------------------------

  const write = (res, event, data) => {
    if (res.writableEnded || res.destroyed) return;
    // a reader that stopped reading must not grow the buffer forever
    if (res.writableLength > 1024 * 1024) return res.destroy();
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const broadcast = (entry, event, data) => {
    for (const res of entry.streams) write(res, event, data);
  };
  const debounce = (entry, key, fn) => {
    clearTimeout(entry.timers.get(key));
    entry.timers.set(key, setTimeout(() => {
      entry.timers.delete(key);
      try {
        fn();
      } catch (e) {
        log(`event failed: ${e?.message ?? e}`);
      }
    }, DEBOUNCE_MS));
  };
  const commentsChanged = (entry) => debounce(entry, 'comments', () => broadcast(entry, 'comments', {}));

  function onFile(entry, filename) {
    const path = String(filename).split('\\').join('/');
    if (path === `${STATE_DIR}/comments.json`) return commentsChanged(entry);
    if (path.split('/').some((p) => p.startsWith('.') || p === 'node_modules') || /(~|\.tmp|\.swp)$/.test(path)) return;
    debounce(entry, `file:${path}`, () => {
      let stat = null;
      try {
        stat = statSync(join(entry.root, path));
      } catch {}
      if (stat?.isDirectory()) return;
      let kind = 'asset';
      if (path === 'canvas.json') kind = 'index';
      else if (!path.includes('/') && path.endsWith('.dc.html')) kind = 'board';
      else if (path === tokensName(readIndex(entry.root).canvas)) kind = 'tokens';
      broadcast(entry, 'file', { path, kind, deleted: !stat });
    });
  }

  /** Without a watcher the canvas is still served; viewers just see no live updates. */
  function startWatching(entry) {
    try {
      const watcher = watch(realpathSync(entry.root), { recursive: true }, (_event, filename) => {
        if (filename) onFile(entry, filename);
      });
      watcher.on('error', (e) => {
        log(`watching ${entry.root} failed: ${e.message}`);
        watcher.close();
        if (entry.watcher === watcher) entry.watcher = null;
      });
      entry.watcher = watcher;
    } catch (e) {
      log(`cannot watch ${entry.root}: ${e?.message ?? e}`);
    }
  }

  function dropCanvas(entry) {
    entry.watcher?.close();
    for (const timer of entry.timers.values()) clearTimeout(timer);
    entry.timers.clear();
    for (const res of entry.streams) res.end();
    entry.streams.clear();
    canvases.delete(entry.id);
  }

  // --- responses ---------------------------------------------------------------

  const send = (res, status, type, body, headers = {}) => {
    res.writeHead(status, {
      'content-type': type,
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...headers,
    });
    res.end(res.req.method === 'HEAD' ? undefined : body);
  };
  const json = (res, status, value, headers) => send(res, status, MIME.json, JSON.stringify(value), headers);

  function readBody(req) {
    return new Promise((resolve, reject) => {
      if (Number(req.headers['content-length']) > BODY_LIMIT) {
        return reject(new HttpError(413, 'body is larger than 64 KB'));
      }
      const chunks = [];
      let size = 0;
      let tooBig = false;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > BODY_LIMIT) {
          tooBig = true;
          chunks.length = 0;
          reject(new HttpError(413, 'body is larger than 64 KB'));
        } else if (!tooBig) chunks.push(chunk);
      });
      req.on('end', () => {
        if (tooBig) return;
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new HttpError(400, 'body is not valid JSON'));
        }
      });
      req.on('error', () => reject(new HttpError(400, 'request aborted')));
    });
  }

  const checked = (result) => {
    if (result.error) throw new HttpError(400, result.error);
    return result;
  };

  // --- routes ------------------------------------------------------------------

  function serveFile(res, entry, raw) {
    let rel;
    try {
      rel = raw.split('/').map((part) => {
        const decoded = decodeURIComponent(part);
        if (decoded.includes('/')) throw new Error('encoded slash');
        return decoded;
      }).join('/');
    } catch {
      throw new HttpError(400, 'bad path');
    }
    const at = resolveInside(entry.root, rel);
    if (at.error) throw new HttpError(404, 'not found');
    const stat = statSync(at.real);
    if (!stat.isFile()) throw new HttpError(404, 'not found');
    const ext = /\.([a-z0-9]+)$/i.exec(at.real)?.[1].toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      // no length on GET: the agent may be rewriting the file while it streams
      ...(res.req.method === 'HEAD' ? { 'content-length': stat.size } : {}),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      // artboards load assets from an opaque origin
      'access-control-allow-origin': '*',
      // opened directly, a file is an opaque, script-less document, never this origin
      'content-security-policy': 'sandbox',
    });
    if (res.req.method === 'HEAD') return res.end();
    // pipeline closes the file when the reader goes away halfway
    pipeline(createReadStream(at.real), res, () => {});
  }

  function canvasPayload(entry) {
    const index = readIndex(entry.root);
    // the browser is told what is wrong, not where this folder is
    if (index.error) throw new HttpError(422, index.error.replaceAll(entry.root + sep, ''));
    const sources = {};
    for (const name of listBoards(entry.root)) {
      const text = readCanvasFile(entry.root, name);
      if (text !== null) sources[name] = text;
    }
    let tokens = null;
    try {
      tokens = JSON.parse(readCanvasFile(entry.root, tokensName(index.canvas)) ?? 'null');
    } catch {}
    return {
      canvas: index.canvas,
      tokens,
      sources,
      version: canvasVersion(entry.root),
      title: canvasTitle(entry.root, index.canvas),
    };
  }

  async function deliver(entry, body) {
    const ids = body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > LIMITS.sendIds || !ids.every((id) => typeof id === 'string')) {
      throw new HttpError(400, `"ids" must be a list of 1–${LIMITS.sendIds} comment ids`);
    }
    const key = (c) => `${entry.id}/${c.id}`;
    const unresolved = readComments(entry.root).filter(
      (c) => ids.includes(c.id) && c.status !== 'resolved' && !inFlight.has(key(c)),
    );
    // one that may already have arrived is repeated only after the user reopens it
    const doubtful = (c) => c.status === 'sent' && c.unconfirmed === true;
    const wanted = unresolved.filter((c) => !doubtful(c));
    // only text submitted through a viewer here may speak for the user
    const batch = wanted.filter((c) => isOwnComment(c, seal));
    if (!batch.length) {
      let reason = 'nothing to send: no unresolved comments with these ids';
      if (wanted.length) reason = 'these comments came with the folder, not from this viewer — write a new comment to send one';
      else if (unresolved.length) reason = 'already sent, receipt not confirmed — reopen a comment to send it again';
      return { delivered: false, reason };
    }
    if (!onSend) return { delivered: false, reason: 'this server has no way to deliver comments to an agent' };
    for (const c of batch) inFlight.add(key(c));
    let result;
    try {
      const title = canvasTitle(entry.root);
      const outgoing = batch.map((c) => publicComment(c, seal));
      result = await onSend(structuredClone(outgoing), { canvasId: entry.id, root: entry.root, title });
    } catch (e) {
      result = { delivered: false, reason: String(e?.message ?? e).slice(0, 300) };
    } finally {
      for (const c of batch) inFlight.delete(key(c));
    }
    if (result?.delivered === false) {
      // queued: the host put them in the user's own message; they count as sent when that message goes out
      return { delivered: false, ...(result.queued === true ? { queued: true } : {}), reason: result.reason ?? 'not delivered' };
    }
    const unconfirmed = result?.unconfirmed === true;
    markSent(entry.root, batch, { unconfirmed });
    commentsChanged(entry);
    const skipped = wanted.length - batch.length;
    const reasons = [
      ...(unconfirmed ? [result.reason ?? 'receipt not confirmed'] : []),
      ...(skipped ? [`${skipped} comment(s) that came with the folder were not sent`] : []),
    ];
    return {
      delivered: true,
      ...(unconfirmed ? { unconfirmed } : {}),
      ...(reasons.length ? { reason: reasons.join('; ') } : {}),
    };
  }

  async function api(req, res, entry, route, query) {
    const method = req.method;
    if (route === '/events' && method === 'GET') {
      if (!tokenMatches(query.get('t'))) throw new HttpError(401, 'missing or wrong token');
      if (entry.streams.size >= MAX_STREAMS) throw new HttpError(429, 'too many event streams');
      req.socket.setTimeout(0);
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-accel-buffering': 'no',
      });
      entry.streams.add(res);
      res.on('close', () => entry.streams.delete(res));
      write(res, 'hello', { version: canvasVersion(entry.root) });
      return;
    }
    if (!tokenMatches(req.headers['x-design-token'])) throw new HttpError(401, 'missing or wrong token');

    const one = /^\/comments\/([A-Za-z0-9_-]{1,64})$/.exec(route);
    if (route === '/canvas' && method === 'GET') return json(res, 200, canvasPayload(entry));
    if (route === '/comments' && method === 'GET') {
      return json(res, 200, { comments: readComments(entry.root).map((c) => publicComment(c, seal)) });
    }
    if (route === '/comments' && method === 'POST') {
      const { comment } = checked(sanitizeComment(await readBody(req)));
      const created = addComment(entry.root, comment, seal);
      if (!created) throw new HttpError(409, 'too many comments — delete resolved ones');
      commentsChanged(entry);
      return json(res, 200, publicComment(created, seal));
    }
    if (route === '/comments/send' && method === 'POST') return json(res, 200, await deliver(entry, await readBody(req)));
    if (one && method === 'PATCH') {
      const { patch } = checked(sanitizePatch(await readBody(req)));
      const updated = updateComment(entry.root, one[1], patch, seal);
      if (updated === false) {
        throw new HttpError(409, 'this comment came with the folder: its text cannot be edited — add a new comment');
      }
      if (!updated) throw new HttpError(404, 'no such comment');
      commentsChanged(entry);
      return json(res, 200, publicComment(updated, seal));
    }
    if (one && method === 'DELETE') {
      if (!deleteComment(entry.root, one[1])) throw new HttpError(404, 'no such comment');
      commentsChanged(entry);
      return json(res, 200, { ok: true });
    }
    if (route === '/view' && method === 'POST') {
      const { view } = checked(sanitizeView(await readBody(req)));
      writeView(entry.root, view);
      return json(res, 200, { ok: true });
    }
    if (route === '/errors' && method === 'POST') {
      const report = checked(sanitizeErrors(await readBody(req)));
      writeBoardErrors(entry.root, report.board, report.errors);
      return json(res, 200, { ok: true });
    }
    throw new HttpError(404, 'not found');
  }

  async function handle(req, res) {
    // Host is checked on every request: a rebound DNS name must reach nothing.
    const host = String(req.headers.host ?? '').toLowerCase();
    if (host !== `${HOST}:${port}` && host !== `localhost:${port}`) throw new HttpError(403, 'unexpected Host header');
    const reading = req.method === 'GET' || req.method === 'HEAD';
    if (!reading && req.headers.origin !== `http://${host}`) throw new HttpError(403, 'unexpected Origin');

    // The raw path: no normalization of "..", and no URL parsing surprises.
    const at = req.url.indexOf('?');
    const path = at === -1 ? req.url : req.url.slice(0, at);
    const query = new URLSearchParams(at === -1 ? '' : req.url.slice(at + 1));
    const m = /^\/c\/([A-Za-z0-9_-]{22})(\/.*)$/.exec(path);
    const entry = m && canvases.get(m[1]);
    // a folder replaced by a link to somewhere else is no longer this canvas
    if (!entry || realOrNull(entry.root) !== entry.real) throw new HttpError(404, 'not found');
    const rest = m[2];

    if (rest.startsWith('/files/')) {
      if (!reading) throw new HttpError(405, 'read only');
      return serveFile(res, entry, rest.slice('/files/'.length));
    }
    if (rest.startsWith('/api/')) return api(req, res, entry, rest.slice('/api'.length), query);
    if (rest === '/' && reading) {
      if (!tokenMatches(query.get('t'))) {
        return send(res, 401, MIME.html, NO_TOKEN_PAGE, {
          'referrer-policy': 'no-referrer',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'",
        });
      }
      const bases = { apiBase: `/c/${entry.id}/api`, filesBase: `/c/${entry.id}/files/` };
      let html = null;
      try {
        html = await buildViewerHtml(bases);
      } catch (e) {
        log(`viewer build failed: ${e?.message ?? e}`);
      }
      return send(res, 200, MIME.html, typeof html === 'string' && html ? html : stubViewerHtml(bases), {
        'referrer-policy': 'no-referrer',
        ...(embeddable ? {} : { 'x-frame-options': 'DENY' }),
        'content-security-policy': // `*` covers http(s) pages only; the packaged app's window is `oc://renderer`, which needs its own entry
        embeddable ? 'frame-ancestors * oc:' : "frame-ancestors 'none'",
      });
    }
    throw new HttpError(404, 'not found');
  }

  const onRequest = (req, res) => {
    req.on('error', () => {});
    res.on('error', () => {});
    handle(req, res).catch((e) => {
      if (!(e instanceof HttpError)) log(`${req.method} failed: ${e?.stack ?? e}`);
      if (res.headersSent) return res.destroy();
      const status = e instanceof HttpError ? e.status : 500;
      // an unread body would be parsed as the next request
      if (!req.complete) res.setHeader('connection', 'close');
      // other errors name paths and file content: they stay in the log
      json(res, status, { error: e instanceof HttpError ? e.message : 'internal error' });
      if (!req.complete) req.resume();
    });
  };

  const listenOnce = (p) =>
    new Promise((resolve, reject) => {
      const candidate = http.createServer(onRequest);
      candidate.on('clientError', (_e, socket) => socket.destroy());
      candidate.once('error', reject);
      candidate.listen({ host: HOST, port: p, exclusive: true }, () => {
        candidate.off('error', reject);
        candidate.on('error', (e) => log(`server error: ${e.message}`));
        resolve(candidate);
      });
    });

  return {
    token,
    get port() {
      return port;
    },

    /** @returns {Promise<{port: number, portChanged: boolean}>} */
    async listen() {
      if (server) return { port, portChanged: false };
      for (let attempt = 0; wantedPort && !server; attempt++) {
        try {
          server = await listenOnce(wantedPort);
        } catch (e) {
          if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e;
          if (attempt >= retries) break;
          await wait(retryDelayMs);
        }
      }
      server ??= await listenOnce(0);
      port = server.address().port;
      ping = setInterval(() => {
        for (const entry of canvases.values()) broadcast(entry, 'ping', {});
      }, pingMs);
      ping.unref();
      return { port, portChanged: !!wantedPort && port !== wantedPort };
    },

    /**
     * Serves a canvas folder. Throws when the folder may not be served. `live`:
     * false when this system cannot watch it for changes.
     */
    addCanvas(root) {
      const problem = rootProblem(root, { stateDir });
      if (problem) throw new Error(problem);
      let id = readCanvasId(root, seal);
      // a copied folder carries the id of the original
      const holder = canvases.get(id);
      if (holder && holder.root !== root) {
        let same = false;
        try {
          same = realpathSync(holder.root) === realpathSync(root);
        } catch {}
        let alive = true;
        try {
          statSync(holder.root);
        } catch {
          alive = false;
        }
        if (!same && alive) id = readCanvasId(root, seal, { fresh: true });
      }
      for (const entry of [...canvases.values()]) if (entry.root === root && entry.id !== id) dropCanvas(entry);
      let entry = canvases.get(id);
      if (entry && entry.root !== root) {
        dropCanvas(entry);
        entry = undefined;
      }
      if (!entry) {
        entry = { id, root, real: realOrNull(root), watcher: null, streams: new Set(), timers: new Map() };
        canvases.set(id, entry);
      }
      if (!entry.watcher) startWatching(entry);
      return { canvasId: id, url: this.viewerUrl(id), live: !!entry.watcher };
    },

    removeCanvas(id) {
      const entry = canvases.get(id);
      if (entry) dropCanvas(entry);
    },

    viewerUrl: (id) => `http://${HOST}:${port}/c/${id}/?t=${token}`,
    notifyComments(id) {
      const entry = canvases.get(id);
      if (entry) commentsChanged(entry);
    },
    /** Open event streams — how many viewers are watching a canvas. */
    clientCount: (id) => canvases.get(id)?.streams.size ?? 0,

    /** Ends streams, closes watchers and frees the port. Safe to call twice. */
    close() {
      closing ??= (async () => {
        clearInterval(ping);
        for (const entry of [...canvases.values()]) dropCanvas(entry);
        if (!server) return;
        const done = new Promise((resolve) => server.close(() => resolve()));
        server.closeAllConnections();
        await done;
        server = null;
      })();
      return closing;
    },
  };
}

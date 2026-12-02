// Shared helpers for the plugin-side tests (not a test file).

import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function makeTmp(tag = 'x') {
  return realpathSync(mkdtempSync(join(tmpdir(), `kc-${tag}-`)));
}

export function board(title = 'Main', body = `<h1 style="font-family: 'Fraunces', serif">${title}</h1>`) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title><script src="./support.js"></${'script'}></head>
<body>
<x-dc><helmet><style>body{margin:0}</style></helmet>
<div style="width: 640px; height: 400px; background: #ffffff; color: #111111">${body}</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":640,"height":400}}'>
class Component extends DCLogic { renderVals() { return {}; } }
</${'script'}>
</body>
</html>
`;
}

export function index(over = {}) {
  return {
    v: 3,
    title: 'Test Canvas',
    launch: { view: 'canvas' },
    pages: [],
    boards: { 'Main.dc.html': { x: 0, y: 0, w: 640, h: 400 } },
    order: ['Main.dc.html'],
    notes: {},
    designSystems: [],
    ...over,
  };
}

/** A canvas folder with an index and one valid board. */
export function makeCanvas(tag = 'canvas', { canvas = index(), files = {} } = {}) {
  const root = join(makeTmp(tag), 'design');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'canvas.json'), typeof canvas === 'string' ? canvas : JSON.stringify(canvas));
  const all = { 'Main.dc.html': board(), ...files };
  for (const [name, data] of Object.entries(all)) {
    if (data === null) continue;
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), data);
  }
  return root;
}

/** Raw request with full control over Host and Origin. */
export function request(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        let json = null;
        try {
          json = JSON.parse(raw.toString('utf8'));
        } catch {}
        resolve({ status: res.statusCode, headers: res.headers, raw, text: raw.toString('utf8'), json });
      });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
}

/** An authenticated API client for one canvas of a running server. */
export function apiClient(server, canvasId) {
  const origin = `http://127.0.0.1:${server.port}`;
  return (method, path, body, headers = {}) =>
    request(server.port, {
      method,
      path: `/c/${canvasId}/api${path}`,
      headers: {
        'x-design-token': server.token,
        ...(method === 'GET' ? {} : { origin, 'content-type': 'application/json' }),
        ...headers,
      },
      body,
    });
}

/** Reads a server-sent event stream into a queue. */
export function openEvents(port, path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, agent: false }, (res) => {
      const events = [];
      const waiters = [];
      let buffer = '';
      let ended = false;
      const pump = () => {
        for (const w of [...waiters]) {
          const hit = events.find(w.match);
          if (!hit) continue;
          waiters.splice(waiters.indexOf(w), 1);
          clearTimeout(w.timer);
          w.resolve(hit);
        }
      };
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        let at;
        while ((at = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          if (!event) continue;
          const data = /^data: (.*)$/m.exec(block)?.[1];
          events.push({ event, data: data ? JSON.parse(data) : null });
        }
        pump();
      });
      const closed = new Promise((done) => {
        const finish = () => {
          ended = true;
          done();
        };
        res.on('end', finish);
        res.on('close', finish);
      });
      res.on('error', () => {});
      resolve({
        status: res.statusCode,
        headers: res.headers,
        events,
        closed,
        get ended() {
          return ended;
        },
        waitFor(match, timeout = 3000) {
          return new Promise((ok, fail) => {
            const timer = setTimeout(
              () => fail(new Error(`no matching event; got ${JSON.stringify(events)}`)),
              timeout,
            );
            waiters.push({ match, resolve: ok, timer });
            pump();
          });
        },
        close: () => req.destroy(),
      });
    });
    req.on('error', reject);
  });
}

// Servers started by tests keep their secret here, never in the real home.
process.env.MOLLY_DESIGN_STATE_DIR = makeTmp('default-state');

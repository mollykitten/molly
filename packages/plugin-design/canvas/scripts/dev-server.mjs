#!/usr/bin/env node
// Molly Design — the live server without opencode, for viewer development.
//
// Usage:
//   node scripts/dev-server.mjs <root> [--port N] [--fail-send]
//   node scripts/dev-server.mjs <root> resolve <commentId> <reply text>
//
// The server is the plugin's own src/live-server.js (spec §3). `send` only
// prints the message the plugin would deliver into the session (§5); the second
// form plays the agent: it replies to a comment and resolves it.

import { existsSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';

import { bridgeMessage } from '../src/agent-text.js';
import { createLiveServer } from '../src/live-server.js';
import { resolveComment } from '../src/store.js';

function usage() {
  return 'usage: node scripts/dev-server.mjs <root> [--port N] [--fail-send]\n'
    + '       node scripts/dev-server.mjs <root> resolve <commentId> <reply>';
}

/** @returns {Promise<number | null>} exit code, or null while serving */
export async function main(argv = process.argv.slice(2)) {
  const root = argv[0] && !argv[0].startsWith('-') ? resolvePath(argv[0]) : null;
  if (!root) {
    process.stderr.write(`${usage()}\n`);
    return 2;
  }
  if (argv[1] === 'resolve') {
    const done = argv[2] && argv[3] && resolveComment(root, argv[2], argv.slice(3).join(' '));
    process.stdout.write(done ? `resolved ${done.id}\n` : 'no such comment (or no reply text)\n');
    return done ? 0 : 1;
  }
  const at = argv.indexOf('--port');
  const port = at === -1 ? 0 : Number(argv[at + 1]);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    process.stderr.write(`${usage()}\n`);
    return 2;
  }
  if (!existsSync(join(root, 'canvas.json'))) throw new Error(`no canvas.json in ${root}`);

  const failSend = argv.includes('--fail-send');
  const server = createLiveServer({
    port,
    log: (text) => process.stderr.write(`dev-server: ${text}\n`),
    onSend(comments, info) {
      process.stdout.write(`\n--- send ---\n${bridgeMessage({ title: info.title, root: info.root, comments })}\n--- end ---\n`);
      return failSend ? { delivered: false, reason: 'no active session (--fail-send)' } : { delivered: true };
    },
  });
  const { portChanged } = await server.listen();
  if (portChanged) process.stderr.write(`dev-server: port ${port} is taken, using ${server.port}\n`);
  let url;
  try {
    url = server.addCanvas(root).url;
  } catch (e) {
    await server.close();
    throw e;
  }
  // the handlers first: whoever reads the URL may stop the server right away
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => server.close().then(() => process.exit(0)));
  }
  process.stdout.write(`molly-design dev server\n${url}\n`);
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then(
    (code) => {
      if (code !== null) process.exit(code);
    },
    (e) => {
      process.stderr.write(`dev-server: ${e.message}\n`);
      process.exit(1);
    },
  );
}

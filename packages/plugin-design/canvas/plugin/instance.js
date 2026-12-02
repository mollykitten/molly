// Molly Design: one instance per project directory.
//
// The agent writes artboards with its own file tools; the instance serves them
// live, checks the work and keeps the comment threads:
//   init      create/find the canvas, start the live viewer
//   check     format errors, design lint, render errors from the viewer
//   comments  list viewer comments
//   resolve   reply to comments and close them
//   view      what the viewer is looking at
//
// Ported from kitten-canvas `plugin/index.js` (see PROVENANCE.md). The host
// glue (tool registration, the auto-check hook, RPC to the window) lives in
// ../../src/*.ts; this file knows nothing about the plugin API.

import { cpSync, existsSync, lstatSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLiveServer } from '../src/live-server.js';
import { buildLiveViewerHtml } from '../scripts/build-viewer.mjs';
import * as store from '../src/store.js';
import { resolveRoot, rootProblem, linkProblem, isInside, expandHome } from '../src/paths.js';
import { readRegistry, updateRegistry } from '../src/registry.js';
import { createSeal, defaultStateDir, designHome } from '../src/trust.js';
import { checkCanvas, formatCheck, findingLine } from '../src/check.js';
import * as agentText from '../src/agent-text.js';

const DEMO_SOURCE = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'spring-menu');
const HOOK_LINES = 5;
const MAX_LISTED = 50;
const WRITE_TOOLS = new Set(['write', 'edit', 'multiedit', 'patch', 'apply_patch']);

const message = (e) => String(e?.message ?? e);

function freshIndex() {
  return {
    v: 3,
    createdOnFiles: { v: 1, at: new Date().toISOString() },
    title: 'Untitled Canvas',
    launch: { view: 'canvas' },
    pages: [],
    boards: {},
    order: [],
    notes: {},
    designSystems: [],
  };
}

const lstatOrNull = (path) => {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
};

/**
 * One spelling per folder: the registry and the canvas id are keyed by path, so
 * a symlinked or differently-cased spelling must not become a second canvas.
 */
const canonical = (path) => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** Makes sure <root>/canvas.json exists; true when this call created it. */
function ensureIndex(root) {
  const path = join(root, 'canvas.json');
  const found = lstatOrNull(path);
  if (found) {
    // A symlink is tolerated only when it ends in a regular file: creating
    // through a dangling one would write outside the canvas folder.
    let file = found.isFile();
    if (found.isSymbolicLink()) {
      try {
        file = statSync(path).isFile();
      } catch {
        throw new Error(`${path} is a dangling symlink — not a canvas index`);
      }
    }
    if (!file) throw new Error(`${path} exists and is not a file`);
    return false;
  }
  mkdirSync(root, { recursive: true });
  // 'wx' never follows or replaces an entry that appeared in the meantime
  writeFileSync(path, `${JSON.stringify(freshIndex(), null, 2)}\n`, { flag: 'wx' });
  return true;
}

/**
 * The state folder (comments, the canvas id, render reports) is not part of the design and must not be committed.
 * Written for every canvas that is opened, also one that came with a folder, and never over an existing file.
 */
function ensureIgnore(root) {
  try {
    writeFileSync(join(root, '.gitignore'), `${store.STATE_DIR}/\n`, { flag: 'wx' });
  } catch {}
}

/**
 * @param {object} input
 * @param {string} input.directory absolute project directory
 * @param {string} [input.stateDir] private state (sealing key, registry)
 * @param {{viewer?: object, demo?: Record<string, string>}} [input.assets] the viewer's files and the demo board's files as
 *   texts, for a host that cannot read them from disk (a compiled binary). `demo` maps a file name to its text, or to
 *   `{ base64 }` for a binary file. Without it both are read from this package's folders.
 * @param {(root: string, info: {canvasId: string, url: string, sessionID?: string}) => void} [input.onCanvas]
 *   a canvas was initialised or taken over
 * @param {(comments: object[], info: {canvasId: string, root: string, title: string}) => any} [input.deliver]
 *   hands viewer comments to the agent; see createLiveServer `onSend`
 * @param {(text: string) => void} [input.log]
 */
export function createInstance({ directory, stateDir = defaultStateDir(), assets, onCanvas, deliver, log = () => {} }) {
  const seal = createSeal(stateDir);
  let server = null;
  let starting = null;
  let disposed = false;
  /** The canvas the panel shows: the last one initialised in this directory. */
  let current = null;

  const send =
    deliver ??
    (() => ({
      delivered: false,
      reason: 'comments are not delivered to the agent from here yet — tell the agent in the chat',
    }));

  async function ensureServer() {
    if (disposed) throw new Error('the plugin is shutting down — call the tool again');
    if (server) return server;
    starting ??= (async () => {
      const created = createLiveServer({
        stateDir,
        port: 0,
        onSend: send,
        log,
        embeddable: true,
        // The viewer page is assembled here, from the host's texts when it has them: the live server's own loader
        // imports the build script by a path that a compiled binary does not have.
        buildViewerHtml: (bases) => buildLiveViewerHtml({ ...bases, assets: assets?.viewer }),
      });
      await created.listen();
      if (disposed) {
        await created.close();
        throw new Error('the plugin is shutting down — call the tool again');
      }
      server = created;
      return created;
    })().finally(() => {
      starting = null;
    });
    return starting;
  }

  /** Writes this instance's port and token into its registry entries. */
  function syncRegistry(extra = {}) {
    updateRegistry(stateDir, (registry) => {
      Object.assign(registry, extra);
      for (const entry of Object.values(registry)) {
        if (entry.directory === directory) Object.assign(entry, { port: server.port, token: server.token });
      }
    });
  }

  async function dispose() {
    disposed = true;
    await starting?.catch(() => {});
    await server?.close();
    server = null;
  }

  // --- shared helpers -------------------------------------------------------------

  function rootOf(input) {
    if (input.root !== undefined && typeof input.root !== 'string') throw new Error('"root" must be a folder path');
    const root = resolveRoot(input.root, directory);
    const link = linkProblem(root, directory);
    if (link) {
      throw new Error(`${root} is a link that ${link} (${canonical(root)}) — pass the real folder as "root" only if the user wants it`);
    }
    return root;
  }

  function existingCanvas(input) {
    const root = rootOf(input);
    if (!existsSync(join(root, 'canvas.json'))) {
      throw new Error(`no canvas at ${root} — call design_init first (or pass the right "root")`);
    }
    return canonical(root);
  }

  const unresolved = (comment) => comment.status !== 'resolved';

  /** The id a canvas already has, without creating one. */
  const knownId = (root) => store.existingCanvasId(root, seal);

  // --- tools ------------------------------------------------------------------------

  async function init(input, context) {
    const requested = rootOf(input);
    const problem = rootProblem(requested, { stateDir });
    if (problem) throw new Error(problem);
    const created = ensureIndex(requested);
    ensureIgnore(requested);
    const root = canonical(requested);
    await ensureServer();
    // a folder copied with its state folder must not share the original's id
    const registry = readRegistry(stateDir);
    const id = store.canvasId(root, seal);
    if (Object.entries(registry).some(([other, e]) => other !== root && e.canvasId === id && existsSync(other))) {
      store.canvasId(root, seal, { fresh: true });
    }
    const { canvasId, url, live } = server.addCanvas(root);
    const now = new Date().toISOString();
    // an index written just now makes a new canvas, even where one was before
    const known = created ? null : registry[root];
    // a canvas that had artboards before it was first registered keeps its own
    // look, and so does one from before the registry recorded createdAt
    const adopted = known ? !!known.adopted || !known.createdAt : store.listBoards(root).length > 0;
    syncRegistry({
      [root]: {
        directory,
        canvasId,
        sessionID: context?.sessionID ?? null,
        port: server.port,
        token: server.token,
        createdAt: known ? (known.createdAt ?? known.updatedAt ?? now) : now,
        adopted: adopted || undefined,
        updatedAt: now,
      },
    });
    current = { root, canvasId, url };
    onCanvas?.(root, { canvasId, url, sessionID: context?.sessionID });
    const index = store.readIndex(root);
    const boards = index.canvas?.boards ? Object.keys(index.canvas.boards).length : 0;
    let open = '0';
    const notes = [];
    try {
      const pending = store.readComments(root).filter(unresolved);
      const foreign = pending.filter((c) => !store.isOwnComment(c, seal)).length;
      open = `${pending.length}${foreign ? ` (${foreign} came with the folder and are not from the user)` : ''}`;
    } catch (e) {
      notes.push(`WARN ${message(e)}`);
    }
    if (index.error) notes.push(`WARN ${index.error}`);
    if (!live) {
      notes.push('WARN live updates are off: this system cannot watch the folder, so the user has to reopen the Design panel to see changes.');
    }
    if (!isInside(directory, root)) {
      notes.push(`WARN ${root} is outside the project directory (${directory}): the viewer serves every non-hidden file in it. Make sure the user meant this folder.`);
    }
    if (['.git', 'package.json'].some((name) => existsSync(join(root, name)))) {
      notes.push(`WARN ${root} looks like a whole project: the viewer serves every non-hidden file in it. Prefer a dedicated folder such as .molly/design/.`);
    }
    return [
      'Canvas ready.',
      `canvasPath: ${join(root, 'canvas.json')}`,
      `created: ${created}`,
      `artboards: ${boards}, open comments: ${open}`,
      'The Design panel in the session is showing this canvas and updates as you write files.',
      ...notes,
      `Next: write each artboard as a .dc.html file in ${root} with your file tools, list it in canvas.json, and run design_check after each file.`,
    ].join('\n');
  }

  async function check(input) {
    const root = existingCanvas(input);
    const { files } = input;
    if (files !== undefined && (!Array.isArray(files) || !files.every((f) => typeof f === 'string' && f))) {
      throw new Error('"files" must be a list of file names, e.g. ["Main.dc.html"]');
    }
    return formatCheck(checkCanvas(root, { files, stateDir }));
  }

  async function comments(input) {
    const root = existingCanvas(input);
    const status = input.status ?? 'open';
    if (status !== 'open' && status !== 'all') throw new Error('"status" must be "open" or "all"');
    const wanted = (c) => status === 'all' || unresolved(c);
    const notes = [];
    const items = [];
    try {
      const source = (c) => (store.isOwnComment(c, seal) ? 'local' : 'imported');
      items.push(...store.readComments(root).filter(wanted).map((c) => agentText.listedComment(c, source(c))).filter(Boolean));
    } catch (e) {
      notes.push(`ERROR ${message(e)}`);
    }
    const shown = items.slice(0, MAX_LISTED);
    if (items.length > shown.length) {
      notes.push(`Note: ${items.length - shown.length} more comment(s) not shown — resolve these, then call design_comments again.`);
    }
    return agentText.commentsReport({ title: store.canvasTitle(root), root, items: shown, status, notes });
  }

  async function resolveComments(input) {
    const root = existingCanvas(input);
    const { items } = input;
    if (!Array.isArray(items) || !items.length || items.length > 100) {
      throw new Error('"items" must be a list like [{"id": "c_x", "reply": "what changed"}]');
    }
    const local = new Set(store.readComments(root).map((c) => c.id));
    const lines = [];
    for (const item of items) {
      const id = typeof item?.id === 'string' ? item.id : '?';
      const fail = (why) => lines.push(`ERROR ${agentText.plainLine(id, 70)} — ${why}`);
      const reply = typeof item?.reply === 'string' ? item.reply.trim().slice(0, 4000) : '';
      if (!agentText.COMMENT_ID_RE.test(id)) {
        fail('not a comment id');
      } else if (!reply) {
        fail('"reply" is empty: say in one line what you changed');
      } else if (local.has(id)) {
        store.resolveComment(root, id, reply);
        lines.push(`resolved ${id}`);
      } else {
        fail('no such comment');
      }
    }
    const canvas = knownId(root);
    if (canvas) server?.notifyComments(canvas);
    return lines.join('\n');
  }

  async function view(input) {
    const root = existingCanvas(input);
    const state = store.readRuntime(root).view;
    if (!state) return 'viewer not open — nothing has been reported yet. Ask the user to open the Design panel.';
    const canvas = knownId(root);
    const connected = !!canvas && (server?.clientCount(canvas) ?? 0) > 0;
    return agentText.viewReport({ root, view: state, connected });
  }

  // --- the panel -------------------------------------------------------------------

  /**
   * Where the panel should point: the canvas the agent initialised, else the
   * project's default one when it exists on disk, else null (the caller shows
   * a demo).
   */
  async function viewerTarget() {
    if (current && existsSync(join(current.root, 'canvas.json'))) {
      await ensureServer();
      const { url } = server.addCanvas(current.root);
      return { root: current.root, url };
    }
    const fallback = canonical(resolveRoot(undefined, directory));
    if (!existsSync(join(fallback, 'canvas.json')) || rootProblem(fallback, { stateDir }) || linkProblem(fallback, directory)) {
      return null;
    }
    await ensureServer();
    const { url } = server.addCanvas(fallback);
    return { root: fallback, url };
  }

  /**
   * The demo board (the spring menu), for a project that has no canvas yet. It is
   * copied into the data folder first: the viewer writes its state next to
   * the artboards, and the packaged fixture must stay as it was.
   */
  async function demoViewer() {
    const root = join(designHome(), 'demo', 'spring-menu');
    if (!existsSync(join(root, 'canvas.json'))) {
      rmSync(root, { recursive: true, force: true });
      mkdirSync(dirname(root), { recursive: true });
      if (assets?.demo) {
        mkdirSync(root, { recursive: true });
        // the index goes last: its presence says the copy is complete
        const names = Object.keys(assets.demo).sort((a, b) => Number(a === 'canvas.json') - Number(b === 'canvas.json'));
        for (const name of names) {
          const file = assets.demo[name];
          writeFileSync(join(root, name), typeof file === 'string' ? file : Buffer.from(file.base64, 'base64'));
        }
      } else {
        cpSync(DEMO_SOURCE, root, { recursive: true });
      }
    }
    await ensureServer();
    return { root: canonical(root), url: server.addCanvas(canonical(root)).url };
  }

  // --- the auto-check hook -------------------------------------------------------------

  /** File paths a native write/edit/patch call touched. */
  function touchedPaths(tool, input) {
    if (!WRITE_TOOLS.has(tool) || !input || typeof input !== 'object') return [];
    const paths = [input.path, input.filePath, input.file_path].filter((p) => typeof p === 'string' && p);
    const patch = input.patchText ?? input.patch;
    if (typeof patch === 'string') {
      for (const m of patch.matchAll(/^\*\*\* (?:Add File|Update File|Move to): (.+?)\s*$/gm)) paths.push(m[1]);
    }
    return paths;
  }

  /** Short check summary for the touched canvas files, or null. */
  function summarize(tool, input) {
    const paths = touchedPaths(tool, input);
    if (!paths.length || !directory) return null;
    const roots = Object.entries(readRegistry(stateDir))
      .filter(([, e]) => e.directory === directory)
      .map(([root]) => [real(root), root]);
    const touched = new Map(); // root → file names
    for (const path of paths) {
      const abs = resolvePath(directory, expandHome(path));
      const name = basename(abs);
      if (!name.endsWith('.dc.html') && name !== 'canvas.json') continue;
      const root = roots.find(([r]) => r === real(dirname(abs)))?.[1];
      if (root) touched.set(root, [...(touched.get(root) ?? []), name]);
    }
    if (!touched.size) return null;
    const lines = [];
    for (const [root, files] of touched) {
      const result = checkCanvas(root, { files: [...new Set(files)], stateDir });
      // Viewer reports describe the file as it was before this write. An artboard
      // just written may not be in canvas.json yet: the index usually comes next.
      const early = (f) => f.code === 'unlisted' && files.includes(f.file) && !files.includes('canvas.json');
      const fresh = (f) => !f.fromViewer && !early(f);
      const errors = result.errors.filter(fresh);
      const warnings = result.warnings.filter(fresh);
      const label = [...new Set(files)].join(', ');
      if (!errors.length && !warnings.length) {
        lines.push(`[design_check ${label}] OK`);
        continue;
      }
      lines.push(`[design_check ${label}] ${errors.length} error(s), ${warnings.length} warning(s)`);
      lines.push(...errors.map((f) => findingLine('ERROR', f)), ...warnings.map((f) => findingLine('WARN', f)));
    }
    if (lines.length <= HOOK_LINES) return lines.join('\n');
    return [...lines.slice(0, HOOK_LINES - 1), `… run design_check for the other ${lines.length - HOOK_LINES + 1} line(s)`].join('\n');
  }

  /**
   * The check summary to append to the output of a finished write/edit call,
   * or null when the call touched no canvas file. Never throws: a failing
   * hook would fail the user's write.
   */
  function afterTool(tool, input) {
    try {
      return summarize(tool, input);
    } catch (e) {
      log(`auto-check failed: ${message(e)}`);
      return null;
    }
  }

  /** Chat notes for the comments a viewer sends, built here so that no viewer text reaches the model as anything but data. */
  function notes(comments, info) {
    return comments.map((comment) => agentText.composerNote({ title: info.title, root: info.root, comment })).filter(Boolean);
  }

  /**
   * A prompt was sent: the comments its note blocks name, in this project's canvases, now count as sent. Returns how many.
   * The ids are looked up in canvases this directory registered, never in a folder the text names.
   */
  function markSentFromPrompt(text) {
    const ids = agentText.noteIds(text);
    if (!ids.length) return 0;
    const roots = new Set(
      Object.entries(readRegistry(stateDir))
        .filter(([, e]) => e.directory === directory)
        .map(([root]) => root),
    );
    if (current) roots.add(current.root);
    let changed = 0;
    for (const root of roots) {
      let own;
      try {
        own = new Set(store.readComments(root).filter((c) => store.isOwnComment(c, seal)).map((c) => c.id));
      } catch {
        continue;
      }
      const marked = store.markIdsSent(root, ids.filter((id) => own.has(id)));
      if (!marked) continue;
      changed += marked;
      const canvas = knownId(root);
      if (canvas) server?.notifyComments(canvas);
    }
    return changed;
  }

  // --- the native comment column ---------------------------------------------------------

  /** The folder of the canvas the panel shows, or null for the demo board. Sync: it starts no server. */
  function panelRoot() {
    if (current && existsSync(join(current.root, 'canvas.json'))) return current.root;
    const fallback = canonical(resolveRoot(undefined, directory));
    if (!existsSync(join(fallback, 'canvas.json')) || rootProblem(fallback, { stateDir }) || linkProblem(fallback, directory)) {
      return null;
    }
    return fallback;
  }

  /**
   * The panel canvas's comments as the column shows them: oldest first, so the numbers match the pins. Text is already
   * stripped of hidden characters; `source` says whether the user wrote it here ("local") or it came with the folder.
   */
  function threads() {
    const root = panelRoot();
    if (!root) return { root: null, items: [] };
    let stored = [];
    try {
      stored = store.readComments(root);
    } catch {
      return { root, items: [] };
    }
    const items = stored
      .map((c) => store.publicComment(c, seal))
      .filter((c) => typeof c.id === 'string' && agentText.COMMENT_ID_RE.test(c.id))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .slice(0, 200)
      .map((c, index) => {
        const replies = Array.isArray(c.replies) ? c.replies.filter((r) => typeof r?.text === 'string') : [];
        const last = replies.at(-1);
        return {
          id: c.id,
          pin: index + 1,
          source: c.source,
          status: c.status === 'resolved' ? 'resolved' : c.status === 'sent' ? 'sent' : 'open',
          createdAt: typeof c.createdAt === 'string' ? c.createdAt : '',
          text: c.text,
          ...(last ? { reply: String(last.text).slice(0, 600), replyAuthor: String(last.author ?? 'agent').slice(0, 40) } : {}),
        };
      });
    return { root, items };
  }

  /** Chat notes for the user's own, unresolved comments with these ids in the panel canvas. */
  function notesFor(ids) {
    const root = panelRoot();
    if (!root || !Array.isArray(ids)) return [];
    let stored = [];
    try {
      stored = store.readComments(root);
    } catch {
      return [];
    }
    const wanted = stored.filter((c) => ids.includes(c.id) && c.status !== 'resolved' && store.isOwnComment(c, seal));
    return notes(
      wanted.map((c) => store.publicComment(c, seal)),
      { title: store.canvasTitle(root), root },
    );
  }

  /** Deletes a comment of the panel canvas, as the viewer's Delete does. */
  function removeComment(id) {
    const root = panelRoot();
    if (!root || typeof id !== 'string' || !agentText.COMMENT_ID_RE.test(id)) return false;
    store.deleteComment(root, id);
    const canvas = knownId(root);
    if (canvas) server?.notifyComments(canvas);
    return true;
  }

  return {
    dispose,
    afterTool,
    threads,
    notesFor,
    removeComment,
    notes,
    markSentFromPrompt,
    /** The absolute canvas folder a tool call names, or throws the sentence the tool would answer. */
    rootPath: (input) => rootOf(input ?? {}),
    viewerTarget,
    demoViewer,
    handlers: { init, check, comments, resolve: resolveComments, view },
  };
}

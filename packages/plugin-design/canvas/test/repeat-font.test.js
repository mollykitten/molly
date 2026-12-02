// The WARN for a headline font that repeats a recent canvas (src/check.js).
// Every registry here lives in a temporary folder, never in the real state dir.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { lintArtboard, headlineFaces } from '../src/lint.js';
import { checkCanvas, formatCheck } from '../src/check.js';
import { updateRegistry } from '../src/registry.js';
import { makeTmp, makeCanvas, board, index } from './fixtures-plugin/helpers.js';
import { loadPlugin } from './fixtures-plugin/instance-harness.js';

const heading = (family, extra = '') => `<h1 style="font-family: '${family}', serif">Title</h1>${extra}`;
const canvasWith = (family, canvas) => makeCanvas('repeat', { canvas, files: { 'Main.dc.html': board('Main', heading(family)) } });

const entry = (root, createdAt, extra = {}) => [root, {
  directory: root, canvasId: 'a'.repeat(22), sessionID: null, port: 1000, token: 't'.repeat(32),
  createdAt, updatedAt: createdAt, ...extra,
}];

/** A registry in a temporary folder; each canvas is `[root, extra]`, oldest first. */
function stateWith(...canvases) {
  const stateDir = makeTmp('state');
  updateRegistry(stateDir, (registry) => {
    canvases.forEach(([root, extra], i) => {
      Object.assign(registry, Object.fromEntries([entry(root, `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`, extra)]));
    });
  });
  return stateDir;
}

const repeats = (result) => result.warnings.filter((w) => /repeats one of your last/.test(w.message));
const facesOf = (...bodies) =>
  [...headlineFaces(bodies.map((b) => lintArtboard(board('Main', b)).type)).keys()];

test('headline faces: the display face counts, the face of running text does not', () => {
  const body = `${heading('Prata')}<p style="font-family: 'Golos Text'">${'long running text '.repeat(5)}</p>
<div style="font-family: 'Golos Text'; font-size: 72px">14</div>`;
  assert.deepEqual(facesOf(body), ['prata']);
});

test('headline faces: a canvas set in one family keeps it; system and Inter stacks never count', () => {
  assert.deepEqual(facesOf(`${heading('Rubik')}<p style="font-family: 'Rubik'">text text text</p>`), ['rubik']);
  assert.deepEqual(facesOf(`${heading('Inter')}<h2 style="font-family: system-ui">B</h2><h2>C</h2>`), []);
});

test('headline faces: a number in the text face of another board does not count', () => {
  const first = `${heading('Forum')}<p style="font-family: 'PT Sans'">${'text '.repeat(20)}</p>`;
  const second = `<div style="font-family: 'PT Sans'; font-size: 64px">12</div>`;
  assert.deepEqual(facesOf(first, second), ['forum']);
});

const text = (family, size = 18) => `<p style="font-family: '${family}'; font-size: ${size}px">${'words and words '.repeat(3)}</p>`;
const big = (family, size) => `<div style="font-family: '${family}'; font-size: ${size}px">14</div>`;

test('headline faces: on a social post every line is large, only the leading face counts', () => {
  const post = `${heading('Dela Gothic One')}${text('Golos Text', 32)}${text('Golos Text', 28)}`;
  assert.deepEqual(facesOf(post), ['dela gothic one']);
});

test('headline faces: a poster with little text outside the display face keeps the display face', () => {
  const poster = `<h1 style="font-family: 'Prata'; font-size: 120px">Night</h1>
<p style="font-family: 'Prata'; font-size: 24px">${'a long subtitle in the display face '.repeat(2)}</p>
${big('Golos Text', 40)}<p style="font-family: 'Golos Text'; font-size: 18px">Free</p>`;
  assert.deepEqual(facesOf(poster), ['prata']);
});

test('headline faces: a mono timer does not lead; a much larger line beats a small h1', () => {
  assert.deepEqual(facesOf(`<h1 style="font-family: 'Forum'; font-size: 28px">Timer</h1>${big('IBM Plex Mono', 72)}`), ['forum']);
  assert.deepEqual(facesOf(`<h1 style="font-family: 'PT Sans'; font-size: 20px">Kicker</h1>${big('Russo One', 160)}`), ['russo one']);
});

test('headline faces: text in an element inside a heading counts as the heading', () => {
  assert.deepEqual(facesOf(`<h2 style="font-size: 26px"><span style="font-family: 'Bitter'">Week</span></h2>`), ['bitter']);
});

test('headline faces: system and brand faces are given, not chosen', () => {
  for (const family of ['SF Pro Display', 'Anthropic Serif', 'New York']) assert.deepEqual(facesOf(heading(family)), [], family);
});

test('lint: the placeholder families of the skeleton warn', () => {
  const r = lintArtboard(board('Main', `${heading('Headline Face')}<p style="font-family: 'Text Face'">x</p>`));
  assert.equal(r.warnings.filter((w) => /is a placeholder from the skeleton/.test(w.message)).length, 2);
});

test('repeat: the headline face of a recent canvas warns, with file, line and a way out', () => {
  const old = canvasWith('Prata');
  const root = canvasWith('Prata');
  const stateDir = stateWith([old], [root]);
  const [warning, ...rest] = repeats(checkCanvas(root, { stateDir }));
  assert.equal(rest.length, 0);
  assert.equal(warning.file, 'Main.dc.html');
  assert.ok(warning.line > 1);
  assert.match(warning.message, /headline font "Prata" repeats one of your last 3 canvases/);
  assert.match(warning.fix, /design_reference taste, section 2/);
  const report = formatCheck(checkCanvas(root, { stateDir }));
  assert.ok(!report.includes(old), 'another canvas is never named');
  assert.match(report, /Keep it when revising an existing design.*say so$/m, 'the recipe is not cut off');
  assert.match(report.split('\n').at(-1), /^OK/);
});

test('repeat: without a state folder nothing is compared', () => {
  const root = canvasWith('Prata');
  stateWith([canvasWith('Prata')], [root]);
  assert.deepEqual(repeats(checkCanvas(root)), []);
});

test('repeat: a different face is fine, and the case of the name does not matter', () => {
  const old = canvasWith('prata');
  const other = canvasWith('Forum');
  const same = canvasWith('PRATA');
  assert.deepEqual(repeats(checkCanvas(other, { stateDir: stateWith([old], [other]) })), []);
  assert.equal(repeats(checkCanvas(same, { stateDir: stateWith([old], [same]) })).length, 1);
});

test('repeat: only the last three earlier canvases with a chosen face count', () => {
  const fourth = canvasWith('Prata');
  const recent = ['Forum', 'Rubik', 'Bitter'].map((f) => canvasWith(f));
  const plain = canvasWith('Inter'); // takes no slot
  const root = canvasWith('Prata');
  assert.deepEqual(repeats(checkCanvas(root, { stateDir: stateWith([fourth], ...recent.map((r) => [r]), [plain], [root]) })), []);
  assert.equal(repeats(checkCanvas(root, { stateDir: stateWith([recent[0]], [recent[1]], [fourth], [plain], [root]) })).length, 1);
});

test('repeat: an older canvas is not warned about a newer one', () => {
  const older = canvasWith('Prata');
  const newer = canvasWith('Prata');
  const stateDir = stateWith([older], [newer]);
  assert.deepEqual(repeats(checkCanvas(older, { stateDir })), []);
  assert.equal(repeats(checkCanvas(newer, { stateDir })).length, 1);
});

test('repeat: an unregistered canvas counts as the newest; an adopted one keeps its look', () => {
  const old = canvasWith('Prata');
  const root = canvasWith('Prata');
  assert.equal(repeats(checkCanvas(root, { stateDir: stateWith([old]) })).length, 1);
  assert.deepEqual(repeats(checkCanvas(root, { stateDir: stateWith([old], [root, { adopted: true }]) })), []);
});

test('repeat: a canvas with tokens, a brand or a design system keeps its faces', () => {
  const old = canvasWith('Prata');
  const found = (root) => repeats(checkCanvas(root, { stateDir: stateWith([old], [root]) }));
  for (const over of [{ brand: 'Acme' }, { designSystems: [{ name: 'Acme' }] }]) {
    assert.deepEqual(found(canvasWith('Prata', index(over))), [], JSON.stringify(over));
  }
  for (const [name, over] of [['tokens.json', {}], ['brand.json', { tokens: 'brand.json' }]]) {
    const root = canvasWith('Prata', index(over));
    writeFileSync(join(root, name), '{}');
    assert.deepEqual(found(root), [], name);
  }
  assert.equal(found(canvasWith('Prata', index({ tokens: 'missing.json' }))).length, 1);
});

test('repeat: an entry from before createdAt keeps its look but still counts for others', () => {
  const legacy = canvasWith('Prata');
  const newer = canvasWith('Prata');
  const stateDir = stateWith([legacy, { createdAt: undefined }], [newer]);
  updateRegistry(stateDir, (r) => { r[legacy].updatedAt = '2026-02-01T00:00:00.000Z'; });
  assert.deepEqual(repeats(checkCanvas(legacy, { stateDir })), []);
  const fresh = canvasWith('Prata');
  assert.equal(repeats(checkCanvas(fresh, { stateDir })).length, 1);
});

test('repeat: a checked artboard is reported, once per face', () => {
  const old = canvasWith('Prata');
  const root = makeCanvas('repeat', {
    canvas: index({
      boards: { 'Main.dc.html': { x: 0, y: 0, w: 640, h: 400 }, 'Two.dc.html': { x: 720, y: 0, w: 640, h: 400 } },
      order: ['Main.dc.html', 'Two.dc.html'],
    }),
    files: { 'Main.dc.html': board('Main', heading('Prata')), 'Two.dc.html': board('Two', heading('Prata')) },
  });
  const stateDir = stateWith([old], [root]);
  assert.deepEqual(repeats(checkCanvas(root, { stateDir })).map((w) => w.file), ['Main.dc.html']);
  assert.deepEqual(repeats(checkCanvas(root, { stateDir, files: ['Two.dc.html'] })).map((w) => w.file), ['Two.dc.html']);
});

test('repeat: earlier canvases that are gone or broken never fail the check', () => {
  const gone = canvasWith('Prata');
  const broken = makeCanvas('repeat', { canvas: '{ nope', files: { 'Main.dc.html': '<x-dc><div' } });
  const root = canvasWith('Prata');
  const stateDir = stateWith([gone], [broken], [root]);
  rmSync(gone, { recursive: true });
  const result = checkCanvas(root, { stateDir });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(repeats(result), []);
  writeFileSync(join(stateDir, 'registry.json'), '{ nope');
  assert.deepEqual(checkCanvas(root, { stateDir }).errors, []);
});

test('repeat: through the plugin, design_check and the write hook both say it', async (t) => {
  const stateDir = makeTmp('state');
  const project = async (name) => {
    const directory = makeTmp(name);
    const p = await loadPlugin(t, { directory, stateDir });
    await p.call('design_init', {}, 'ses_A');
    const root = join(directory, '.molly', 'design');
    writeFileSync(join(root, 'canvas.json'), JSON.stringify(index()));
    writeFileSync(join(root, 'Main.dc.html'), board('Main', heading('Prata')));
    return { ...p, root };
  };
  const first = await project('first');
  assert.doesNotMatch(await first.call('design_check', {}), /repeats one of/);
  await new Promise((done) => setTimeout(done, 5)); // createdAt has millisecond steps
  const second = await project('second');
  assert.match(await second.call('design_check', {}), /WARN Main\.dc\.html:\d+ — headline font "Prata" repeats/);
  const event = { tool: 'write', input: { path: '.molly/design/Main.dc.html' }, status: 'completed', result: { output: 'ok' }, sessionID: 'ses_A' };
  await second.hooks.get('execute.after')(event);
  assert.match(event.result.content.map((c) => c.text).join('\n'), /headline font "Prata" repeats/);
  // opening the first one again does not turn it into the newer one
  await first.call('design_init', {}, 'ses_B');
  assert.doesNotMatch(await first.call('design_check', {}), /repeats one of/);
});

test('repeat: init keeps an old entry quiet and treats a recreated canvas as new', async (t) => {
  const directory = makeTmp('again');
  const root = join(directory, '.molly', 'design');
  const stateDir = stateWith([canvasWith('Prata')]);
  const p = await loadPlugin(t, { directory, stateDir });
  const write = () => writeFileSync(join(root, 'Main.dc.html'), board('Main', heading('Prata')));
  const list = () => writeFileSync(join(root, 'canvas.json'), JSON.stringify(index()));
  await p.call('design_init', {}, 'ses_A');
  list();
  write();
  assert.match(await p.call('design_check', {}), /repeats one of/);

  // an entry written before createdAt existed: opening it again silences it for good
  updateRegistry(stateDir, (r) => { delete r[realpathSync(root)].createdAt; });
  assert.doesNotMatch(await p.call('design_check', {}), /repeats one of/);
  await p.call('design_init', {}, 'ses_B');
  await p.call('design_init', {}, 'ses_C');
  assert.doesNotMatch(await p.call('design_check', {}), /repeats one of/);

  // the folder is removed and made anew: a new design again
  rmSync(root, { recursive: true });
  await p.call('design_init', {}, 'ses_D');
  list();
  write();
  assert.match(await p.call('design_check', {}), /repeats one of/);
});

test('repeat: artboards without an index entry also mark an existing design', async (t) => {
  const stateDir = stateWith([canvasWith('Prata')]);
  const directory = makeTmp('bare');
  const root = join(directory, '.molly', 'design');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'Main.dc.html'), board('Main', heading('Prata')));
  const p = await loadPlugin(t, { directory, stateDir });
  await p.call('design_init', {}, 'ses_A');
  assert.doesNotMatch(await p.call('design_check', {}), /repeats one of/);
});

test('repeat: a folder that already had artboards when first opened is left alone', async (t) => {
  const stateDir = stateWith([canvasWith('Prata')]);
  const directory = makeTmp('adopted');
  const root = join(directory, '.molly', 'design');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'canvas.json'), JSON.stringify(index()));
  writeFileSync(join(root, 'Main.dc.html'), board('Main', heading('Prata')));
  const p = await loadPlugin(t, { directory, stateDir });
  await p.call('design_init', {}, 'ses_A');
  assert.doesNotMatch(await p.call('design_check', {}), /repeats one of/);
});

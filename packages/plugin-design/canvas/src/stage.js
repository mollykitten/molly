// The copy of a canvas folder that publishing is built from. The viewer builder
// resolves whatever references it finds in an artboard; instead of guessing
// what it will read, it only ever sees files that may leave the machine: no
// hidden entries (.state, .env, .git …) and nothing reached through a link
// that leads outside the folder or into a hidden entry.

import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { resolveInside } from './paths.js';

const MAX_FILES = 2000;
const MAX_BYTES = 200 * 1024 * 1024;
const MAX_DEPTH = 8;

export function stageCanvas(root, target) {
  let files = 0;
  let bytes = 0;
  const tooBig = () => {
    throw new Error(`the canvas folder is too large to publish (over ${MAX_FILES} files or ${MAX_BYTES / 1024 / 1024} MB)`);
  };
  const visit = (rel, depth) => {
    mkdirSync(join(target, rel), { recursive: true });
    for (const name of readdirSync(join(root, rel)).sort()) {
      if (name.startsWith('.') || name === 'node_modules') continue;
      const path = rel ? `${rel}/${name}` : name;
      const at = resolveInside(root, path);
      if (at.error) continue;
      const stat = statSync(at.real);
      if (stat.isDirectory()) {
        if (depth < MAX_DEPTH) visit(path, depth + 1);
      } else if (stat.isFile()) {
        bytes += stat.size;
        if (++files > MAX_FILES || bytes > MAX_BYTES) tooBig();
        copyFileSync(at.real, join(target, path));
      }
    }
  };
  visit('', 0);
}

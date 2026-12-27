import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(SRC_DIR, '..');

export const DIRS = {
  root: ROOT,
  public: path.join(ROOT, 'public'),
  data: path.join(ROOT, 'data'),
  uploads: path.join(ROOT, 'data', 'uploads'),
  covers: path.join(ROOT, 'data', 'covers'),
  lyrics: path.join(ROOT, 'data', 'lyrics'),
  cache: path.join(ROOT, 'data', 'cache'),
  output: path.join(ROOT, 'output'),
  previews: path.join(ROOT, 'output', 'previews'),
  demo: path.join(ROOT, 'demo'),
  bin: path.join(ROOT, 'bin'),
};

export function ensureDirs() {
  for (const dir of Object.values(DIRS)) {
    if (dir === DIRS.public || dir === DIRS.root) continue;
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function rel(absPath) {
  return path.relative(ROOT, absPath).split(path.sep).join('/');
}

export function abs(relPath) {
  return path.resolve(ROOT, relPath);
}

export function isInside(child, parent) {
  const c = path.resolve(child);
  const p = path.resolve(parent);
  return c === p || c.startsWith(p + path.sep);
}

export function safeName(name, fallback = 'file') {
  const base = path.basename(String(name || fallback));
  const cleaned = base
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  return cleaned || fallback;
}

export function uniquePath(dir, filename) {
  const ext = path.extname(filename);
  const stem = path.basename(filename, ext);
  let candidate = path.join(dir, filename);
  let i = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${stem} (${i})${ext}`);
    i += 1;
  }
  return candidate;
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

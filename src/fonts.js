import fs from 'node:fs';
import path from 'node:path';

const FONT_EXTS = new Set(['.ttf', '.ttc', '.otf', '.otc']);

const BUILTIN_FONTS = [
  { family: 'Microsoft YaHei', file: 'C:\\Windows\\Fonts\\msyh.ttc' },
  { family: 'Microsoft YaHei', file: 'C:\\Windows\\Fonts\\msyhbd.ttc', bold: true },
  { family: 'SimHei', file: 'C:\\Windows\\Fonts\\simhei.ttf' },
  { family: 'SimSun', file: 'C:\\Windows\\Fonts\\simsun.ttc' },
  { family: 'Noto Sans SC', file: 'C:\\Windows\\Fonts\\NotoSansSC-VF.ttf' },
];

let cache = null;
let cacheAt = 0;

function fontDirs() {
  const dirs = [];
  if (process.platform === 'win32') {
    if (process.env.WINDIR) dirs.push(path.join(process.env.WINDIR, 'Fonts'));
    if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'));
  } else if (process.platform === 'darwin') {
    dirs.push('/System/Library/Fonts', '/Library/Fonts', path.join(process.env.HOME || '', 'Library/Fonts'));
  } else {
    dirs.push('/usr/share/fonts', '/usr/local/share/fonts', path.join(process.env.HOME || '', '.local/share/fonts'));
  }
  return [...new Set(dirs.filter(Boolean))];
}

function readFace(buf, base) {
  if (base < 0 || base + 12 > buf.length) return null;
  const numTables = buf.readUInt16BE(base + 4);
  const tables = new Map();
  for (let i = 0; i < numTables; i += 1) {
    const rec = base + 12 + i * 16;
    if (rec + 16 > buf.length) break;
    const tag = buf.toString('ascii', rec, rec + 4);
    tables.set(tag, {
      offset: buf.readUInt32BE(rec + 8),
      length: buf.readUInt32BE(rec + 12),
    });
  }
  const nameTable = tables.get('name');
  if (!nameTable || nameTable.offset + 6 > buf.length) return null;
  const count = buf.readUInt16BE(nameTable.offset + 2);
  const stringOffset = buf.readUInt16BE(nameTable.offset + 4);
  const records = [];
  for (let i = 0; i < count; i += 1) {
    const rec = nameTable.offset + 6 + i * 12;
    if (rec + 12 > buf.length) break;
    records.push({
      platformID: buf.readUInt16BE(rec),
      encodingID: buf.readUInt16BE(rec + 2),
      languageID: buf.readUInt16BE(rec + 4),
      nameID: buf.readUInt16BE(rec + 6),
      length: buf.readUInt16BE(rec + 8),
      offset: buf.readUInt16BE(rec + 10),
    });
  }
  const readString = (record) => {
    const start = nameTable.offset + stringOffset + record.offset;
    const end = start + record.length;
    if (start < 0 || end > buf.length || end <= start) return '';
    const raw = buf.subarray(start, end);
    let text;
    if (record.platformID === 0 || record.platformID === 3) {
      const copy = Buffer.from(raw);
      if (copy.length % 2) copy.writeUInt8(0, copy.length - 1);
      try { copy.swap16(); } catch { return ''; }
      text = copy.toString('utf16le');
    } else {
      text = raw.toString('latin1');
    }
    return text.replace(/\u0000/g, '').trim();
  };
  const byName = (id) => records
    .filter((r) => r.nameID === id)
    .map((r) => readString(r))
    .find(Boolean) || '';
  const family = byName(16) || byName(1);
  const subfamily = byName(17) || byName(2);
  const fullName = byName(4);
  return family ? { family, subfamily, fullName } : null;
}

function parseFontFile(file) {
  const names = [];
  let buf;
  try { buf = fs.readFileSync(file); } catch { return names; }
  if (buf.length < 12) return names;
  const isCollection = buf.toString('ascii', 0, 4) === 'ttcf';
  const offsets = [];
  if (isCollection) {
    const count = Math.min(buf.readUInt32BE(8), 32);
    for (let i = 0; i < count; i += 1) {
      const off = 12 + i * 4;
      if (off + 4 <= buf.length) offsets.push(buf.readUInt32BE(off));
    }
  } else {
    offsets.push(0);
  }
  for (const offset of offsets) {
    let meta;
    try { meta = readFace(buf, offset); } catch { meta = null; }
    if (meta) names.push({ ...meta, file });
  }
  return names;
}

export function listFonts({ refresh = false } = {}) {
  if (!refresh && cache && Date.now() - cacheAt < 60_000) return cache;
  const result = [];
  const seenFile = new Set();
  const seenName = new Set();
  for (const dir of fontDirs()) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!FONT_EXTS.has(ext)) continue;
      const file = path.join(dir, entry.name);
      if (seenFile.has(file.toLowerCase())) continue;
      seenFile.add(file.toLowerCase());
      for (const face of parseFontFile(file)) {
        const key = `${face.family.toLowerCase()}|${face.subfamily.toLowerCase()}|${file.toLowerCase()}`;
        if (seenName.has(key)) continue;
        seenName.add(key);
        result.push(face);
      }
    }
  }
  for (const fallback of BUILTIN_FONTS) {
    if (!fs.existsSync(fallback.file)) continue;
    const key = `${fallback.family.toLowerCase()}|${fallback.bold ? 'bold' : 'regular'}|${fallback.file.toLowerCase()}`;
    if (seenName.has(key)) continue;
    seenName.add(key);
    result.push({
      family: fallback.family,
      subfamily: fallback.bold ? 'Bold' : 'Regular',
      fullName: fallback.family,
      file: fallback.file,
    });
  }
  result.sort((a, b) => a.family.localeCompare(b.family, 'zh-CN') || a.subfamily.localeCompare(b.subfamily));
  cache = result;
  cacheAt = Date.now();
  return result;
}

export function publicFontList() {
  const entries = listFonts();
  const byFamily = new Map();
  for (const entry of entries) {
    if (!byFamily.has(entry.family)) {
      byFamily.set(entry.family, {
        family: entry.family,
        file: path.basename(entry.file),
        subfamilies: [],
      });
    }
    const item = byFamily.get(entry.family);
    if (entry.subfamily && !item.subfamilies.includes(entry.subfamily)) item.subfamilies.push(entry.subfamily);
  }
  return [...byFamily.values()].map((item) => ({
    family: item.family,
    file: item.file,
    bold: item.subfamilies.some((s) => /bold|black|heavy|semibold/i.test(s)),
  }));
}

export function resolveFont(family) {
  const wanted = String(family || '').trim();
  const entries = listFonts();
  const matches = entries.filter((entry) => entry.family.toLowerCase() === wanted.toLowerCase());
  if (!matches.length) {
    const fallback = entries.find((entry) => entry.family === 'Microsoft YaHei' && !/bold/i.test(entry.subfamily)) || entries[0];
    return fallback ? { family: fallback.family, regular: fallback.file, bold: fallback.file } : null;
  }
  const regular = matches.find((entry) => /^regular$/i.test(entry.subfamily))
    || matches.find((entry) => /regular|normal|book|medium/i.test(entry.subfamily))
    || matches.find((entry) => !/bold|black|heavy|semibold|light|thin|ultra/i.test(entry.subfamily))
    || matches[0];
  const bold = matches.find((entry) => /bold|black|heavy|semibold/i.test(entry.subfamily)) || regular;
  return { family: regular.family, regular: regular.file, bold: bold.file };
}

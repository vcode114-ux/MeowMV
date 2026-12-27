import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DIRS, ROOT, rel, abs, isInside, safeName, uniquePath, readJson, writeJson, ensureDirs } from './paths.js';
import { probeAudio, extractEmbeddedCover, makeGradientCover } from './ffmpeg.js';
import { parseLyricsFile, lyricSummary, firstLyricStart } from './lyrics.js';

const LIB_FILE = path.join(DIRS.data, 'library.json');
const AUDIO_EXT = new Set(['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.wma', '.aiff', '.aif', '.mp4']);
const LYRIC_EXT = new Set(['.lrc', '.txt', '.srt']);
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp']);
const GENERIC_COVERS = new Set(['cover', 'folder', 'front', 'album', 'artwork', 'albumart', '封面', '专辑封面', '专辑图']);
const lyricsCache = new Map();
ensureDirs();

function load() {
  const data = readJson(LIB_FILE, { songs: [] });
  if (!data || !Array.isArray(data.songs)) return { songs: [] };
  return data;
}

let library = load();

function save() {
  writeJson(LIB_FILE, { songs: library.songs, updatedAt: new Date().toISOString() });
}

export function allSongs() {
  return library.songs;
}

export function getSong(id) {
  return library.songs.find((s) => s.id === id) || null;
}

function normStem(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/\[[^\]]*\]|\([^)]*\)|（[^）]*）/g, '')
    .replace(/^\s*\d{1,3}[\s._\-、]+/, '')
    .replace(/\b(feat|ft|featuring|prod|remix|live|demo)\b.*$/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function parseFileName(file) {
  const ext = path.extname(file);
  let stem = path.basename(file, ext).replace(/^\s*\d{1,3}[\s._\-、]+/, '').trim();
  stem = stem.replace(/\s*[\[(（][^\])）]*[\])）]\s*$/g, '').trim();
  const m = stem.split(/\s+[-–—]\s+/);
  if (m.length >= 2 && m[0].trim() && m.slice(1).join(' - ').trim()) {
    return { artist: m[0].trim(), title: m.slice(1).join(' - ').trim() };
  }
  return { artist: '未知艺人', title: stem || '未命名歌曲' };
}

function cleanTag(value, max = 160) {
  if (value == null) return '';
  return String(value).replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function walk(dir, depth = 0, out = []) {
  if (depth > 4 || out.length > 3000) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, depth + 1, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function sameStem(file, audioFile) {
  return normStem(path.basename(file, path.extname(file))) === normStem(path.basename(audioFile, path.extname(audioFile)));
}

function embeddedLyrics(tags) {
  const entries = Object.entries(tags || {})
    .filter(([key, value]) => typeof value === 'string'
      && value.trim()
      && /(lyric|uslt|caption|synchronized)/i.test(key))
    .map(([key, value]) => ({ key, value: value.trim() }))
    .sort((a, b) => {
      const score = (x) => (/\[\d{1,3}:\d{2}/.test(x.value) ? 4 : 0)
        + (/-->/.test(x.value) ? 3 : 0)
        + Math.min(2, x.value.length / 2000);
      return score(b) - score(a);
    });
  return entries[0]?.value || '';
}

function pickLyrics(audioFile, lyricFiles) {
  // Only an exact same-name file is considered. Fuzzy filename matching made
  // large folders silently pair the wrong lyrics, so it is deliberately gone.
  const audioNorm = normStem(path.basename(audioFile, path.extname(audioFile)));
  const sameDir = lyricFiles.filter((f) => path.dirname(f) === path.dirname(audioFile));
  const pool = sameDir.length ? sameDir : lyricFiles;
  return pool.find((file) => normStem(path.basename(file, path.extname(file))) === audioNorm) || null;
}

function pickImage(audioFile, imageFiles) {
  // Same rule as lyrics: only the image with the exact same stem is automatic.
  // Generic folder covers / single-image guessing are intentionally disabled.
  const audioNorm = normStem(path.basename(audioFile, path.extname(audioFile)));
  const sameDir = imageFiles.filter((f) => path.dirname(f) === path.dirname(audioFile));
  const pool = sameDir.length ? sameDir : imageFiles;
  return pool.find((file) => normStem(path.basename(file, path.extname(file))) === audioNorm) || null;
}

async function downloadToFile(url, outFile) {
  const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const buf = Buffer.from(await response.arrayBuffer());
  if (!buf.length) throw new Error('空图片');
  fs.writeFileSync(outFile, buf);
  return outFile;
}

async function searchItunes(title, artist) {
  const term = `${artist || ''} ${title || ''}`.trim();
  if (!term) return [];
  // iTunes' CN storefront returns empty result sets for many international
  // tracks (and even for some CN tracks), so search the US storefront first.
  const urls = [
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=12&country=US`,
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=12`,
  ];
  for (const api of urls) {
    try {
      const response = await fetch(api, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'MeowMV/1.0' } });
      if (!response.ok) continue;
      const data = await response.json();
      const results = Array.isArray(data.results) ? data.results : [];
      if (results.length) return results;
    } catch {}
  }
  return [];
}

function scoreItunesResult(r, title, artist) {
  const titleNorm = normStem(title);
  const artistNorm = normStem(artist);
  const rTitle = normStem(r.trackName);
  const rArtist = normStem(r.artistName);
  let score = 0;
  const titleMatch = !!titleNorm && (rTitle === titleNorm || rTitle.includes(titleNorm) || titleNorm.includes(rTitle));
  const artistMatch = !!artistNorm && (rArtist === artistNorm || rArtist.includes(artistNorm) || artistNorm.includes(rArtist));
  if (titleMatch) score += 3;
  if (artistMatch) score += 2;
  if (r.artworkUrl100) score += 1;
  return { r, score, titleMatch, artistMatch };
}

async function findOnlineCover(title, artist, outFile) {
  const results = await searchItunes(title, artist);
  if (!results.length) return null;
  const best = results
    .map((r) => scoreItunesResult(r, title, artist))
    .sort((a, b) => b.score - a.score)[0];
  const art = best?.r?.artworkUrl100;
  if (!art) return null;
  const large = art.replace(/100x100bb/i, '1200x1200bb').replace(/\/100x100\//, '/1200x1200/');
  return downloadToFile(large, outFile);
}

function randomId() {
  return crypto.randomBytes(5).toString('hex');
}

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function batchDir(prefix = 'import') {
  const dir = path.join(DIRS.uploads, `${prefix}-${timestamp()}-${crypto.randomBytes(2).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function copyInto(file, dir) {
  const name = safeName(path.basename(file));
  const target = uniquePath(dir, name);
  await fs.promises.copyFile(file, target);
  return target;
}

async function buildSong({ audioFile, lyricFile, imageFile, onlineCover, batchPath }) {
  const id = randomId();
  const probe = await probeAudio(audioFile);
  const parsed = parseFileName(audioFile);
  const tags = probe.tags || {};
  const title = cleanTag(tags.title) || parsed.title;
  const artist = cleanTag(tags.artist || tags.album_artist) || parsed.artist;
  const album = cleanTag(tags.album);
  const duration = Math.max(0, probe.duration || 0);

  const audioTarget = path.join(batchPath, `${id}-${safeName(path.basename(audioFile))}`);
  await fs.promises.copyFile(audioFile, audioTarget);

  let lyricsPath = '';
  let lyricsFormat = 'empty';
  const lyricIsSameName = Boolean(lyricFile && sameStem(lyricFile, audioFile));
  const copyLyrics = async (source) => {
    const target = path.join(DIRS.lyrics, `${id}.lrc`);
    await fs.promises.copyFile(source, target);
    lyricsPath = rel(target);
    try {
      const parsedLyrics = parseLyricsFile(target, duration);
      lyricsFormat = parsedLyrics.format;
      if (!parsedLyrics.lines?.length) {
        fs.rmSync(target, { force: true });
        lyricsPath = '';
        lyricsFormat = 'empty';
      }
    } catch {
      lyricsFormat = 'error';
    }
  };

  // 1) 精确同名歌词文件；2) 音频元数据里的歌词；3) 模糊同名的歌词文件。
  if (lyricIsSameName) {
    await copyLyrics(lyricFile);
  }
  if (!lyricsPath) {
    const embedded = embeddedLyrics(tags);
    if (embedded) {
      const target = path.join(DIRS.lyrics, `${id}.lrc`);
      fs.writeFileSync(target, embedded.endsWith('\n') ? embedded : `${embedded}\n`, 'utf8');
      try {
        const parsedLyrics = parseLyricsFile(target, duration);
        if (parsedLyrics.lines?.length) {
          lyricsPath = rel(target);
          lyricsFormat = parsedLyrics.format;
        } else {
          fs.rmSync(target, { force: true });
        }
      } catch {
        fs.rmSync(target, { force: true });
      }
    }
  }
  let coverPath = '';
  let coverSource = '';
  const coverIsSameName = Boolean(imageFile && sameStem(imageFile, audioFile));
  const useLocalCover = async (source) => {
    const ext = path.extname(source).toLowerCase() || '.jpg';
    const target = path.join(DIRS.covers, `${id}${ext}`);
    await fs.promises.copyFile(source, target);
    coverPath = rel(target);
    coverSource = '本地封面';
  };

  // 1) 精确同名封面；2) 音频内嵌封面；3) 文件夹通用封面；4) 在线匹配；5) 生成。
  if (coverIsSameName) {
    await useLocalCover(imageFile);
  }
  if (!coverPath && probe.hasAttachedCover) {
    const target = path.join(DIRS.covers, `${id}.jpg`);
    if (await extractEmbeddedCover(audioFile, target)) {
      coverPath = rel(target);
      coverSource = '内嵌封面';
    }
  }
  if (!coverPath && imageFile && !coverIsSameName) {
    await useLocalCover(imageFile);
  }
  if (!coverPath && onlineCover) {
    try {
      const target = path.join(DIRS.covers, `${id}.jpg`);
      await findOnlineCover(title, artist, target);
      coverPath = rel(target);
      coverSource = '在线匹配';
    } catch {
      // offline / no match
    }
  }
  if (!coverPath) {
    const target = path.join(DIRS.covers, `${id}.jpg`);
    await makeGradientCover({ title, artist, outFile: target });
    coverPath = rel(target);
    coverSource = '自动生成';
  }

  return {
    id,
    title,
    artist,
    album,
    duration,
    format: probe.format,
    audio: rel(audioTarget),
    lyrics: lyricsPath,
    lyricsFormat,
    cover: coverPath,
    coverSource,
    tags,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export async function importDirectory(sourceDir, { onlineCover = false, prefix = 'import', existingBatch = null } = {}) {
  const source = path.resolve(sourceDir);
  if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
    throw new Error('文件夹不存在');
  }
  const files = walk(source);
  const audios = files.filter((f) => AUDIO_EXT.has(path.extname(f).toLowerCase()));
  if (!audios.length) throw new Error('没有找到音频文件（支持 mp3 / wav / flac / m4a / aac / ogg 等）');
  const lyrics = files.filter((f) => LYRIC_EXT.has(path.extname(f).toLowerCase()));
  const images = files.filter((f) => IMAGE_EXT.has(path.extname(f).toLowerCase()));
  const batchPath = existingBatch || batchDir(prefix);
  if (existingBatch) fs.mkdirSync(batchPath, { recursive: true });

  const created = [];
  for (const audioFile of audios) {
    const lyricFile = pickLyrics(audioFile, lyrics);
    const imageFile = pickImage(audioFile, images);
    try {
      const song = await buildSong({ audioFile, lyricFile, imageFile, onlineCover, batchPath });
      library.songs.push(song);
      created.push(song);
      // Persist each song as it finishes so the UI can refresh during a large folder import.
      save();
    } catch (err) {
      console.error(`[import] ${path.basename(audioFile)}: ${err.message}`);
    }
  }
  if (!created.length) throw new Error('音频已找到，但导入失败，请检查文件格式');
  save();
  return created;
}

export async function importUploadedFiles(files, { onlineCover = false } = {}) {
  if (!files?.length) throw new Error('没有收到文件');
  const batchPath = batchDir('import');
  for (const file of files) {
    const name = safeName(file.name || 'file');
    const target = uniquePath(batchPath, name);
    const buf = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(target, buf);
  }
  return importDirectory(batchPath, { onlineCover, existingBatch: batchPath });
}

export async function importFolder(sourceDir, { onlineCover = false } = {}) {
  // Import directly from the source tree. buildSong() copies only the audio into
  // data/uploads, so the first lyrics/cover can appear while a large folder is
  // still being scanned instead of waiting for every file to be copied first.
  return importDirectory(sourceDir, { onlineCover, prefix: 'folder' });
}

export function publicSong(song) {
  if (!song) return null;
  let lyricsData = { lines: [], format: song.lyricsFormat || 'empty', meta: {} };
  if (song.lyrics) {
    const file = abs(song.lyrics);
    try {
      const stat = fs.statSync(file);
      const key = `${file}:${stat.mtimeMs}:${song.duration}`;
      if (lyricsCache.has(key)) lyricsData = lyricsCache.get(key);
      else {
        lyricsData = parseLyricsFile(file, song.duration);
        lyricsCache.set(key, lyricsData);
        if (lyricsCache.size > 300) {
          const first = lyricsCache.keys().next().value;
          lyricsCache.delete(first);
        }
      }
    } catch {
      lyricsData = { lines: [], format: 'empty', meta: {} };
    }
  }
  const summary = lyricSummary(lyricsData);
  const version = encodeURIComponent(song.updatedAt || song.id || Date.now());
  return {
    ...song,
    audioUrl: `/media/${encodeURI(song.audio)}?v=${version}`,
    coverUrl: `/media/${encodeURI(song.cover)}?v=${version}`,
    lyricsUrl: song.lyrics ? `/media/${encodeURI(song.lyrics)}?v=${version}` : '',
    lyricsData,
    lyricsSummary: summary,
    firstLyric: firstLyricStart(lyricsData),
    hasLyrics: Boolean(lyricsData.lines?.length),
  };
}

export function publicSongs() {
  return library.songs.map(publicSong);
}

export function updateSong(id, patch) {
  const song = getSong(id);
  if (!song) throw new Error('歌曲不存在');
  for (const key of ['title', 'artist', 'album']) {
    if (patch[key] != null) song[key] = cleanTag(patch[key], 160) || song[key];
  }
  song.updatedAt = new Date().toISOString();
  save();
  return publicSong(song);
}

export async function replaceLyrics(id, file) {
  const song = getSong(id);
  if (!song) throw new Error('歌曲不存在');
  const ext = path.extname(file.name || '').toLowerCase();
  if (!LYRIC_EXT.has(ext) && ext !== '') throw new Error('歌词只支持 .lrc / .srt / .txt');
  const target = path.join(DIRS.lyrics, `${song.id}.lrc`);
  fs.writeFileSync(target, Buffer.from(await file.arrayBuffer()));
  lyricsCache.clear();
  song.lyrics = rel(target);
  const parsed = parseLyricsFile(target, song.duration);
  song.lyricsFormat = parsed.format;
  song.updatedAt = new Date().toISOString();
  save();
  return publicSong(song);
}

export function replaceLyricsText(id, text) {
  const song = getSong(id);
  if (!song) throw new Error('歌曲不存在');
  const target = path.join(DIRS.lyrics, `${song.id}.lrc`);
  fs.writeFileSync(target, String(text || ''), 'utf8');
  lyricsCache.clear();
  song.lyrics = rel(target);
  const parsed = parseLyricsFile(target, song.duration);
  song.lyricsFormat = parsed.format;
  song.updatedAt = new Date().toISOString();
  save();
  return publicSong(song);
}

export async function replaceCover(id, file) {
  const song = getSong(id);
  if (!song) throw new Error('歌曲不存在');
  const ext = path.extname(file.name || '').toLowerCase();
  if (!IMAGE_EXT.has(ext)) throw new Error('封面只支持 jpg / png / webp / bmp');
  const target = path.join(DIRS.covers, `${song.id}${ext}`);
  fs.writeFileSync(target, Buffer.from(await file.arrayBuffer()));
  if (song.cover && song.cover !== rel(target)) {
    try { fs.rmSync(abs(song.cover), { force: true }); } catch {}
  }
  song.cover = rel(target);
  song.coverSource = '手动上传';
  song.updatedAt = new Date().toISOString();
  save();
  return publicSong(song);
}

export async function rematchCover(id, { online = true } = {}) {
  const song = getSong(id);
  if (!song) throw new Error('歌曲不存在');
  const audioFile = abs(song.audio);
  const targetBase = path.join(DIRS.covers, `${song.id}.jpg`);
  let done = false;
  if (fs.existsSync(audioFile)) {
    const probe = await probeAudio(audioFile);
    if (probe.hasAttachedCover && await extractEmbeddedCover(audioFile, targetBase)) done = true;
    if (!done && online) {
      try {
        await findOnlineCover(song.title, song.artist, targetBase);
        done = true;
      } catch {}
    }
  }
  if (!done) {
    if (!fs.existsSync(targetBase)) await makeGradientCover({ title: song.title, artist: song.artist, outFile: targetBase });
  }
  if (song.cover && song.cover !== rel(targetBase)) {
    try { fs.rmSync(abs(song.cover), { force: true }); } catch {}
  }
  song.cover = rel(targetBase);
  song.coverSource = done ? '自动匹配' : '自动生成';
  song.updatedAt = new Date().toISOString();
  save();
  return publicSong(song);
}

export async function matchSongInfo(id, { online = true } = {}) {
  const song = getSong(id);
  if (!song) throw new Error('歌曲不存在');
  const results = await searchItunes(song.title, song.artist);
  if (!results.length) return { matched: false, song: publicSong(song), reason: '没有找到匹配结果' };
  const best = results
    .map((r) => scoreItunesResult(r, song.title, song.artist))
    .sort((a, b) => b.score - a.score)[0];
  // 4 = title + artwork, or title + artist. Avoid renaming a song from an
  // unrelated result that only happens to share the artist.
  const artistKnown = !!normStem(song.artist) && !/^(未知艺人|unknown|various artists?)$/i.test(String(song.artist).trim());
  if (!best || best.score < 4 || !best.titleMatch || (artistKnown && !best.artistMatch)) {
    return { matched: false, song: publicSong(song), reason: '没有足够可靠的匹配结果' };
  }
  const r = best.r;
  const title = cleanTag(r.trackName || '');
  const artist = cleanTag(r.artistName || '');
  const album = cleanTag(r.collectionName || '');
  const emptyText = (value) => !cleanTag(value)
    || /^(未知艺人|未知标题|未知专辑|unknown|various artists?|n\/?a)$/i.test(cleanTag(value));
  // Manual matching only fills gaps. Existing tags must never be overwritten.
  if (title && emptyText(song.title)) song.title = title;
  if (artist && emptyText(song.artist)) song.artist = artist;
  if (album && emptyText(song.album)) song.album = album;
  let coverUpdated = false;
  if (online && r.artworkUrl100 && (!song.coverSource || song.coverSource === '自动生成')) {
    const target = path.join(DIRS.covers, `${song.id}.jpg`);
    try {
      const large = r.artworkUrl100.replace(/100x100bb/i, '1200x1200bb').replace(/\/100x100\//, '/1200x1200/');
      await downloadToFile(large, target);
      const oldCover = song.cover;
      song.cover = rel(target);
      song.coverSource = '在线匹配';
      coverUpdated = true;
      if (oldCover && oldCover !== song.cover && isInside(abs(oldCover), DIRS.covers)) {
        try { fs.rmSync(abs(oldCover), { force: true }); } catch {}
      }
    } catch {}
  }
  song.updatedAt = new Date().toISOString();
  save();
  return {
    matched: true,
    song: publicSong(song),
    match: { title, artist, album, coverUpdated, score: best.score },
  };
}

export function deleteSongs(ids) {
  const wanted = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
  let removed = 0;
  library.songs = library.songs.filter((song) => {
    if (!wanted.has(song.id)) return true;
    for (const key of ['cover', 'lyrics']) {
      if (song[key] && isInside(abs(song[key]), key === 'cover' ? DIRS.covers : DIRS.lyrics)) {
        try { fs.rmSync(abs(song[key]), { force: true }); } catch {}
      }
    }
    removed += 1;
    return false;
  });
  if (removed) save();
  return removed;
}

export function deleteSong(id) {
  return deleteSongs([id]) > 0;
}

export async function importDemo() {
  const demoDir = DIRS.demo;
  const audio = path.join(demoDir, 'demo_tagged.mp3');
  const lyrics = path.join(demoDir, 'demo.lrc');
  const cover = path.join(demoDir, 'demo_cover.jpg');
  if (!fs.existsSync(audio)) throw new Error('示例音频不存在');
  const batchPath = batchDir('demo');
  const audioStem = path.basename(audio, path.extname(audio));
  // The bundled demo assets use a shared `demo_` prefix instead of the
  // audio's exact stem; copy them under matching names so the exact-stem
  // lyrics/cover pairing picks them up like a user's folder would.
  const demoFiles = [
    [audio, path.basename(audio)],
    [lyrics, `${audioStem}.lrc`],
    [cover, `${audioStem}.jpg`],
  ].filter(([file]) => fs.existsSync(file));
  for (const [file, name] of demoFiles) {
    await fs.promises.copyFile(file, uniquePath(batchPath, name));
  }
  const created = await importDirectory(batchPath, { onlineCover: false, prefix: 'demo', existingBatch: batchPath });
  return created;
}

export function libraryStats() {
  return {
    count: library.songs.length,
    totalDuration: library.songs.reduce((n, s) => n + (s.duration || 0), 0),
  };
}

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { DIRS, ROOT, abs, rel, isInside, ensureDirs } from './src/paths.js';
import * as library from './src/library.js';
import { renderSong } from './src/render.js';
import { DEFAULT_SETTINGS, PRESETS, normalizeTemplate, presetById } from './src/templates.js';
import { ffmpegPath, ffmpegVersion, ffmpegAvailable, detectHardwareEncoders } from './src/ffmpeg.js';
import { publicFontList } from './src/fonts.js';
import { parseMultipart, getBoundary } from './src/multipart.js';

const HOST = '127.0.0.1';
const BASE_PORT = Number(process.env.PORT) || 7878;
const STARTED_AT = new Date();
const TEMPLATE_FILE = path.join(DIRS.data, 'templates.json');
const MAX_JSON_BODY = 8 * 1024 * 1024;
const MAX_UPLOAD_BODY = 420 * 1024 * 1024;

ensureDirs();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.lrc': 'text/plain; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ass': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

let customTemplates = loadTemplates();
let ffmpegInfo = {
  path: ffmpegPath(), version: '检测中…', available: ffmpegAvailable(),
  encoders: {
    nvenc: { available: false, codec: 'h264_nvenc', label: 'NVIDIA NVENC', reason: '检测中…' },
    qsv: { available: false, codec: 'h264_qsv', label: 'Intel QSV', reason: '检测中…' },
  },
};
const BUILD = '20261227a';
let browserOpened = false;

function loadTemplates() {
  try {
    const data = JSON.parse(fs.readFileSync(TEMPLATE_FILE, 'utf8'));
    return Array.isArray(data.templates) ? data.templates : [];
  } catch {
    return [];
  }
}

function saveTemplates() {
  fs.mkdirSync(path.dirname(TEMPLATE_FILE), { recursive: true });
  const tmp = `${TEMPLATE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ templates: customTemplates }, null, 2), 'utf8');
  fs.renameSync(tmp, TEMPLATE_FILE);
}

function templateList() {
  return [
    ...PRESETS.map((t) => ({ ...t, builtin: true })),
    ...customTemplates.map((t) => ({ ...t, builtin: false })),
  ];
}

function findTemplate(id) {
  return PRESETS.find((t) => t.id === id) || customTemplates.find((t) => t.id === id) || null;
}

function saveTemplate(input) {
  const source = input?.template && typeof input.template === 'object' ? input.template : input;
  const normalized = normalizeTemplate(source);
  const existingId = String(source?.id || '');
  const index = customTemplates.findIndex((t) => t.id === existingId);
  if (index >= 0) {
    normalized.id = existingId;
    normalized.builtin = false;
    normalized.updatedAt = new Date().toISOString();
    customTemplates[index] = normalized;
  } else {
    normalized.id = `custom-${crypto.randomBytes(4).toString('hex')}`;
    normalized.builtin = false;
    normalized.createdAt = new Date().toISOString();
    normalized.updatedAt = normalized.createdAt;
    customTemplates.push(normalized);
  }
  customTemplates = customTemplates.slice(-80);
  saveTemplates();
  return normalized;
}

function removeTemplate(id) {
  const index = customTemplates.findIndex((t) => t.id === id);
  if (index < 0) return false;
  customTemplates.splice(index, 1);
  saveTemplates();
  return true;
}

/* ------------------------------------------------------------------ */
/* Jobs                                                                */
/* ------------------------------------------------------------------ */

const jobs = new Map();
const queue = [];
let queuePaused = false;
const allowedOutputDirs = new Set([DIRS.output]);
let runningJob = null;
let jobSerial = 0;

function publicJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    songId: job.songId,
    songTitle: job.songTitle,
    artist: job.artist,
    coverUrl: job.coverUrl,
    mode: job.mode,
    status: job.status,
    progress: job.progress,
    processed: job.processed,
    message: job.message,
    error: job.error || '',
    outFile: job.outFile || '',
    outputDir: job.outputDir || '',
    rel: job.rel || '',
    url: job.url || '',
    fileName: job.fileName || '',
    width: job.width || 0,
    height: job.height || 0,
    duration: job.duration || 0,
    start: job.start || 0,
    encoder: job.encoder || '',
    encoderLabel: job.encoderLabel || '',
    fallbackFrom: job.fallbackFrom || '',
    fallbackReason: job.fallbackReason || '',
    templateId: job.templateId,
    templateName: job.templateName,
    createdAt: job.createdAt,
    startedAt: job.startedAt || '',
    finishedAt: job.finishedAt || '',
  };
}

function queueJob({ song, template, mode, previewStart, index, outputDir = '' }) {
  jobSerial += 1;
  const job = {
    id: `job-${Date.now().toString(36)}-${jobSerial.toString(36)}`,
    songId: song.id,
    songTitle: song.title,
    artist: song.artist,
    coverUrl: `/media/${encodeURI(song.cover)}`,
    mode,
    status: 'queued',
    progress: 0,
    processed: 0,
    message: mode === 'preview' ? '等待生成预览' : '等待导出',
    error: '',
    outFile: '',
    outputDir,
    rel: '',
    url: '',
    fileName: '',
    width: template.settings.output.width,
    height: template.settings.output.height,
    duration: 0,
    start: 0,
    templateId: template.id,
    templateName: template.name,
    template: JSON.parse(JSON.stringify(template)),
    createdAt: new Date().toISOString(),
    startedAt: '',
    finishedAt: '',
    ctrl: null,
    previewStart,
    index,
  };
  jobs.set(job.id, job);
  queue.push(job);
  trimJobs();
  setTimeout(pumpQueue, 20);
  return job;
}

function trimJobs() {
  if (jobs.size <= 240) return;
  const removable = [...jobs.values()]
    .filter((j) => j.status !== 'running' && j.status !== 'queued')
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  for (const job of removable) {
    if (jobs.size <= 200) break;
    jobs.delete(job.id);
  }
}

// 渲染工作目录（静态底图 base.png、字体、滤镜脚本）单个约 70MB，
// 只在任务运行期间有用：任务结束立即删除，遗留目录按年龄兜底清理，
// 避免 data/cache 无限膨胀（曾堆积 60+ 个目录 / 4GB+）。
const ACTIVE_WORKDIRS = new Set();

function dirSize(dir) {
  let total = 0;
  const walk = (target) => {
    let entries;
    try { entries = fs.readdirSync(target, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(target, entry.name);
      if (entry.isDirectory()) walk(full);
      else { try { total += fs.statSync(full).size; } catch {} }
    }
  };
  walk(dir);
  return total;
}

function sweepRenderCache(maxAgeMs = 60 * 60 * 1000) {
  let removed = 0;
  let freed = 0;
  let entries = [];
  try { entries = fs.readdirSync(DIRS.cache, { withFileTypes: true }); } catch { return { removed, freed }; }
  const now = Date.now();
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('render')) continue;
    const full = path.join(DIRS.cache, entry.name);
    if (ACTIVE_WORKDIRS.has(full)) continue;
    let stat;
    try { stat = fs.statSync(full); } catch { continue; }
    if (now - stat.mtimeMs < maxAgeMs) continue;
    try {
      freed += dirSize(full);
      fs.rmSync(full, { recursive: true, force: true });
      removed += 1;
    } catch {}
  }
  if (removed) console.log(`[cache] 清理渲染缓存 ${removed} 个目录，释放 ${Math.round(freed / 1048576)}MB`);
  return { removed, freed };
}

async function pumpQueue() {
  if (runningJob || queuePaused) return;
  const job = queue.shift();
  if (!job) return;
  if (job.status === 'canceled') {
    setTimeout(pumpQueue, 10);
    return;
  }
  runningJob = job;
  job.status = 'running';
  job.startedAt = new Date().toISOString();
      job.message = job.mode === 'preview' ? '正在生成预览…' : '正在渲染…';
  const ctrl = new AbortController();
  job.ctrl = ctrl;
  const workDir = path.join(DIRS.cache, `render-${job.id}`);
  ACTIVE_WORKDIRS.add(workDir);
  try {
    const song = library.getSong(job.songId);
      if (!song) throw new Error('歌曲已从曲库中删除');
    const template = job.template || findTemplate(job.templateId);
      if (!template) throw new Error('模板不存在');
    const result = await renderSong({
      song,
      template,
      mode: job.mode,
      previewStart: job.previewStart,
      index: job.index,
      jobId: job.id,
      outputDir: job.outputDir,
      signal: ctrl.signal,
      onProgress: (percent, seconds) => {
        job.progress = percent;
        job.processed = Math.round(seconds * 10) / 10;
      if (percent < 100) job.message = job.mode === 'preview' ? '正在生成预览…' : '正在渲染…';
      },
    });
    job.status = 'done';
    job.progress = 100;
    job.processed = result.duration;
      const encoderLabel = result.encoder === 'nvenc' ? 'NVIDIA NVENC'
        : result.encoder === 'qsv' ? 'Intel QSV' : 'CPU x264';
      job.message = job.mode === 'preview' ? '预览已生成' : (result.encoder === 'x264' ? '导出完成' : `导出完成 · ${encoderLabel}`);
      job.encoder = result.encoder;
      job.encoderLabel = encoderLabel;
      job.fallbackFrom = result.fallbackFrom || '';
      job.fallbackReason = result.fallbackReason || '';
    job.outFile = result.outFile;
    job.rel = result.rel;
    job.url = `/api/jobs/${encodeURIComponent(job.id)}/video`;
    job.fileName = path.basename(result.outFile);
    job.width = result.width;
    job.height = result.height;
    job.duration = result.duration;
    job.start = result.start;
    job.finishedAt = new Date().toISOString();
  } catch (err) {
    if (ctrl.signal.aborted) {
      job.status = 'canceled';
      job.message = '已取消';
    } else {
      job.status = 'error';
      job.message = '渲染失败';
      job.error = String(err?.message || err).slice(0, 4000);
      console.error(`[job ${job.id}] ${job.error}`);
    }
    job.finishedAt = new Date().toISOString();
  } finally {
    job.ctrl = null;
    ACTIVE_WORKDIRS.delete(workDir);
    if (job.status === 'done' || job.status === 'canceled') {
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    }
    runningJob = null;
    setTimeout(pumpQueue, 40);
  }
}

function cancelJob(id) {
  const job = jobs.get(id);
  if (!job) return null;
  if (job.status === 'queued') {
    job.status = 'canceled';
      job.message = '已取消';
    job.finishedAt = new Date().toISOString();
  } else if (job.status === 'running' && job.ctrl) {
      job.message = '正在取消…';
    job.ctrl.abort();
  }
  return job;
}

function resolveOutputDir(input) {
  if (!input) return '';
  const raw = String(input).trim();
  if (!raw || !path.isAbsolute(raw)) {
    throw Object.assign(new Error('导出文件夹必须是绝对路径'), { statusCode: 400 });
  }
  const dir = path.resolve(raw);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    console.error('[outputDir]', dir, err);
    throw Object.assign(new Error(`无法创建导出文件夹：${err.code || err.message}`), { statusCode: 400 });
  }
  allowedOutputDirs.add(dir);
  return dir;
}

function enqueueRender(body) {
  const ids = Array.isArray(body.songIds) ? body.songIds : [body.songId].filter(Boolean);
  if (!ids.length) throw Object.assign(new Error('请选择至少一首歌'), { statusCode: 400 });
  const mode = body.mode === 'preview' ? 'preview' : 'export';
  let template = null;
  if (body.template && typeof body.template === 'object') {
    template = normalizeTemplate(body.template);
    template.id = template.id || 'custom';
    template.name = body.template.name || '临时模板';
  } else if (body.templateId) {
    template = findTemplate(body.templateId);
  }
  if (!template) template = presetById('preset-aurora') || normalizeTemplate({});
  if (!template.settings) template = normalizeTemplate(template);
  const songs = ids.map((id) => library.getSong(id)).filter(Boolean);
  if (!songs.length) throw Object.assign(new Error('歌曲不存在'), { statusCode: 404 });
  const outputDir = mode === 'preview' ? '' : resolveOutputDir(body.outputDir);
  const selected = mode === 'preview' ? songs.slice(0, 1) : songs;
  return selected.map((song, index) => queueJob({
    song,
    template,
    mode,
    index: index + 1,
    previewStart: body.previewStart,
    outputDir,
  }));
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */

function sendJson(res, status, data) {
  if (res.headersSent) return;
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, text) {
  if (res.headersSent) return;
  const body = Buffer.from(String(text), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, status, message) {
    sendJson(res, status, { error: String(message || '请求失败') });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const fail = (err) => {
      if (done) return;
      done = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
    fail(Object.assign(new Error('上传内容太大'), { statusCode: 413 }));
        req.pause();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', fail);
  });
}

async function readJson(req) {
  const type = String(req.headers['content-type'] || '');
  if (!type.includes('application/json')) return {};
  const raw = await readBody(req, MAX_JSON_BODY);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
      throw Object.assign(new Error('JSON 格式不正确'), { statusCode: 400 });
  }
}

async function readFiles(req) {
  const type = String(req.headers['content-type'] || '');
  const boundary = getBoundary(type);
  if (!type.includes('multipart/form-data') || !boundary) {
      throw Object.assign(new Error('请使用 multipart/form-data 上传文件'), { statusCode: 400 });
  }
  const raw = await readBody(req, MAX_UPLOAD_BODY);
  return parseMultipart(raw, boundary);
}

function serveFile(req, res, filePath, { download = false } = {}) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    sendError(res, 404, '文件不存在');
    return;
  }
  if (!stat.isFile()) {
      sendError(res, 404, '文件不存在');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const total = stat.size;
  const range = req.headers.range;
  const isAppShell = ['.html', '.js', '.mjs', '.css'].includes(ext);
  const headers = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': download || isAppShell ? 'no-store' : 'private, max-age=3600',
  };
  if (download) {
    headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(filePath))}`;
  }
  if (range) {
    const m = String(range).match(/bytes=(\d*)-(\d*)/);
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      if (start >= 0 && start <= end && end < total) {
        headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
        headers['Content-Length'] = end - start + 1;
        res.writeHead(206, headers);
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
    }
  }
  headers['Content-Length'] = total;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath).pipe(res);
}

function serveMedia(req, res, pathname) {
  let relPath;
  try {
    relPath = decodeURIComponent(pathname.slice('/media/'.length));
  } catch {
  return sendError(res, 400, '路径不正确');
  }
  const filePath = path.resolve(ROOT, relPath);
  const allowed = [DIRS.output, DIRS.data, DIRS.demo];
  if (!allowed.some((dir) => isInside(filePath, dir))) {
    return sendError(res, 403, '不能访问该文件');
  }
  serveFile(req, res, filePath);
}

function serveStatic(req, res, pathname) {
  let clean;
  try {
    clean = decodeURIComponent(pathname);
  } catch {
    return sendError(res, 400, '路径不正确');
  }
  const isRoot = clean === '/' || clean === '';
  const filePath = path.join(DIRS.public, isRoot ? 'index.html' : clean.replace(/^\/+/, ''));
    if (!isInside(filePath, DIRS.public)) return sendError(res, 403, '不能访问该文件');
  let stat;
  try { stat = fs.statSync(filePath); } catch {
    return sendFileOr404(req, res, path.join(DIRS.public, 'index.html'), true);
  }
  if (stat.isDirectory()) return serveFile(req, res, path.join(filePath, 'index.html'));
  return serveFile(req, res, filePath);
}

function sendFileOr404(req, res, file, fallback) {
  try {
    const stat = fs.statSync(file);
    if (stat.isFile()) return serveFile(req, res, file);
  } catch {}
  if (fallback) return sendText(res, 404, 'MeowMV 页面还没有准备好');
  return sendText(res, 404, 'Not found');
}

/* ------------------------------------------------------------------ */
/* Native Windows helpers                                              */
/* ------------------------------------------------------------------ */

function spawnDetached(command, args) {
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function openFolder(target) {
  if (!fs.existsSync(target)) fs.mkdirSync(target, { recursive: true });
  return spawnDetached('explorer.exe', [target]);
}

function revealFile(file) {
  if (!fs.existsSync(file)) return false;
  return spawnDetached('explorer.exe', [`/select,${file}`]);
}

function pickFolder() {
  const script = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
    "$d.Description = '选择包含音乐、歌词和封面的文件夹'",
    "$d.ShowNewFolderButton = $true",
    "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }",
  ].join('; ');
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script], {
        windowsHide: false,
      });
    } catch (err) {
      reject(err);
      return;
    }
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
        reject(new Error('选择文件夹超时'));
    }, 180000);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr.trim() || `文件夹选择器退出码 ${code}`));
    });
  });
}

function openBrowser(url) {
  if (browserOpened) return;
  browserOpened = true;
  spawnDetached('explorer.exe', [url]);
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

async function handleApi(req, res, pathname, urlObj) {
  const method = String(req.method || 'GET').toUpperCase();
  const parts = pathname.split('/').filter(Boolean).map((s) => {
    try { return decodeURIComponent(s); } catch { return s; }
  });

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      app: 'MeowMV',
      build: BUILD,
      port: urlObj.port,
      uptime: Math.round((Date.now() - STARTED_AT.getTime()) / 1000),
      ffmpeg: ffmpegInfo,
    });
  }

  if (method === 'GET' && pathname === '/api/state') {
    return sendJson(res, 200, {
      app: {
        name: 'MeowMV',
        version: '1.1.0',
        build: BUILD,
        startedAt: STARTED_AT.toISOString(),
        port: urlObj.port,
        platform: process.platform,
        ffmpeg: ffmpegInfo,
        dirs: { output: DIRS.output, data: DIRS.data, root: ROOT },
      },
      songs: library.publicSongs(),
      templates: templateList(),
      defaults: DEFAULT_SETTINGS,
      stats: library.libraryStats(),
      paused: queuePaused,
      jobs: [...jobs.values()].slice(-200).map(publicJob).reverse(),
    });
  }

  if (method === 'GET' && pathname === '/api/songs') {
    return sendJson(res, 200, { songs: library.publicSongs() });
  }

  if (method === 'GET' && pathname === '/api/fonts') {
    return sendJson(res, 200, { fonts: publicFontList() });
  }

  if (method === 'GET' && pathname === '/api/templates') {
    return sendJson(res, 200, { templates: templateList() });
  }

  if (method === 'POST' && pathname === '/api/templates') {
    const body = await readJson(req);
    const saved = saveTemplate(body);
    return sendJson(res, 200, { template: saved, templates: templateList() });
  }

  if (method === 'DELETE' && parts[0] === 'api' && parts[1] === 'templates' && parts[2]) {
    if (!removeTemplate(parts[2])) return sendError(res, 404, '只能删除自己保存的模板');
    return sendJson(res, 200, { ok: true, templates: templateList() });
  }

  if (method === 'POST' && pathname === '/api/import') {
    const { fields, files } = await readFiles(req);
    if (!files.length) return sendError(res, 400, '没有选择文件');
    const onlineCover = fields.onlineCover === '1';
    const created = await library.importUploadedFiles(files, { onlineCover });
    return sendJson(res, 200, { songs: created.map(library.publicSong), imported: created.length });
  }

  if (method === 'POST' && pathname === '/api/import-folder') {
    const body = await readJson(req);
    const folder = String(body.path || '').trim();
    if (!folder) return sendError(res, 400, '请提供文件夹路径');
    const created = await library.importFolder(folder, { onlineCover: body.onlineCover === true });
    return sendJson(res, 200, { songs: created.map(library.publicSong), imported: created.length, folder });
  }

  if (method === 'POST' && pathname === '/api/pick-folder') {
    const folder = await pickFolder();
    return sendJson(res, 200, { path: folder, canceled: !folder });
  }

  if (method === 'POST' && pathname === '/api/demo') {
    const created = await library.importDemo();
    return sendJson(res, 200, { songs: created.map(library.publicSong), imported: created.length });
  }

  if (method === 'DELETE' && parts[0] === 'api' && parts[1] === 'songs' && parts[2] && !parts[3]) {
    const ok = library.deleteSong(parts[2]);
    if (!ok) return sendError(res, 404, '歌曲不存在');
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'POST' && pathname === '/api/songs/delete') {
    const body = await readJson(req);
    const ids = Array.isArray(body.ids) ? body.ids.map(String) : [body.id].filter(Boolean).map(String);
    if (!ids.length) return sendError(res, 400, '没有指定要删除的歌曲');
    const removed = library.deleteSongs(ids);
    return sendJson(res, 200, { ok: true, removed });
  }

  if (method === 'POST' && parts[0] === 'api' && parts[1] === 'songs' && parts[2] && !parts[3]) {
    const body = await readJson(req);
    const song = library.updateSong(parts[2], body);
    return sendJson(res, 200, { song });
  }

  if (method === 'POST' && parts[0] === 'api' && parts[1] === 'songs' && parts[2] && parts[3]) {
    const id = parts[2];
    const action = parts[3];

    if (action === 'lyrics') {
      const type = String(req.headers['content-type'] || '');
      if (type.includes('application/json')) {
        const body = await readJson(req);
        const song = library.replaceLyricsText(id, body.text || '');
        return sendJson(res, 200, { song });
      }
      const { files } = await readFiles(req);
    if (!files.length) return sendError(res, 400, '没有收到歌词文件');
      const song = await library.replaceLyrics(id, files[0]);
      return sendJson(res, 200, { song });
    }

    if (action === 'cover') {
      const { files } = await readFiles(req);
    if (!files.length) return sendError(res, 400, '没有收到封面文件');
      const song = await library.replaceCover(id, files[0]);
      return sendJson(res, 200, { song });
    }

    if (action === 'match-cover') {
      const body = await readJson(req);
      const song = await library.rematchCover(id, { online: body.online !== false });
      return sendJson(res, 200, { song });
    }

    if (action === 'match-info') {
      const body = await readJson(req);
      const result = await library.matchSongInfo(id, { online: body.online !== false });
      return sendJson(res, 200, result);
    }
  }

  if (method === 'GET' && pathname === '/api/jobs') {
    const limit = Math.max(1, Math.min(1000, Number(urlObj.searchParams.get('limit')) || 200));
    return sendJson(res, 200, {
      paused: queuePaused,
      jobs: [...jobs.values()].slice(-limit).map(publicJob).reverse(),
    });
  }

  if (method === 'GET' && parts[0] === 'api' && parts[1] === 'jobs' && parts[2] && parts[3] === 'video') {
    const job = jobs.get(parts[2]);
    if (!job || !job.outFile || !fs.existsSync(job.outFile)) return sendError(res, 404, '文件不存在');
    return serveFile(req, res, job.outFile);
  }

  if (method === 'GET' && parts[0] === 'api' && parts[1] === 'jobs' && parts[2] && !parts[3]) {
    const job = jobs.get(parts[2]);
    if (!job) return sendError(res, 404, '任务不存在');
    return sendJson(res, 200, { job: publicJob(job) });
  }

  if (method === 'POST' && pathname === '/api/jobs/pause') {
    queuePaused = true;
    return sendJson(res, 200, { paused: true });
  }

  if (method === 'POST' && pathname === '/api/jobs/resume') {
    queuePaused = false;
    setTimeout(pumpQueue, 20);
    return sendJson(res, 200, { paused: false });
  }

  if (method === 'POST' && parts[0] === 'api' && parts[1] === 'jobs' && parts[2] && parts[3] === 'cancel') {
    const job = cancelJob(parts[2]);
    if (!job) return sendError(res, 404, '任务不存在');
    return sendJson(res, 200, { job: publicJob(job) });
  }

  if (method === 'GET' && parts[0] === 'api' && parts[1] === 'download' && parts[2]) {
    const job = jobs.get(parts[2]);
    if (!job || !job.outFile || !fs.existsSync(job.outFile)) return sendError(res, 404, '文件不存在');
    return serveFile(req, res, job.outFile, { download: true });
  }

  if (method === 'POST' && (pathname === '/api/render' || pathname === '/api/export-batch')) {
    const body = await readJson(req);
    if (pathname === '/api/export-batch') body.mode = 'export';
    const queued = enqueueRender(body);
    return sendJson(res, 200, { jobs: queued.map(publicJob) });
  }

  if (method === 'POST' && pathname === '/api/open-folder') {
    const body = await readJson(req);
    const custom = String(body.path || '');
    if (custom) {
      const allowed = [...allowedOutputDirs];
    if (!allowed.some((dir) => isInside(custom, dir))) return sendError(res, 400, '不能打开该文件夹');
      return sendJson(res, 200, { ok: openFolder(custom), path: custom });
    }
    const target = String(body.target || 'output');
    const map = {
      output: DIRS.output,
      previews: DIRS.previews,
      data: DIRS.data,
      root: ROOT,
    };
    const folder = map[target] || DIRS.output;
    const ok = openFolder(folder);
    return sendJson(res, 200, { ok, path: folder });
  }

  if (method === 'POST' && pathname === '/api/reveal') {
    const body = await readJson(req);
    const file = String(body.path || '');
    const allowed = [DIRS.output, ...allowedOutputDirs];
    if (!file || !allowed.some((dir) => isInside(file, dir))) {
    return sendError(res, 400, '只能打开输出目录中的文件');
    }
    return sendJson(res, 200, { ok: revealFile(file) });
  }

  if (method === 'POST' && pathname === '/api/open-url') {
    const body = await readJson(req);
    const url = String(body.url || '');
  if (!/^https?:\/\//i.test(url)) return sendError(res, 400, '链接不正确');
    spawnDetached('explorer.exe', [url]);
    return sendJson(res, 200, { ok: true });
  }

    return sendError(res, 404, '接口不存在');
}

async function handleRequest(req, res) {
  const urlObj = new URL(req.url, `http://${req.headers.host || `${HOST}:${BASE_PORT}`}`);
  const pathname = urlObj.pathname;
  if (req.method === 'GET' && pathname.startsWith('/media/')) {
    return serveMedia(req, res, pathname);
  }
  if (pathname.startsWith('/api/')) {
    try {
      return await handleApi(req, res, pathname, urlObj);
    } catch (err) {
      const status = err?.statusCode || 500;
      if (status >= 500) console.error(`[api] ${req.method} ${pathname}:`, err);
    return sendError(res, status, err?.message || '服务器内部错误');
    }
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(req, res, pathname);
  }
    return sendError(res, 405, '不支持的请求方法');
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

function listen(port, attempt = 0) {
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error('[server]', err);
      sendError(res, 500, err?.message || '服务器内部错误');
    });
  });
  server.requestTimeout = 0;
  server.timeout = 0;
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && attempt < 20) {
      listen(port + 1, attempt + 1);
    } else {
  console.error('启动失败：', err.message);
      process.exit(1);
    }
  });
  server.listen(port, HOST, () => {
    const url = `http://${HOST}:${port}`;
    console.log('');
  console.log('  MeowMV / 喵影 已启动');
    console.log(`  ${url}`);
  console.log(`  输出目录：${DIRS.output}`);
  console.log(`  ffmpeg：${ffmpegInfo.path}`);
    console.log('');
    if (process.env.MEOWMV_NO_OPEN !== '1') setTimeout(() => openBrowser(url), 350);
  });
}

Promise.all([ffmpegVersion(), detectHardwareEncoders()]).then(([version, encoders]) => {
  ffmpegInfo = { path: ffmpegPath(), version, available: ffmpegAvailable(), encoders };
  if (!ffmpegInfo.available) console.warn('[ffmpeg] 未找到可用的 ffmpeg，渲染会失败');
  else console.log(`[ffmpeg] NVIDIA NVENC：${encoders.nvenc.available ? '可用' : `不可用（${encoders.nvenc.reason}）`}；Intel QSV：${encoders.qsv.available ? '可用' : `不可用（${encoders.qsv.reason}）`}`);
});

// 启动时清掉历史遗留的渲染缓存（此刻没有任务在跑），之后每 10 分钟兜底一次。
sweepRenderCache(0);
setInterval(() => sweepRenderCache(6 * 60 * 60 * 1000), 10 * 60 * 1000).unref();

listen(BASE_PORT);

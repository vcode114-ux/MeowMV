import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DIRS } from './paths.js';

const FALLBACKS = [
  process.env.FFMPEG_PATH,
  path.join(DIRS.bin, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'),
  path.join(DIRS.bin, 'ffmpeg.exe'),
  'ffmpeg',
].filter(Boolean);

let cachedFFmpeg = null;

export function ffmpegPath() {
  if (cachedFFmpeg) return cachedFFmpeg;
  for (const candidate of FALLBACKS) {
    if (candidate === 'ffmpeg') {
      cachedFFmpeg = candidate;
      break;
    }
    if (fs.existsSync(candidate)) {
      cachedFFmpeg = candidate;
      break;
    }
  }
  return cachedFFmpeg || 'ffmpeg';
}

export function ffmpegAvailable() {
  const bin = ffmpegPath();
  return bin === 'ffmpeg' || fs.existsSync(bin);
}

export function runRaw(bin, args, { cwd, timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, windowsHide: true });
    let stdout = '';
    let stderr = '';
    let timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`ffmpeg 超时（${Math.round(timeout / 1000)}s）`));
    }, timeout);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 200000) stderr = stderr.slice(-200000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

const HW_ENCODERS = {
  nvenc: {
    codec: 'h264_nvenc', label: 'NVIDIA NVENC',
    testArgs: ['-c:v', 'h264_nvenc', '-preset', 'p3', '-tune', 'hq', '-rc', 'vbr', '-cq', '23', '-b:v', '0', '-pix_fmt', 'yuv420p'],
  },
  qsv: {
    codec: 'h264_qsv', label: 'Intel QSV',
    testArgs: ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-look_ahead', '0', '-pix_fmt', 'yuv420p'],
  },
};

function hardwareFailureReason(name, stderr) {
  const text = String(stderr || '');
  const label = HW_ENCODERS[name].label;
  if (/Unknown encoder|Encoder .* not found/i.test(text)) return `自带 ffmpeg 不包含 ${label} 编码器`;
  if (name === 'nvenc') {
    if (/Driver does not support|minimum required Nvidia driver|driver .* too old/i.test(text)) return 'NVIDIA 驱动版本过低，请更新显卡驱动';
    if (/OpenEncodeSessionEx failed|No capable devices found|no encode device|unsupported device/i.test(text)) {
      return '未检测到可用的 NVENC 硬件（显卡没有编码单元，例如 P106/P104 矿卡、部分低端卡，或驱动不支持）';
    }
    if (/Cannot load|not found|LoadLibrary/i.test(text)) return '无法加载 NVIDIA 编码驱动（请确认显卡驱动已正确安装）';
  }
  if (name === 'qsv') {
    if (/Error initializing output stream|Error while opening encoder|Device creation failed|MFX/i.test(text)) {
      return '未检测到可用的 Intel QSV 硬件（需要 Intel 核显 / Arc 与驱动）';
    }
  }
  const line = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).find((s) => /error|failed|invalid|unsupported|not found/i.test(s));
  return line ? line.slice(0, 160) : `${label} 不可用`;
}

// 硬件编码器只用于导出加速。用一个 0.1 秒的测试帧真正编码一次，
// 避免“ffmpeg 列表里有 h264_nvenc / h264_qsv，但显卡没有编码单元或驱动不支持”的情况。
async function probeHardwareEncoder(name) {
  const def = HW_ENCODERS[name];
  try {
    const result = await runRaw(ffmpegPath(), [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=black:s=320x240:d=0.1',
      ...def.testArgs, '-f', 'null', '-',
    ], { timeout: 15000 });
    if (result.code === 0) return { available: true, codec: def.codec, label: def.label, reason: '' };
    return { available: false, codec: def.codec, label: def.label, reason: hardwareFailureReason(name, result.stderr) };
  } catch (err) {
    const timedOut = /超时/.test(String(err?.message || ''));
    return {
      available: false, codec: def.codec, label: def.label,
      reason: timedOut ? `${def.label} 检测超时（驱动无响应）` : hardwareFailureReason(name, err?.message),
    };
  }
}

let hardwareCache;
export function detectHardwareEncoders() {
  if (!hardwareCache) {
    const skip = { available: false, codec: '', label: '', reason: 'ffmpeg 不可用' };
    hardwareCache = ffmpegAvailable()
      ? Promise.all([probeHardwareEncoder('nvenc'), probeHardwareEncoder('qsv')])
        .then(([nvenc, qsv]) => ({ nvenc, qsv }))
        .catch(() => ({ nvenc: { ...skip, codec: HW_ENCODERS.nvenc.codec, label: HW_ENCODERS.nvenc.label }, qsv: { ...skip, codec: HW_ENCODERS.qsv.codec, label: HW_ENCODERS.qsv.label } }))
      : Promise.resolve({
        nvenc: { ...skip, codec: HW_ENCODERS.nvenc.codec, label: HW_ENCODERS.nvenc.label },
        qsv: { ...skip, codec: HW_ENCODERS.qsv.codec, label: HW_ENCODERS.qsv.label },
      });
  }
  return hardwareCache;
}

export async function hardwareEncoderAvailable(name) {
  if (!HW_ENCODERS[name]) return false;
  const all = await detectHardwareEncoders();
  return Boolean(all[name]?.available);
}

export async function qsvAvailable() {
  return hardwareEncoderAvailable('qsv');
}

function parseDuration(text) {
  const match = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function unescapeMeta(value) {
  return value
    .replace(/\\n/g, '\n')
    .replace(/\\=/g, '=')
    .replace(/\\\\/g, '\\');
}

function stripFfContinuation(value) {
  // ffmpeg's ffmetadata format writes a literal newline plus a trailing
  // backslash for multi-line tag values (LYRICS=[..]\n[..]). Drop only the
  // continuation marker; a real escaped backslash is left as "\\".
  const m = value.match(/\\+$/);
  if (!m) return value;
  return m[0].length % 2 === 1 ? value.slice(0, -1) : value;
}

function parseFfmetadata(text) {
  const tags = {};
  let lastKey = '';
  for (const raw of text.split(/\r?\n/)) {
    if (!raw || raw.startsWith(';') || raw.startsWith('#')) continue;
    const idx = raw.indexOf('=');
    const key = idx > 0 ? raw.slice(0, idx).trim() : '';
    if (idx > 0 && /^[A-Za-z0-9_.-]{2,64}$/.test(key)) {
      lastKey = key.toLowerCase();
      const value = stripFfContinuation(raw.slice(idx + 1).trim());
      tags[lastKey] = unescapeMeta(value);
    } else if (lastKey) {
      // Lines without a metadata key are continuation lines of the previous
      // value. This is where embedded LRC/SRT lyrics actually live.
      tags[lastKey] += `\n${unescapeMeta(stripFfContinuation(raw))}`;
    }
  }
  return tags;
}

export async function probeAudio(file) {
  const bin = ffmpegPath();
  const result = await runRaw(bin, ['-hide_banner', '-i', file], { timeout: 25000 });
  const text = result.stderr || '';
  const duration = parseDuration(text);
  const hasAudio = /Stream #\d+:\d+.*Audio:/i.test(text);
  const hasVideo = /Stream #\d+:\d+.*Video:/i.test(text);
  const hasAttachedCover = /Stream #\d+:\d+.*Video:.*(attached pic|mjpeg|png)/i.test(text);

  let tags = {};
  try {
    const meta = await runRaw(bin, ['-hide_banner', '-loglevel', 'error', '-i', file, '-f', 'ffmetadata', '-'], { timeout: 25000 });
    tags = parseFfmetadata(meta.stdout);
  } catch {
    tags = {};
  }

  return {
    duration: Math.round(duration * 1000) / 1000,
    tags,
    hasAudio,
    hasVideo,
    hasAttachedCover,
    format: path.extname(file).slice(1).toLowerCase(),
  };
}

export async function extractEmbeddedCover(file, outFile) {
  const bin = ffmpegPath();
  const tmp = `${outFile}.tmp.jpg`;
  const result = await runRaw(bin, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', file,
    '-map', '0:v:0', '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '2',
    tmp,
  ], { timeout: 30000 });
  if (result.code !== 0 || !fs.existsSync(tmp)) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    return false;
  }
  try {
    fs.renameSync(tmp, outFile);
    return true;
  } catch {
    return false;
  }
}

/**
 * Run ffmpeg with progress. Resolves with { code, stderr }.
 */
export function runFFmpeg(args, { cwd, duration = 0, onProgress, signal, timeout = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const bin = ffmpegPath();
    const fullArgs = ['-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', ...args];
    const child = spawn(bin, fullArgs, { cwd, windowsHide: true });
    let stderr = '';
    let stdoutBuf = '';
    let lastPercent = -1;
    let timer = null;
    let settled = false;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const onAbort = () => {
      if (settled) return;
      try { child.kill('SIGKILL'); } catch {}
      fail(new Error('任务已取消'));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    if (timeout > 0) {
      timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        fail(new Error(`ffmpeg 超时（${Math.round(timeout / 1000)}s）`));
      }, timeout);
    }

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        const m = line.match(/^out_time_us=(\d+)/);
        if (m && duration > 0) {
          const seconds = Number(m[1]) / 1_000_000;
          const percent = Math.max(0, Math.min(99, Math.round((seconds / duration) * 100)));
          if (percent !== lastPercent) {
            lastPercent = percent;
            onProgress?.(percent, seconds);
          }
        } else if (line === 'progress=end') {
          onProgress?.(100, duration);
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 120000) stderr = stderr.slice(-120000);
    });
    child.on('error', (err) => fail(err));
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (code === 0) {
        onProgress?.(100, duration);
        resolve({ code, stderr });
      } else {
        const tail = stderr.trim().split(/\r?\n/).slice(-14).join('\n');
        reject(new Error(`ffmpeg 退出码 ${code}${tail ? `\n${tail}` : ''}`));
      }
    });
  });
}

export async function makeGradientCover({ title, artist, outFile, accent = '#FF6E9A' }) {
  outFile = path.resolve(outFile);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const temp = fs.mkdtempSync(path.join(DIRS.cache, 'cover-'));
  const fontSrc = [
    'C:\\Windows\\Fonts\\msyhbd.ttc',
    'C:\\Windows\\Fonts\\msyh.ttc',
    'C:\\Windows\\Fonts\\simhei.ttf',
  ].find((p) => fs.existsSync(p));
  try {
    const titleClean = (title || '未命名').trim().slice(0, 80);
    const artistClean = (artist || '未知艺人').trim().slice(0, 80);
    fs.writeFileSync(path.join(temp, 'title.txt'), titleClean, 'utf8');
    fs.writeFileSync(path.join(temp, 'artist.txt'), artistClean, 'utf8');
    fs.writeFileSync(path.join(temp, 'foot.txt'), 'MEOW MOTION  ·  AUTO COVER', 'utf8');
    if (fontSrc) fs.copyFileSync(fontSrc, path.join(temp, 'font.ttf'));

    const len = Array.from(titleClean).reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 1 : 0.56), 0);
    const titleSize = Math.max(54, Math.min(126, Math.floor(1180 / Math.max(len, 1))));
    const artistSize = Math.max(28, Math.min(42, Math.floor(titleSize * 0.34)));
    const fontArg = fontSrc ? ':fontfile=font.ttf' : '';
    const accentHex = `0x${accent.replace('#', '').toUpperCase()}`;
    const fontColor = '0xFFFFFF';
    const artistColor = '0xD9D5E8';

    const filter = [
      'gradients=s=1400x1400:c0=0x191128:c1=0x070A12:x0=0:y0=0:x1=1400:y1=1400:d=1',
      `drawbox=x=0:y=0:w=1400:h=1400:color=0x000000@0.08:t=fill`,
      `drawbox=x=96:y=0:w=5:h=1400:color=${accentHex}@0.9:t=fill`,
      `drawtext=textfile=title.txt${fontArg}:fontsize=${titleSize}:fontcolor=${fontColor}:x=132:y=790:shadowcolor=0x000000@0.45:shadowx=0:shadowy=8`,
      `drawtext=textfile=artist.txt${fontArg}:fontsize=${artistSize}:fontcolor=${artistColor}:x=136:y=${790 + titleSize + 34}:shadowcolor=0x000000@0.4:shadowx=0:shadowy=4`,
      `drawtext=textfile=foot.txt${fontArg}:fontsize=22:fontcolor=0xFFFFFF@0.42:x=136:y=1250`,
      `drawbox=x=96:y=1302:w=120:h=3:color=${accentHex}@0.8:t=fill`,
    ].join(',');

    const args = [
      '-y', '-f', 'lavfi', '-i', 'color=c=0x0A0810:s=1400x1400:d=1',
      '-vf', filter, '-frames:v', '1', '-q:v', '2', outFile,
    ];
    let result = await runRaw(ffmpegPath(), args, { cwd: temp, timeout: 45000 });
    if (result.code !== 0 || !fs.existsSync(outFile)) {
      const fallback = [
        'drawbox=x=0:y=0:w=1400:h=1400:color=0x151020:t=fill',
        `drawbox=x=96:y=0:w=5:h=1400:color=${accentHex}@0.9:t=fill`,
        `drawtext=textfile=title.txt${fontArg}:fontsize=${titleSize}:fontcolor=white:x=132:y=790`,
        `drawtext=textfile=artist.txt${fontArg}:fontsize=${artistSize}:fontcolor=0xD9D5E8:x=136:y=${790 + titleSize + 34}`,
      ].join(',');
      result = await runRaw(ffmpegPath(), [
        '-y', '-f', 'lavfi', '-i', 'color=c=0x151020:s=1400x1400:d=1',
        '-vf', fallback, '-frames:v', '1', '-q:v', '2', outFile,
      ], { cwd: temp, timeout: 45000 });
    }
    if (result.code !== 0 || !fs.existsSync(outFile)) {
      throw new Error(`生成封面失败：${result.stderr?.slice(-500) || '未知错误'}`);
    }
    return outFile;
  } finally {
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
  }
}

export async function ffmpegVersion() {
  try {
    const r = await runRaw(ffmpegPath(), ['-version'], { timeout: 10000 });
    return (r.stdout.split(/\r?\n/)[0] || '').trim();
  } catch {
    return '未找到 ffmpeg';
  }
}

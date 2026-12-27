/* MeowMV front end — no framework, no build step */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const APP_BUILD = '20261227a';

const state = {
  app: null,
  songs: [],
  templates: [],
  jobs: [],
  queuePaused: false,
  activeId: null,
  selected: new Set(),
  templateId: 'preset-aurora',
  templateName: '极光夜航',
  settings: null,
  dirty: false,
  tab: 'style',
  search: '',
  onlineCover: false,
  previewJobId: null,
  knownJobs: new Map(),
  hiddenJobs: new Set(),
  playing: false,
  importing: '',
  fonts: [],
  exportDir: (() => { try { return localStorage.getItem('meowmv.exportDir') || ''; } catch { return ''; } })(),
  coverCache: new Map(),
  audioReady: false,
  modalCleanup: null,
};

const els = {
  songList: $('#songList'),
  libraryEmpty: $('#libraryEmpty'),
  searchInput: $('#searchInput'),
  statSongs: $('#statSongs'),
  statLyrics: $('#statLyrics'),
  ffmpegPill: $('#ffmpegPill'),
  encoderStatus: $('#encoderStatus'),
  libraryHint: $('#libraryHint'),
  selectionCount: $('#selectionCount'),
  activeSongLabel: $('#activeSongLabel'),
  exportCount: $('#exportCount'),
  exportBtn: $('#exportBtn'),
  renderPreviewBtn: $('#renderPreviewBtn'),
  templateSelect: $('#templateSelect'),
  templateName: $('#templateName'),
  templateMenu: $('#templateMenu'),
  presetGrid: $('#presetGrid'),
  previewCanvas: $('#previewCanvas'),
  previewPlaceholder: $('#previewPlaceholder'),
  previewBadge: $('#previewBadge'),
  playBtn: $('#playBtn'),
  playIcon: $('#playIcon'),
  pauseIcon: $('#pauseIcon'),
  currentTime: $('#currentTime'),
  totalTime: $('#totalTime'),
  seekBar: $('#seekBar'),
  muteBtn: $('#muteBtn'),
  queueList: $('#queueList'),
  queueEmpty: $('#queueEmpty'),
  queueCount: $('#queueCount'),
  queueDot: $('.queue-dot'),
  queuePauseBtn: $('#queuePauseBtn'),
  lyricsFontSelect: $('#lyricsFontSelect'),
  lyricsTranslationFontSelect: $('#lyricsTranslationFontSelect'),
  lyricsBox: $('#lyricsBox'),
  songEditorEmpty: $('#songEditorEmpty'),
  songEditorFields: $('#songEditorFields'),
  songCoverImg: $('#songCoverImg'),
  songCoverSource: $('#songCoverSource'),
  songTitleInput: $('#songTitleInput'),
  songArtistInput: $('#songArtistInput'),
  songAlbumInput: $('#songAlbumInput'),
  songMatchInfoBtn: $('#songMatchInfoBtn'),
  batchBar: $('#batchBar'),
  batchCount: $('#batchCount'),
  batchMatchBtn: $('#batchMatchBtn'),
  batchDeleteBtn: $('#batchDeleteBtn'),
  songMetaSection: $('#songMetaSection'),
  songMetaList: $('#songMetaList'),
  resolutionSelect: $('#resolutionSelect'),
  exportDirInput: $('#exportDirInput'),
  pickExportDirBtn: $('#pickExportDirBtn'),
  customSizeRow: $('#customSizeRow'),
  onlineCoverToggle: $('#onlineCoverToggle'),
  toastStack: $('#toastStack'),
  modalRoot: $('#modalRoot'),
  audioEl: $('#audioEl'),
  fileInput: $('#fileInput'),
  coverInput: $('#coverInput'),
  lyricsFileInput: $('#lyricsFileInput'),
  dropOverlay: $('#dropOverlay'),
  ratioGroup: $('#ratioGroup'),
};

const audio = els.audioEl;
const canvas = els.previewCanvas;
const ctx = canvas.getContext('2d');
let audioCtx = null;
let analyser = null;
let sourceNode = null;
let freqData = null;
let timeData = null;
let lastDraw = 0;

/* ------------------------------------------------------------------ */
/* utilities                                                          */
/* ------------------------------------------------------------------ */
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }
function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
function getPath(obj, path) {
  return String(path).split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}
function setPath(obj, path, value) {
  const keys = String(path).split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i += 1) {
    if (!cur[keys[i]] || typeof cur[keys[i]] !== 'object') cur[keys[i]] = {};
    cur = cur[keys[i]];
  }
  cur[keys[keys.length - 1]] = value;
}
function fmtTime(seconds) {
  const s = Math.max(0, Math.floor(num(seconds)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function fmtNumber(n) {
  return String(Math.round(n * 10) / 10);
}
function fmtDuration(seconds) {
  if (!seconds) return '—';
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
let timelineSeq = 0;
function nextTimelineUid() { timelineSeq += 1; return `tl-${timelineSeq}`; }

function cleanTimelineText(raw) {
  return String(raw || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\u3000/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTimelineSrt(src, duration) {
  const out = [];
  for (const block of src.replace(/\r/g, '').split(/\n\s*\n/)) {
    const rows = block.split('\n').map((r) => r.trim()).filter(Boolean);
    const timeIndex = rows.findIndex((r) => r.includes('-->'));
    if (timeIndex < 0) continue;
    const m = rows[timeIndex].match(/(\d{1,2}):(\d{1,2}):(\d{1,2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{1,2}):(\d{1,2})[,.](\d{1,3})/);
    if (!m) continue;
    const start = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(`0.${m[4]}`);
    const end = Number(m[5]) * 3600 + Number(m[6]) * 60 + Number(m[7]) + Number(`0.${m[8]}`);
    const body = rows.slice(timeIndex + 1).map(cleanTimelineText).filter(Boolean);
    if (!body.length) continue;
    let text = body[0];
    let translation = '';
    const isCJK = (value) => /[\u3400-\u9fff]/.test(value);
    if (body.length > 1) {
      const rest = body.slice(1).join(' ');
      if (isCJK(body[0]) !== isCJK(rest)) translation = rest;
      else text = body.join('\n');
    }
    out.push({ start, end, text, translation });
  }
  return finalizeTimeline(out, duration);
}

function parseTimelineLrc(src, duration) {
  const items = [];
  let offset = 0;
  for (const line of src.replace(/\r/g, '').split('\n')) {
    const meta = line.match(/^\s*\[(ti|ar|al|by|offset):\s*(.*?)\]\s*$/i);
    if (meta) {
      if (meta[1].toLowerCase() === 'offset') offset = Number(meta[2]) || 0;
      continue;
    }
    const times = [...line.matchAll(/\[(\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!times.length) continue;
    const body = cleanTimelineText(line.replace(/\[[^\]]*\]/g, '').replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, ''));
    if (!body) continue;
    for (const t of times) {
      const m = t[1].match(/^(\d+):(\d{1,2})(?:[.:](\d{1,3}))?$/);
      if (!m) continue;
      const start = Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(`0.${m[3].padEnd(3, '0')}`) : 0) + offset / 1000;
      items.push({ start, end: start + 3, text: body, translation: '' });
    }
  }
  items.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const item of items) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev.start - item.start) < 0.12) {
      if (item.text !== prev.text) prev.translation = prev.translation ? `${prev.translation} / ${item.text}` : item.text;
    } else merged.push(item);
  }
  return finalizeTimeline(merged, duration);
}

function parseTimelinePlain(src, duration) {
  const rows = src.replace(/\r/g, '').split('\n').map(cleanTimelineText).filter(Boolean);
  if (!rows.length) return [];
  const total = Math.max(Number(duration) || 0, rows.length * 4, rows.length * 1.8);
  const intro = Math.min(1.2, total * 0.04);
  const weights = rows.map((row) => Math.max(4, Array.from(row).length));
  const sum = weights.reduce((a, b) => a + b, 0);
  let cursor = intro;
  return finalizeTimeline(rows.map((text, i) => {
    const span = ((total - intro) * weights[i]) / sum;
    const line = { start: cursor, end: cursor + span, text, translation: '' };
    cursor += span;
    return line;
  }), duration);
}

function finalizeTimeline(lines, duration) {
  const sorted = lines.slice().sort((a, b) => Number(a.start) - Number(b.start));
  const total = Math.max(Number(duration) || 0, ...sorted.map((l) => Number(l.end) || 0), 10);
  sorted.forEach((line, i) => {
    line.uid = line.uid || nextTimelineUid();
    line.start = Math.max(0, Number(line.start) || 0);
    line.end = Number(line.end) || 0;
    if (line.end <= line.start) line.end = i + 1 < sorted.length ? sorted[i + 1].start : Math.max(line.start + 3, total);
    if (line.end <= line.start) line.end = line.start + 3;
    line.text = String(line.text || '');
    line.translation = String(line.translation || '');
  });
  return sorted;
}

function parseTimelineLyrics(text, duration) {
  const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r/g, '');
  if (!src.trim()) return [];
  if (/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(src)) return parseTimelineSrt(src, duration);
  if (/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(src)) return parseTimelineLrc(src, duration);
  return parseTimelinePlain(src, duration);
}

function lrcStamp(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const rest = value - minutes * 60;
  return `[${String(minutes).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}]`;
}

function linesToLrc(lines) {
  return lines.slice().sort((a, b) => a.start - b.start).flatMap((line) => {
    const rows = [`${lrcStamp(line.start)}${String(line.text || '').replace(/[\r\n]+/g, ' ')}`];
    if (line.translation) rows.push(`${lrcStamp(line.start)}${String(line.translation).replace(/[\r\n]+/g, ' ')}`);
    return rows;
  }).join('\n');
}

async function readLyricsFileText(file) {
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('\uFFFD')) {
    try { text = new TextDecoder('gb18030').decode(buf); } catch { /* keep utf8 */ }
  }
  return text.replace(/^\uFEFF/, '');
}
function hexToRgba(hex, alpha = 1) {
  let h = String(hex || '').trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) h = 'ff7a9a';
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
function cssColor(hex, alphaHex = '') {
  const h = String(hex || '').trim().replace('#', '');
  if (/^[0-9a-f]{6}$/i.test(h)) return `#${h}${alphaHex}`;
  return `#ff7a9a${alphaHex}`;
}
function safeColor(value, fallback = '#ff7a9a') {
  return /^#[0-9a-f]{3,8}$/i.test(String(value || '')) ? value : fallback;
}

function showToast(message, type = 'info', duration = 3300) {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  els.toastStack.append(toast);
  setTimeout(() => {
    toast.classList.add('leaving');
    setTimeout(() => toast.remove(), 240);
  }, duration);
  while (els.toastStack.children.length > 4) els.toastStack.firstElementChild.remove();
}

async function api(path, options = {}) {
  const { method = 'GET', body, signal } = options;
  const init = { method, signal, headers: {} };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch (err) {
    throw new Error(`无法连接本地服务：${err.message}`);
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) throw new Error(data?.error || text || `请求失败 (${res.status})`);
  return data;
}

/* ------------------------------------------------------------------ */
/* modal system                                                       */
/* ------------------------------------------------------------------ */
let timelineView = null;

function closeModal(result) {
  if (els.modalRoot.hidden) return;
  els.modalRoot.hidden = true;
  els.modalRoot.innerHTML = '';
  timelineView = null;
  if (state.modalCleanup) {
    try { state.modalCleanup(result); } catch { /* noop */ }
    state.modalCleanup = null;
  }
}
function openModal({ title, desc = '', body = '', footer = [], wide = false, onMount, dismissible = true }) {
  closeModal(null);
  const foot = footer.map((btn, i) => `<button class="btn ${btn.className || 'ghost'}" data-modal-btn="${i}">${esc(btn.label)}</button>`).join('');
  els.modalRoot.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head">
        <div><h3>${esc(title)}</h3>${desc ? `<p>${desc}</p>` : ''}</div>
        <button class="modal-close" aria-label="关闭" data-modal-close>×</button>
      </div>
      <div class="modal-body">${body}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
  els.modalRoot.hidden = false;
  const dialog = $('.modal', els.modalRoot);
  const close = () => { if (dismissible) closeModal(null); };
  $('[data-modal-close]', dialog)?.addEventListener('click', close);
  els.modalRoot.onclick = (e) => { if (e.target === els.modalRoot) close(); };
  footer.forEach((btn, i) => {
    $(`[data-modal-btn="${i}"]`, dialog)?.addEventListener('click', async () => {
      const result = await btn.onClick?.();
      if (btn.close === false) return;
      if (btn.keepOpen && result === false) return;
      closeModal(result ?? true);
    });
  });
  if (onMount) onMount(dialog);
  return dialog;
}

function confirmModal({ title, desc = '', confirmText = '确定', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    state.modalCleanup = (value) => { if (!settled) { settled = true; resolve(Boolean(value) && value !== 'cancel'); } };
    openModal({
      title,
      desc,
      body: '',
      footer: [
        { label: '取消', className: 'ghost', onClick: () => false },
        { label: confirmText, className: danger ? 'primary export-btn' : 'primary', onClick: () => true },
      ],
    });
  });
}

function promptModal({ title, desc = '', label = '', value = '', placeholder = '', confirmText = '保存' }) {
  return new Promise((resolve) => {
    let settled = false;
    state.modalCleanup = (result) => {
      if (settled) return;
      settled = true;
      resolve(typeof result === 'string' ? result : null);
    };
    const dialog = openModal({
      title,
      desc,
      body: `<label class="field"><span>${esc(label)}</span><input id="modalPromptInput" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" /></label>`,
      footer: [
        { label: '取消', className: 'ghost', onClick: () => false },
        { label: confirmText, className: 'primary', onClick: () => ($('#modalPromptInput', dialog)?.value || '').trim() || false },
      ],
    });
    setTimeout(() => { const input = $('#modalPromptInput'); input?.focus(); input?.select(); }, 30);
  });
}

function showError(title, message) {
  openModal({
    title,
    desc: '如果反复出现，请查看启动窗口里的日志。',
    body: `<pre class="error-pre">${esc(message || '未知错误')}</pre>`,
    footer: [{ label: '知道了', className: 'primary', onClick: () => true }],
  });
}

/* ------------------------------------------------------------------ */
/* state loading                                                      */
/* ------------------------------------------------------------------ */
async function loadState() {
  try {
    const data = await api('/api/state');
    state.app = data.app;
    if (state.app?.build && state.app.build !== APP_BUILD) {
      const url = new URL(location.href);
      if (url.searchParams.get('v') !== state.app.build) {
        url.searchParams.set('v', state.app.build);
        location.replace(url.toString());
        return;
      }
    }
    state.songs = data.songs || [];
    state.templates = data.templates || [];
    state.jobs = data.jobs || [];
    state.queuePaused = Boolean(data.paused);
    updateStats();
    updateFfmpegPill();
    renderPresets();
    renderTemplateMenu();

    if (!state.templates.length) throw new Error('模板列表为空');
    const preferred = state.templates.find((t) => t.id === state.templateId) || state.templates.find((t) => t.id === 'preset-aurora') || state.templates[0];
    loadTemplate(preferred.id, { quiet: true });

    if (!state.activeId && state.songs.length) setActive(state.songs[0].id);
    renderLibrary();
    renderJobs();
    syncSelection();
  } catch (err) {
    showError('加载失败', err.message);
  }
}

async function refreshData({ keepJobs = true } = {}) {
  const data = await api('/api/state');
  state.app = data.app;
  state.songs = data.songs || [];
  state.templates = data.templates || [];
  if (keepJobs) state.jobs = data.jobs || state.jobs;
  state.queuePaused = Boolean(data.paused);
  for (const id of [...state.selected]) if (!state.songs.some((s) => s.id === id)) state.selected.delete(id);
  if (state.activeId && !state.songs.some((s) => s.id === state.activeId)) state.activeId = null;
  if (!state.activeId && state.songs.length) setActive(state.songs[0].id, { addSelection: false });
  renderPresets();
  renderTemplateMenu();
  renderLibrary();
  renderJobs();
  updateStats();
  syncSelection();
}

function updateStats() {
  els.statSongs.textContent = state.songs.length;
  els.statLyrics.textContent = state.songs.filter((s) => s.hasLyrics).length;
  if (state.importing) {
    els.libraryHint.textContent = state.importing;
    return;
  }
  els.libraryHint.textContent = state.songs.length
    ? `${state.songs.length} 首 · ${state.songs.filter((s) => s.hasLyrics).length} 首带歌词`
    : '拖入音频、歌词和封面';
  const stats = state.app?.stats;
  if (stats?.songs != null && !state.songs.length) els.statSongs.textContent = stats.songs;
}

function updateFfmpegPill() {
  const f = state.app?.ffmpeg;
  if (!f) return;
  if (f.available) {
    els.ffmpegPill.textContent = `ffmpeg ${f.version || '就绪'}`;
    els.ffmpegPill.className = 'stat-pill ffmpeg-pill ok';
  } else {
    els.ffmpegPill.textContent = 'ffmpeg 不可用';
    els.ffmpegPill.className = 'stat-pill ffmpeg-pill bad';
  }
  updateEncoderStatus();
}

function updateEncoderStatus() {
  if (!els.encoderStatus) return;
  const enc = state.app?.ffmpeg?.encoders;
  if (!enc) {
    els.encoderStatus.textContent = '正在检测硬件编码器…';
    return;
  }
  const nv = enc.nvenc || {};
  const qsv = enc.qsv || {};
  const nvText = nv.available
    ? 'NVIDIA NVENC 可用'
    : `NVIDIA NVENC 不可用（${nv.reason || '未检测到支持的显卡'}）`;
  const qsvText = qsv.available ? 'QSV 可用' : 'QSV 不可用';
  const choice = state.settings?.output?.encoder || 'auto';
  const choiceText = {
    auto: '当前选择：自动', nvenc: '当前选择：NVIDIA NVENC',
    qsv: '当前选择：Intel QSV', x264: '当前选择：CPU x264（兼容）',
  }[choice] || '当前选择：自动';
  let outcome = '';
  if (choice === 'auto') outcome = nv.available ? ' · 导出将使用 NVIDIA NVENC' : ' · 导出使用 CPU x264';
  else if (choice === 'nvenc') outcome = nv.available ? ' · 导出将使用 NVIDIA NVENC' : ' · 导出时将自动退回 CPU x264';
  else if (choice === 'qsv') outcome = qsv.available ? ' · 导出将使用 Intel QSV' : ' · 导出时将自动退回 CPU x264';
  els.encoderStatus.textContent = `${choiceText}${outcome}。本机检测：${nvText}；${qsvText}。`;
}

/* ------------------------------------------------------------------ */
/* library                                                            */
/* ------------------------------------------------------------------ */
function activeSong() {
  return state.songs.find((s) => s.id === state.activeId) || null;
}

function renderLibrary() {
  const q = state.search.trim().toLowerCase();
  const songs = state.songs.filter((s) => {
    if (!q) return true;
    return `${s.title} ${s.artist} ${s.album || ''}`.toLowerCase().includes(q);
  });
  els.libraryEmpty.hidden = state.songs.length > 0;
  if (!songs.length) {
    els.songList.innerHTML = state.songs.length
      ? `<div class="queue-empty" style="padding:22px 8px;justify-content:center;">没有匹配的歌曲</div>`
      : '';
    return;
  }
  els.songList.innerHTML = songs.map((song) => {
    const selected = state.selected.has(song.id);
    const active = song.id === state.activeId;
    const lyricsBadge = song.hasLyrics
      ? `<span class="badge lyrics">${esc(song.lyricsFormat === 'plain' ? '纯文本' : song.lyricsFormat.toUpperCase())}</span>`
      : `<span class="badge nolyrics">无歌词</span>`;
    const coverBadge = song.coverSource === '自动生成' ? `<span class="badge cover">自动封面</span>` : '';
    return `
      <div class="song-card ${active ? 'active' : ''}" data-id="${esc(song.id)}" tabindex="0">
        <input class="song-check" type="checkbox" data-select="${esc(song.id)}" ${selected ? 'checked' : ''} aria-label="选择 ${esc(song.title)}" />
        <img class="song-cover" src="${esc(song.coverUrl)}" alt="" loading="lazy" />
        <div class="song-main">
          <div class="song-title">${esc(song.title || '未命名歌曲')}</div>
          <div class="song-sub">${esc(song.artist || '未知艺人')} ${lyricsBadge} ${coverBadge}</div>
        </div>
        <div class="song-dur">${fmtDuration(song.duration)}</div>
        <button class="song-del" data-del="${esc(song.id)}" title="从曲库删除" aria-label="从曲库删除">×</button>
        <button class="song-more" data-more="${esc(song.id)}" title="歌曲信息" aria-label="歌曲信息">⋯</button>
      </div>`;
  }).join('');

  $$('.song-card', els.songList).forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-select]') || e.target.closest('[data-more]') || e.target.closest('[data-del]')) return;
      setActive(card.dataset.id);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActive(card.dataset.id); }
    });
  });
  $$('[data-select]', els.songList).forEach((input) => {
    input.addEventListener('change', () => {
      const id = input.dataset.select;
      if (input.checked) state.selected.add(id); else state.selected.delete(id);
      syncSelection();
    });
  });
  $$('[data-more]', els.songList).forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setActive(btn.dataset.more, { addSelection: false });
      switchTab('song');
    });
  });
  $$('[data-del]', els.songList).forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteSongById(btn.dataset.del);
    });
  });
}

function setActive(id, { addSelection = true, force = false } = {}) {
  const song = state.songs.find((s) => s.id === id);
  if (!song) return;
  const changed = state.activeId !== id || force;
  state.activeId = id;
  if (addSelection) state.selected.add(id);
  if (changed) {
    state.previewJobId = null;
    audio.pause();
    audio.src = song.audioUrl;
    audio.load();
    setPlayIcon(false);
    state.playing = false;
    els.seekBar.value = '0';
    els.seekBar.style.setProperty('--seek', '0%');
    els.currentTime.textContent = '0:00';
    els.totalTime.textContent = fmtDuration(song.duration);
    els.previewPlaceholder.hidden = true;
    els.previewBadge.textContent = song.hasLyrics ? 'PREVIEW · 歌词' : 'PREVIEW · 纯音乐';
    updateSongEditor(song);
    updateLyricsBox(song);
    resizeCanvas();
    renderLibrary();
    syncSelection();
    updateActiveLabel();
  } else if (addSelection) {
    syncSelection();
  }
}

function updateActiveLabel() {
  const song = activeSong();
  els.activeSongLabel.textContent = song ? `${song.title} · ${song.artist}` : '未选择歌曲';
}

function syncSelection() {
  const count = state.selected.size;
  els.selectionCount.textContent = count;
  els.exportCount.textContent = count;
  els.exportBtn.disabled = count === 0 || !state.settings;
  els.renderPreviewBtn.disabled = !activeSong() || !state.settings;
  if (els.batchBar) els.batchBar.hidden = count === 0;
  if (els.batchCount) els.batchCount.textContent = count;
  updateActiveLabel();
}

function toggleAll() {
  if (state.selected.size === state.songs.length) state.selected.clear();
  else state.songs.forEach((s) => state.selected.add(s.id));
  renderLibrary();
  syncSelection();
}

/* ------------------------------------------------------------------ */
/* lyrics + song editor                                               */
/* ------------------------------------------------------------------ */
function updateLyricsBox(song) {
  if (!song) { els.lyricsBox.textContent = '选择歌曲后显示歌词'; return; }
  const lines = song.lyricsData?.lines || [];
  if (!lines.length) {
    els.lyricsBox.innerHTML = '<span style="color:var(--muted-2)">这首歌还没有歌词。可以在「歌曲」页导入 .lrc / .srt，或直接粘贴文本。</span>';
    return;
  }
  els.lyricsBox.innerHTML = lines.slice(0, 80).map((line) => `
    <div class="lyric-line">
      <span class="lyric-time">${fmtTime(line.start)}</span>
      <span class="lyric-text">${esc(line.text || '')}</span>
    </div>`).join('');
}

function updateSongEditor(song) {
  if (!song) {
    els.songEditorEmpty.hidden = false;
    els.songEditorFields.hidden = true;
    els.songMetaSection.hidden = true;
    return;
  }
  els.songEditorEmpty.hidden = true;
  els.songEditorFields.hidden = false;
  els.songMetaSection.hidden = false;
  els.songCoverImg.src = song.coverUrl;
  els.songCoverSource.textContent = `封面来源：${song.coverSource || '未知'}`;
  els.songTitleInput.value = song.title || '';
  els.songArtistInput.value = song.artist || '';
  els.songAlbumInput.value = song.album || '';
  const lines = song.lyricsData?.lines?.length || 0;
  els.songMetaList.innerHTML = `
    <div class="meta-row"><span>时长</span><b>${fmtDuration(song.duration)}</b></div>
    <div class="meta-row"><span>歌词</span><b>${song.hasLyrics ? `${lines} 行 · ${esc(song.lyricsFormat)}` : '未导入'}</b></div>
    <div class="meta-row"><span>音频</span><b title="${esc(song.audio || '')}">${esc((song.audio || '').split('/').pop())}</b></div>
    <div class="meta-row"><span>封面</span><b title="${esc(song.cover || '')}">${esc((song.cover || '').split('/').pop())}</b></div>
    <div class="meta-row"><span>编号</span><b>${esc(song.id)}</b></div>`;
}

async function saveSongInfo() {
  const song = activeSong();
  if (!song) return;
  try {
    const data = await api(`/api/songs/${encodeURIComponent(song.id)}`, {
      method: 'POST',
      body: { title: els.songTitleInput.value, artist: els.songArtistInput.value, album: els.songAlbumInput.value },
    });
    replaceSong(data.song);
    showToast('歌曲信息已保存', 'ok');
  } catch (err) { showError('保存失败', err.message); }
}

function replaceSong(song) {
  if (!song) return;
  const i = state.songs.findIndex((s) => s.id === song.id);
  if (i >= 0) state.songs[i] = song; else state.songs.push(song);
  if (state.activeId === song.id) {
    updateSongEditor(song);
    updateLyricsBox(song);
    renderLibrary();
    syncSelection();
  }
}

async function editLyrics() {
  const song = activeSong();
  if (!song) return;
  let text = '';
  if (song.lyricsUrl) {
    try { text = await fetch(song.lyricsUrl).then((r) => r.text()); } catch { text = ''; }
  }
  if (!text && song.lyricsData?.lines?.length) {
    text = song.lyricsData.lines.map((line) => `${lrcStamp(line.start)}${line.text || ''}${line.translation ? `\n${lrcStamp(line.start)}${line.translation}` : ''}`).join('\n');
  }
  openModal({
    title: `编辑歌词 · ${song.title}`,
    desc: '可以直接粘贴 LRC / SRT / 纯文本，也可以拖时间轴上的歌词块改时间。',
    wide: true,
    body: `<div class="lyrics-editor">
      <div class="lyrics-editor-head">
        <span class="hint">时间轴里拖动歌词块 = 移动这一句；点选后可精确改开始/结束时间。</span>
        <div class="lyrics-tools">
          <button class="btn small ghost" id="lyricsModalImportBtn">从文件导入</button>
          <button class="btn small ghost" id="lyricsAddLineBtn">+ 添加一句</button>
        </div>
      </div>
      <textarea id="lyricsEditor" spellcheck="false" placeholder="[00:12.00]第一句歌词&#10;[00:16.50]第二句歌词">${esc(text)}</textarea>
      <div class="timeline-shell" id="lyricsTimeline">
        <div class="timeline-head">
          <div class="timeline-title">歌词轨道 <span id="timelineMeta"></span></div>
          <div class="timeline-controls">
            <span class="timeline-time" id="tlTime">0:00</span>
            <button type="button" class="mini-btn" id="tlZoomOut" title="缩小">−</button>
            <span class="timeline-zoom" id="tlZoomLabel">100%</span>
            <button type="button" class="mini-btn" id="tlZoomIn" title="放大">+</button>
            <button type="button" class="mini-btn" id="tlFitBtn">适应</button>
          </div>
        </div>
        <div class="timeline-scroll" id="tlScroll">
          <div class="timeline-inner" id="tlInner">
            <div class="timeline-ruler" id="tlRuler"></div>
            <div class="timeline-track" id="tlTrack">
              <div class="timeline-clips" id="tlClips"></div>
              <div class="timeline-playhead" id="tlPlayhead"></div>
            </div>
          </div>
        </div>
        <div class="timeline-inspector" id="tlInspector"></div>
      </div>
      <input type="file" id="lyricsModalFile" accept=".lrc,.srt,.txt" hidden />
    </div>`,
    footer: [
      { label: '取消', className: 'ghost', onClick: () => false },
      {
        label: '保存歌词',
        className: 'primary',
        keepOpen: true,
        onClick: async () => {
          const value = $('#lyricsEditor')?.value || '';
          try {
            const data = await api(`/api/songs/${encodeURIComponent(song.id)}/lyrics`, {
              method: 'POST', body: { text: value },
            });
            replaceSong(data.song);
            showToast(value.trim() ? '歌词已保存' : '已清空歌词', 'ok');
            return true;
          } catch (err) { showError('保存歌词失败', err.message); return false; }
        },
      },
    ],
    onMount: (dialog) => mountLyricsTimeline(dialog, song, text),
  });
}

function mountLyricsTimeline(dialog, song, initialText) {
  const textarea = $('#lyricsEditor', dialog);
  const scroll = $('#tlScroll', dialog);
  const inner = $('#tlInner', dialog);
  const ruler = $('#tlRuler', dialog);
  const clipsBox = $('#tlClips', dialog);
  const playhead = $('#tlPlayhead', dialog);
  const inspector = $('#tlInspector', dialog);
  const meta = $('#timelineMeta', dialog);
  const zoomLabel = $('#tlZoomLabel', dialog);
  const timeLabel = $('#tlTime', dialog);
  if (!textarea || !scroll || !inner || !ruler || !clipsBox || !playhead || !inspector) return;

  const PAD = 12;
  const duration0 = Math.max(Number(song.duration) || 0, 10);
  const state = {
    lines: parseTimelineLyrics(initialText, duration0),
    duration: duration0,
    pps: 16,
    fit: 16,
    selectedUid: null,
    parseTimer: null,
    drag: null,
  };
  if (!state.lines.length && song.lyricsData?.lines?.length) {
    state.lines = finalizeTimeline(song.lyricsData.lines.map((line) => ({ ...line })), state.duration);
  }
  const selectedLine = () => state.lines.find((line) => line.uid === state.selectedUid) || null;

  function refreshDuration() {
    const last = state.lines.reduce((max, line) => Math.max(max, Number(line.end) || 0), 0);
    state.duration = Math.max(duration0, last + 0.5, 10);
  }
  function fitPps() {
    return Math.max(6, (scroll.clientWidth - PAD * 2) / Math.max(1, state.duration));
  }
  function resetZoom() {
    state.fit = fitPps();
    state.pps = state.fit;
  }
  function syncTextarea() {
    textarea.value = linesToLrc(state.lines);
  }
  function commit() {
    state.lines = finalizeTimeline(state.lines, state.duration);
    refreshDuration();
    syncTextarea();
    render();
  }
  function renderRuler() {
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300];
    const step = steps.find((value) => value * state.pps >= 48) || 300;
    let html = '';
    for (let t = 0; t <= state.duration + step; t += step) {
      const left = PAD + t * state.pps;
      html += `<div class="tl-tick" style="left:${left}px"><i></i><span>${fmtTime(t)}</span></div>`;
    }
    ruler.innerHTML = html;
  }
  function renderInspector() {
    const line = selectedLine();
    if (!line) {
      inspector.innerHTML = '<span class="timeline-hint">点选一句歌词编辑时间，或直接拖动歌词块移动。轨道上的红线是播放头。</span>';
      return;
    }
    inspector.innerHTML = `
      <div class="tl-inspector-grid">
        <label class="field"><span>开始</span><input type="number" min="0" step="0.1" id="tlStart" value="${line.start.toFixed(1)}" /></label>
        <label class="field"><span>结束</span><input type="number" min="0" step="0.1" id="tlEnd" value="${line.end.toFixed(1)}" /></label>
        <label class="field tl-text-field"><span>歌词</span><input type="text" id="tlText" value="${esc(line.text)}" /></label>
        <label class="field tl-trans-field"><span>翻译</span><input type="text" id="tlTrans" value="${esc(line.translation)}" placeholder="可选" /></label>
        <button type="button" class="btn small danger-ghost" id="tlDeleteBtn">删除</button>
      </div>`;
  }
  function updatePlayhead() {
    const t = Math.max(0, Math.min(state.duration, Number(audio.currentTime) || 0));
    playhead.style.left = `${PAD + t * state.pps}px`;
    if (timeLabel) timeLabel.textContent = fmtTime(t);
  }
  function render() {
    refreshDuration();
    inner.style.width = `${PAD * 2 + state.duration * state.pps}px`;
    clipsBox.innerHTML = state.lines.map((line) => {
      const width = Math.max(26, (line.end - line.start) * state.pps);
      const selected = line.uid === state.selectedUid;
      return `<div class="timeline-clip${selected ? ' selected' : ''}" data-uid="${line.uid}" style="left:${PAD + line.start * state.pps}px;width:${width}px" title="${esc(line.text)}">
        <span class="tl-clip-time">${fmtTime(line.start)}</span>
        <span class="tl-clip-text">${esc(line.text || '（空）')}</span>
      </div>`;
    }).join('');
    meta.textContent = `${state.lines.length} 句`;
    if (zoomLabel) zoomLabel.textContent = `${Math.round((state.pps / Math.max(1, state.fit)) * 100)}%`;
    renderRuler();
    renderInspector();
    updatePlayhead();
  }

  function selectLine(uid) {
    state.selectedUid = uid;
    render();
  }

  $('#lyricsAddLineBtn', dialog)?.addEventListener('click', () => {
    const base = selectedLine()?.end ?? state.lines.reduce((max, line) => Math.max(max, line.end), 0) ?? 2;
    const start = Math.max(0, Math.min(Number(base) || 0, state.duration - 0.5));
    const line = { uid: nextTimelineUid(), start, end: Math.min(state.duration, start + 3), text: '新歌词', translation: '' };
    if (line.end <= line.start) line.end = line.start + 2;
    state.lines.push(line);
    state.selectedUid = line.uid;
    commit();
    setTimeout(() => $('#tlText', dialog)?.focus(), 20);
  });

  clipsBox.addEventListener('click', (event) => {
    const clip = event.target.closest('.timeline-clip');
    if (!clip) return;
    selectLine(clip.dataset.uid);
  });

  clipsBox.addEventListener('pointerdown', (event) => {
    const clip = event.target.closest('.timeline-clip');
    if (!clip) return;
    const line = state.lines.find((item) => item.uid === clip.dataset.uid);
    if (!line) return;
    event.preventDefault();
    state.selectedUid = line.uid;
    render();
    state.drag = {
      uid: line.uid, startX: event.clientX, oldStart: line.start, oldEnd: line.end,
    };
    const onMove = (moveEvent) => {
      if (!state.drag) return;
      const delta = (moveEvent.clientX - state.drag.startX) / state.pps;
      const length = state.drag.oldEnd - state.drag.oldStart;
      let start = Math.max(0, state.drag.oldStart + delta);
      start = Math.round(start * 10) / 10;
      if (start + length > state.duration) start = Math.max(0, state.duration - length);
      line.start = start;
      line.end = start + length;
      const el = clipsBox.querySelector(`[data-uid="${line.uid}"]`);
      if (el) {
        el.style.left = `${PAD + line.start * state.pps}px`;
        el.style.width = `${Math.max(26, length * state.pps)}px`;
      }
      const startInput = $('#tlStart', dialog);
      const endInput = $('#tlEnd', dialog);
      if (startInput) startInput.value = line.start.toFixed(1);
      if (endInput) endInput.value = line.end.toFixed(1);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!state.drag) return;
      state.drag = null;
      commit();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  });

  scroll.addEventListener('click', (event) => {
    if (event.target.closest('.timeline-clip')) return;
    const rect = scroll.getBoundingClientRect();
    const x = event.clientX - rect.left + scroll.scrollLeft - PAD;
    audio.currentTime = Math.max(0, Math.min(state.duration, x / state.pps));
    syncTransport();
    updatePlayhead();
  });

  inspector.addEventListener('change', (event) => {
    const line = selectedLine();
    if (!line) return;
    const target = event.target;
    if (target.id === 'tlStart') line.start = Math.max(0, num(target.value));
    else if (target.id === 'tlEnd') line.end = Math.max(0, num(target.value));
    else if (target.id === 'tlText') line.text = target.value;
    else if (target.id === 'tlTrans') line.translation = target.value;
    else if (target.id === 'tlDeleteBtn') return;
    if (line.end <= line.start) line.end = line.start + 0.5;
    commit();
  });

  inspector.addEventListener('click', (event) => {
    if (event.target.id !== 'tlDeleteBtn') return;
    const line = selectedLine();
    if (!line) return;
    state.lines = state.lines.filter((item) => item.uid !== line.uid);
    state.selectedUid = null;
    commit();
  });

  $('#tlZoomIn', dialog)?.addEventListener('click', () => {
    state.pps = Math.min(state.fit * 8, state.pps * 1.5);
    render();
  });
  $('#tlZoomOut', dialog)?.addEventListener('click', () => {
    state.pps = Math.max(state.fit * 0.4, state.pps / 1.5);
    render();
  });
  $('#tlFitBtn', dialog)?.addEventListener('click', () => {
    state.pps = fitPps();
    render();
  });

  const fileInput = $('#lyricsModalFile', dialog);
  $('#lyricsModalImportBtn', dialog)?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const text = await readLyricsFileText(file);
      textarea.value = text;
      state.lines = parseTimelineLyrics(text, duration0);
      state.selectedUid = null;
      state.duration = duration0;
      resetZoom();
      render();
      showToast(`已读入歌词文件：${state.lines.length} 句`, 'ok');
    } catch (err) {
      showError('读取歌词文件失败', err.message);
    } finally {
      fileInput.value = '';
    }
  });

  textarea.addEventListener('input', () => {
    clearTimeout(state.parseTimer);
    state.parseTimer = setTimeout(() => {
      state.lines = parseTimelineLyrics(textarea.value, duration0);
      state.selectedUid = null;
      render();
    }, 220);
  });

  resetZoom();
  render();
  timelineView = { updatePlayhead };
}


async function uploadCoverForActive() {
  const song = activeSong();
  if (!song) return;
  els.coverInput.dataset.songId = song.id;
  els.coverInput.value = '';
  els.coverInput.click();
}

async function handleCoverFile() {
  const file = els.coverInput.files?.[0];
  const id = els.coverInput.dataset.songId;
  if (!file || !id) return;
  const fd = new FormData();
  fd.append('cover', file, file.name);
  try {
    showToast('正在更新封面…');
    const data = await api(`/api/songs/${encodeURIComponent(id)}/cover`, { method: 'POST', body: fd });
    replaceSong(data.song);
    showToast('封面已更新', 'ok');
  } catch (err) { showError('封面更新失败', err.message); }
  els.coverInput.value = '';
}

async function matchCover() {
  const song = activeSong();
  if (!song) return;
  try {
    showToast('正在匹配在线封面…');
    const data = await api(`/api/songs/${encodeURIComponent(song.id)}/match-cover`, {
      method: 'POST', body: { online: state.onlineCover },
    });
    replaceSong(data.song);
    showToast(`封面已更新：${data.song.coverSource || '完成'}`, 'ok');
  } catch (err) { showError('封面匹配失败', err.message); }
}

async function importLyricsForActive() {
  const song = activeSong();
  if (!song) {
    showToast('请先在左侧选择一首歌，再导入歌词', 'warn');
    return;
  }
  els.lyricsFileInput.dataset.songId = song.id;
  els.lyricsFileInput.value = '';
  els.lyricsFileInput.click();
}

async function handleLyricsFile() {
  const file = els.lyricsFileInput.files?.[0];
  const id = els.lyricsFileInput.dataset.songId || activeSong()?.id;
  if (!file || !id) return;
  const fd = new FormData();
  fd.append('lyrics', file, file.name);
  try {
    showToast('正在导入歌词…');
    const data = await api(`/api/songs/${encodeURIComponent(id)}/lyrics`, { method: 'POST', body: fd });
    replaceSong(data.song);
    showToast(`歌词已导入：${data.song.lyricsData?.lines?.length || 0} 行`, 'ok');
  } catch (err) { showError('歌词导入失败', err.message); }
  els.lyricsFileInput.value = '';
}

async function deleteActiveSong() {
  const song = activeSong();
  if (!song) return;
  await deleteSongById(song.id);
}

async function deleteSongById(id) {
  const song = state.songs.find((s) => s.id === id);
  if (!song) return false;
  const ok = await confirmModal({
    title: `删除「${song.title}」？`,
    desc: '只会从曲库移除，不会删除你原来的音频文件。',
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return false;
  try {
    await api(`/api/songs/${encodeURIComponent(id)}`, { method: 'DELETE' });
    state.selected.delete(id);
    if (state.activeId === id) state.activeId = null;
    await refreshData();
    showToast('已从曲库删除', 'ok');
    return true;
  } catch (err) {
    showError('删除失败', err.message);
    return false;
  }
}

async function deleteSelection() {
  const ids = [...state.selected];
  if (!ids.length) return;
  const ok = await confirmModal({
    title: `删除选中的 ${ids.length} 首歌？`,
    desc: '只会从曲库移除，不会删除你原来的音频文件。',
    confirmText: `删除 ${ids.length} 首`,
    danger: true,
  });
  if (!ok) return;
  try {
    const data = await api('/api/songs/delete', { method: 'POST', body: { ids } });
    ids.forEach((id) => state.selected.delete(id));
    if (ids.includes(state.activeId)) state.activeId = null;
    await refreshData();
    showToast(`已从曲库删除 ${data.removed || ids.length} 首`, 'ok');
  } catch (err) {
    showError('批量删除失败', err.message);
  }
}

async function matchInfoForSong(id, { silent = false } = {}) {
  const song = state.songs.find((s) => s.id === id);
  if (!song) return false;
  try {
    if (!silent) showToast(`正在匹配「${song.title}」…`);
    const data = await api(`/api/songs/${encodeURIComponent(id)}/match-info`, {
      method: 'POST',
      body: {},
    });
    if (data.matched && data.song) {
      replaceSong(data.song);
      if (!silent) {
        showToast(`已匹配：${data.match.title || data.song.title} · ${data.match.artist || data.song.artist}`, 'ok');
      }
      return true;
    }
    if (!silent) showToast(data.reason || '没有找到匹配信息', 'warn');
    return false;
  } catch (err) {
    if (!silent) showError('匹配失败', err.message);
    return false;
  }
}

async function matchActiveInfo() {
  const song = activeSong();
  if (!song) {
    showToast('请先在左侧选择一首歌', 'warn');
    return;
  }
  await matchInfoForSong(song.id);
}

async function matchSelection() {
  const ids = [...state.selected];
  if (!ids.length) return;
  const ok = await confirmModal({
    title: `为选中的 ${ids.length} 首歌匹配信息？`,
    desc: '会依次从 iTunes 查询标题、艺人和专辑。当前为自动生成的封面会更新，本地/内嵌封面不会覆盖。',
    confirmText: '开始匹配',
  });
  if (!ok) return;
  let matched = 0;
  for (let i = 0; i < ids.length; i += 1) {
    showToast(`正在匹配 ${i + 1}/${ids.length}…`);
    if (await matchInfoForSong(ids[i], { silent: true })) matched += 1;
  }
  renderLibrary();
  syncSelection();
  showToast(`匹配完成：成功 ${matched} 首${matched < ids.length ? `，未匹配 ${ids.length - matched} 首` : ''}`, matched ? 'ok' : 'warn');
}

/* ------------------------------------------------------------------ */
/* import                                                             */
/* ------------------------------------------------------------------ */
async function importFiles(fileList) {
  const files = [...fileList].filter((f) => f && f.size >= 0);
  if (!files.length) return;
  const fd = new FormData();
  files.forEach((file) => fd.append('files', file, file.name));
  fd.append('onlineCover', state.onlineCover ? '1' : '0');
  try {
    showToast(`正在导入 ${files.length} 个文件…`);
    const data = await api('/api/import', { method: 'POST', body: fd });
    if (!data.imported) { showToast('没有识别到新的歌曲', 'error'); return; }
    data.songs.forEach((s) => state.selected.add(s.id));
    await refreshData();
    if (data.songs[0]) setActive(data.songs[0].id, { force: true });
    showToast(`导入完成：${data.imported} 首`, 'ok');
  } catch (err) { showError('导入失败', err.message); }
  els.fileInput.value = '';
}

async function importFolder() {
  let timer = null;
  try {
    showToast('请选择音乐文件夹…');
    const picked = await api('/api/pick-folder', { method: 'POST' });
    if (!picked.path) { showToast('已取消'); return; }
    const before = state.songs.length;
    let lastAdded = 0;
    state.importing = '正在扫描文件夹…';
    updateStats();
    showToast(`正在扫描：${picked.path}`, 'info', 5000);
    // The server saves each imported song as soon as it is ready. Poll while the
    // import request is still running so new rows appear in the library live.
    timer = setInterval(async () => {
      try {
        await refreshData();
        const added = Math.max(0, state.songs.length - before);
        if (added !== lastAdded) {
          lastAdded = added;
          state.importing = `正在扫描…已导入 ${added} 首`;
          updateStats();
        }
      } catch { /* transient during import */ }
    }, 650);
    const data = await api('/api/import-folder', {
      method: 'POST', body: { path: picked.path, onlineCover: state.onlineCover },
    });
    data.songs.forEach((s) => state.selected.add(s.id));
    await refreshData();
    if (data.songs[0]) setActive(data.songs[0].id, { force: true });
    showToast(`扫描完成：新增 ${data.imported} 首`, 'ok');
  } catch (err) { showError('扫描文件夹失败', err.message); }
  finally {
    if (timer) clearInterval(timer);
    state.importing = '';
    updateStats();
  }
}

async function importDemo() {
  try {
    showToast('正在导入示例…');
    const data = await api('/api/demo', { method: 'POST' });
    data.songs.forEach((s) => state.selected.add(s.id));
    await refreshData();
    if (data.songs[0]) setActive(data.songs[0].id, { force: true });
    showToast(data.imported ? `已导入示例：${data.songs[0]?.title || ''}` : '示例已经在曲库里了', 'ok');
  } catch (err) { showError('示例导入失败', err.message); }
}

/* ------------------------------------------------------------------ */
/* templates + settings                                               */
/* ------------------------------------------------------------------ */
function loadTemplate(id, { quiet = false } = {}) {
  const template = state.templates.find((t) => t.id === id);
  if (!template) return;
  state.templateId = template.id;
  state.templateName = template.name || '未命名模板';
  state.settings = clone(template.settings);
  state.dirty = false;
  updateEncoderStatus();
  updateTemplateLabel();
  syncSettingsControls();
  renderPresets();
  renderTemplateMenu();
  resizeCanvas();
  syncSelection();
  if (!quiet) showToast(`已套用模板：${state.templateName}`);
}

function updateTemplateLabel() {
  els.templateName.textContent = `${state.templateName}${state.dirty ? ' · 已修改' : ''}`;
}

function renderPresets() {
  const presets = state.templates.filter((t) => t.builtin);
  els.presetGrid.innerHTML = presets.map((t) => {
    const active = t.id === state.templateId;
    const s = t.settings || {};
    const a = safeColor(s.lyrics?.activeColor, '#ff7a9a');
    const b = safeColor(s.visualizer?.color, '#9b7bff');
    const bg = safeColor(s.background?.color, '#171021');
    const swatch = `background: radial-gradient(circle at 72% 22%, ${cssColor(b, '66')}, transparent 58%), linear-gradient(135deg, ${cssColor(bg, 'ff')}, ${cssColor(a, '77')})`;
    return `<button class="preset-tile ${active ? 'active' : ''}" data-template="${esc(t.id)}" title="${esc(t.description || '')}">
      <span class="preset-swatch" style="${swatch}"></span>
      <span>${esc(t.name)}</span>
    </button>`;
  }).join('');
  $$('.preset-tile', els.presetGrid).forEach((tile) => {
    tile.addEventListener('click', () => loadTemplate(tile.dataset.template));
  });
}

function renderTemplateMenu() {
  const builtin = state.templates.filter((t) => t.builtin);
  const custom = state.templates.filter((t) => !t.builtin);
  const item = (t) => `<button class="template-item ${t.id === state.templateId ? 'active' : ''}" data-template="${esc(t.id)}">
    <strong>${esc(t.name)}</strong><span>${esc(t.description || '')}</span>
  </button>`;
  const customHtml = custom.length
    ? `${builtin.length ? '<div class="template-sep"></div>' : ''}${custom.map((t) => `
      <div style="display:flex;align-items:center;gap:4px;">
        <button class="template-item ${t.id === state.templateId ? 'active' : ''}" data-template="${esc(t.id)}" style="flex:1;">
          <strong>${esc(t.name)} · 我的</strong><span>${esc(t.description || '自定义模板')}</span>
        </button>
        <button class="mini-btn" data-delete-template="${esc(t.id)}" title="删除模板" style="flex:0 0 auto;">×</button>
      </div>`).join('')}`
    : '';
  els.templateMenu.innerHTML = `${builtin.map(item).join('')}${customHtml}`;
  $$('[data-template]', els.templateMenu).forEach((btn) => {
    btn.addEventListener('click', () => { loadTemplate(btn.dataset.template); els.templateMenu.hidden = true; });
  });
  updateEncoderStatus();
  $$('[data-delete-template]', els.templateMenu).forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.deleteTemplate;
      const t = state.templates.find((x) => x.id === id);
      const ok = await confirmModal({ title: `删除模板「${t?.name || ''}」？`, desc: '删除后无法恢复。', confirmText: '删除', danger: true });
      if (!ok) return;
      try {
        const data = await api(`/api/templates/${encodeURIComponent(id)}`, { method: 'DELETE' });
        state.templates = data.templates;
        if (state.templateId === id) loadTemplate('preset-aurora');
        else { renderTemplateMenu(); renderPresets(); }
        showToast('模板已删除', 'ok');
      } catch (err) { showError('删除模板失败', err.message); }
    });
  });
}

function bindSettings() {
  const inputs = $$('[data-setting]');
  inputs.forEach((input) => {
    const path = input.dataset.setting;
    const scale = Number(input.dataset.scale) || 0;
    if (input.type === 'range') {
      input.addEventListener('input', () => {
        const value = scale ? num(input.value) * scale : num(input.value);
        setPath(state.settings, path, value);
        updateRangeDisplay(input, value, path);
        afterSettingChange(path);
      });
    } else if (input.type === 'checkbox') {
      input.addEventListener('change', () => {
        setPath(state.settings, path, input.checked);
        afterSettingChange(path);
      });
    } else if (input.type === 'color') {
      input.addEventListener('input', () => {
        setPath(state.settings, path, input.value);
        afterSettingChange(path);
      });
    } else {
      input.addEventListener('input', () => {
        const value = input.type === 'number' ? num(input.value) : input.value;
        setPath(state.settings, path, value);
        afterSettingChange(path);
      });
    }
  });
}

function afterSettingChange(path) {
  state.dirty = true;
  updateTemplateLabel();
  if (path === 'output.encoder') updateEncoderStatus();
  if (path === 'output.width' || path === 'output.height') {
    updateResolutionControls();
    resizeCanvas();
  }
  if (path === 'lyrics.font' || path === 'lyrics.size') {
    // canvas uses settings directly on the next frame
  }
  renderPresets();
}

function syncSettingsControls() {
  if (!state.settings) return;
  $$('[data-setting]').forEach((input) => {
    const path = input.dataset.setting;
    const scale = Number(input.dataset.scale) || 0;
    const value = getPath(state.settings, path);
    if (value === undefined) return;
    if (input.type === 'checkbox') input.checked = Boolean(value);
    else if (input.type === 'color') input.value = safeColor(value, '#ffffff');
    else if (input.type === 'range') {
      input.value = String(scale ? Math.round(num(value) / scale) : value);
      updateRangeDisplay(input, value, path);
    } else {
      input.value = String(value);
    }
  });
  updateResolutionControls();
  renderPresets();
  updateTemplateLabel();
}

function updateRangeDisplay(input, value, path) {
  const label = input.closest('.range-field')?.querySelector('[data-value]');
  if (label) {
    const scale = Number(input.dataset.scale) || 0;
    if (scale) label.textContent = `${Math.round(num(value) * 100)}%`;
    else label.textContent = fmtNumber(num(value));
  }
  const min = num(input.min, 0);
  const max = num(input.max, 100);
  const pct = max > min ? ((num(input.value) - min) / (max - min)) * 100 : 0;
  input.style.setProperty('--fill', `${clamp(pct, 0, 100)}%`);
}

function updateResolutionControls() {
  if (!state.settings) return;
  const w = num(state.settings.output.width, 1920);
  const h = num(state.settings.output.height, 1080);
  const match = [`${w}x${h}`, `${w}x${h}`].find((v) => [...els.resolutionSelect.options].some((o) => o.value === v));
  if (match && match !== 'custom') els.resolutionSelect.value = match;
  else els.resolutionSelect.value = 'custom';
  els.customSizeRow.hidden = els.resolutionSelect.value !== 'custom';
  $$('button', els.ratioGroup).forEach((b) => {
    const bw = num(b.dataset.w);
    const bh = num(b.dataset.h);
    b.classList.toggle('active', Math.abs(w / h - bw / bh) < 0.002);
  });
}

async function saveTemplate() {
  if (!state.settings) return;
  const name = await promptModal({
    title: '保存为新模板',
    desc: '当前所有样式设置都会保存，下次可以一键套用。',
    label: '模板名称',
    value: `${state.templateName.replace(/ · 已修改$/, '')} · 我的`,
    placeholder: '例如：午夜电台',
    confirmText: '保存',
  });
  if (!name) return;
  try {
    const data = await api('/api/templates', {
      method: 'POST',
      body: { template: { name, settings: state.settings } },
    });
    state.templates = data.templates;
    state.templateId = data.template.id;
    state.templateName = data.template.name;
    state.dirty = false;
    updateTemplateLabel();
    renderPresets();
    renderTemplateMenu();
    showToast(`模板已保存：${name}`, 'ok');
  } catch (err) { showError('保存模板失败', err.message); }
}

/* ------------------------------------------------------------------ */
/* canvas rendering                                                   */
/* ------------------------------------------------------------------ */
function resizeCanvas() {
  if (!state.settings) return;
  const ow = num(state.settings.output.width, 1920);
  const oh = num(state.settings.output.height, 1080);
  const maxW = 1280;
  const k = Math.min(1, maxW / ow, 900 / oh);
  const w = Math.max(2, Math.round(ow * k));
  const h = Math.max(2, Math.round(oh * k));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

function computeLayout(s, W, H, hasTranslation = false) {
  const portrait = H > W * 1.05;
  const player = s.layout === 'player' && W > H * 1.05;
  const playerFallback = s.layout === 'player' && !player;
  const split = s.layout === 'split' && W > H * 1.05;
  const coverVisible = s.cover.show !== false;
  const scale = Math.min(W, H) / 1080;
  const coverSize = player ? Math.round(H * 0.58) : split ? Math.round(H * 0.54) : Math.round(Math.min(W, H) * (num(s.cover.size, 0.52)));
  const coverX = player
    ? Math.round(W * 0.055)
    : split
      ? Math.round(W * 0.09)
      : Math.round((W - coverSize) / 2 + num(s.cover.x, 0) * W);
  let coverY = player
    ? Math.round(H * 0.1)
    : split
      ? Math.round((H - coverSize) / 2)
      : Math.round(H * num(s.cover.y, 0.12));
  const titleSize = Math.max(12, Math.round(num(s.title.size, 78) * scale));
  const artistSize = Math.max(10, Math.round(num(s.artist.size, 32) * scale));
  const lyricSize = Math.max(12, Math.round(num(s.lyrics.size, 56) * scale));
  const transOn = s.lyrics.translation !== false && hasTranslation;
  const transSize = Math.max(10, Math.round(lyricSize * num(s.lyrics.translationSize, 30) / 56));
  const transGap = transOn ? Math.round(transSize * 1.7) : 0;
  let titleY; let artistY; let titleLeft; let titleRight; let titleAlign;
  let lyricLeft; let lyricRight; let lyricBottom; let lyricAlign;
  if (player) {
    titleY = coverY + coverSize + Math.round(H * 0.055);
    artistY = titleY + Math.round(titleSize * 1.12) + Math.max(2, Math.round(8 * scale));
    titleLeft = coverX;
    titleRight = Math.max(0, W - (coverX + coverSize));
    titleAlign = 'left';
    lyricLeft = Math.round(W * 0.55);
    lyricRight = Math.round(W * 0.045);
    lyricBottom = Math.round(H * 0.5);
    lyricAlign = 'left';
  } else if (split) {
    titleY = Math.round(H * 0.3);
    artistY = Math.round(H * 0.4);
    titleLeft = Math.round(W * 0.56);
    titleRight = Math.round(W * 0.06);
    titleAlign = 'left';
    lyricLeft = Math.round(W * 0.56);
    lyricRight = Math.round(W * 0.06);
    lyricBottom = Math.round(H * 0.88);
    lyricAlign = 'left';
  } else {
    const lyricWidth = Math.round(W * (playerFallback ? 0.82 : num(s.lyrics.width, 0.78)));
    lyricLeft = Math.round((W - lyricWidth) / 2);
    lyricRight = lyricLeft;
    lyricBottom = Math.round(H * (playerFallback ? 0.84 : num(s.lyrics.y, 0.86)));
    lyricAlign = playerFallback ? 'center' : (s.lyrics.align || 'center');
    const lyricTop = s.lyrics.show
      ? Math.max(0, lyricBottom - Math.round(lyricSize * 3.2))
      : Math.round(H * 0.9);
    const anchor = coverVisible ? coverY + coverSize : Math.round(H * 0.12);
    const blockGap = Math.max(2, Math.round(6 * scale));
    const blockHeight = Math.round(titleSize * 1.1) + blockGap + artistSize;
    const edgeGap = Math.max(4, Math.round(8 * scale));
    let areaTop = anchor + Math.max(4, Math.round(H * 0.014));
    let areaBottom = Math.max(areaTop, lyricTop - edgeGap);
    if (coverVisible && areaBottom - areaTop < blockHeight) {
      const deficit = blockHeight - (areaBottom - areaTop);
      const nextCoverY = Math.max(0, coverY - deficit);
      if (nextCoverY < coverY) {
        coverY = nextCoverY;
        areaTop = coverY + coverSize + Math.max(4, Math.round(H * 0.014));
        areaBottom = Math.max(areaTop, lyricTop - edgeGap);
      }
    }
    if (s.title.autoY) {
      const slack = Math.max(0, areaBottom - areaTop - blockHeight);
      titleY = s.artist.autoY
        ? Math.round(areaTop + slack * 0.32)
        : Math.min(Math.round(H * 0.88), areaTop);
    } else {
      titleY = Math.round(H * num(s.title.y, 0.7));
    }
    if (s.artist.autoY) {
      artistY = s.title.autoY
        ? titleY + Math.round(titleSize * 1.1) + blockGap
        : Math.min(Math.round(H * 0.94), titleY + Math.round(titleSize * 1.1) + blockGap);
    } else {
      artistY = Math.round(H * num(s.artist.y, 0.78));
    }
    titleAlign = playerFallback ? 'center' : (s.title.align || 'center');
    titleLeft = Math.round(W * 0.08);
    titleRight = Math.round(W * 0.08);
    if (playerFallback) {
      titleY = Math.round(coverY + coverSize + H * 0.035);
      artistY = titleY + Math.round(titleSize * 1.1) + blockGap;
    }
  }
  const visHeight = Math.max(12, Math.round(H * num(s.visualizer.height, 0.06)));
  const visBottom = Math.round(H * num(s.visualizer.y, 0.995));
  const visTop = Math.max(0, Math.min(H - visHeight, visBottom - visHeight));
  return {
    W, H, scale, portrait, split, player, coverVisible, coverSize, coverX, coverY,
    playerX: lyricLeft,
    playerWidth: Math.max(0, W - lyricLeft - lyricRight),
    playerCenterY: Math.round(H * 0.5),
    playerRows: 7,
    playerRowHeight: Math.max(24, Math.round(lyricSize * 2.8)),
    coverRadius: Math.max(0, Math.round(num(s.cover.radius, 30) * scale)),
    titleSize, titleY, titleLeft, titleRight, titleAlign,
    artistSize, artistY,
    lyricSize, lyricLeft, lyricRight, lyricBottom, lyricAlign,
    lyricReserve: Math.round(lyricSize * 3.2),
    visHeight, visTop,
    progressHeight: Math.max(1, Math.round(num(s.progress.height, 4) * scale)),
  };
}

function getCoverImage(url) {
  if (!url) return null;
  if (state.coverCache.has(url)) {
    const cached = state.coverCache.get(url);
    return cached?.complete && cached.naturalWidth ? cached : null;
  }
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  state.coverCache.set(url, img);
  return img.complete && img.naturalWidth ? img : null;
}

function drawImageCover(img, x, y, w, h) {
  const ratio = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * ratio;
  const dh = img.naturalHeight * ratio;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function roundRectPath(x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawBackground(s, layout, song, img) {
  const { W, H } = layout;
  ctx.save();
  const mode = s.background.mode || 'blur';
  if (mode === 'solid') {
    ctx.fillStyle = safeColor(s.background.color, '#171021');
    ctx.fillRect(0, 0, W, H);
  } else if (img) {
    ctx.fillStyle = '#0b0b10';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    if (mode === 'blur') ctx.filter = `blur(${Math.max(0, num(s.background.blur, 36)) * layout.scale * 2}px) saturate(${num(s.background.saturation, 1.15)})`;
    drawImageCover(img, -W * 0.04, -H * 0.04, W * 1.08, H * 1.08);
    ctx.restore();
    const dim = clamp(num(s.background.dim, 0.2), 0, 0.95);
    if (mode === 'blur') {
      ctx.fillStyle = `rgba(4, 3, 8, ${dim})`;
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.fillStyle = `rgba(0, 0, 0, ${dim * 0.55})`;
      ctx.fillRect(0, 0, W, H);
    }
  } else {
    const a = safeColor(s.visualizer?.color, '#9b7bff');
    const b = safeColor(s.lyrics?.activeColor, '#ff7a9a');
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#0b0a12');
    grad.addColorStop(0.55, safeColor(s.background.color, '#1b1229'));
    grad.addColorStop(1, hexToRgba(b, 0.22));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W * 0.78, H * 0.16, 10, W * 0.78, H * 0.16, Math.max(W, H) * 0.55);
    glow.addColorStop(0, hexToRgba(a, 0.2));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  }
  const depth = ctx.createLinearGradient(0, 0, 0, H);
  depth.addColorStop(0, 'rgba(0,0,0,0.10)');
  depth.addColorStop(0.55, 'rgba(0,0,0,0)');
  depth.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = depth;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

function drawCover(s, layout, img, t) {
  if (!layout.coverVisible) return;
  const { W, H } = layout;
  let { coverX: x, coverY: y, coverSize: size } = layout;
  const motion = s.cover.motion || 'none';
  let translateY = 0;
  if (motion === 'float') translateY = Math.sin(t * 0.9) * size * 0.012;
  const cx = x + size / 2;
  const cy = y + size / 2;
  ctx.save();
  if (motion === 'zoom') {
    const z = 1 + Math.sin(t * 0.32) * 0.025;
    ctx.translate(cx, cy);
    ctx.scale(z, z);
    ctx.translate(-cx, -cy);
  }
  if (motion === 'vinyl') {
    const discR = size * 0.56;
    const disc = ctx.createRadialGradient(cx, cy, discR * 0.06, cx, cy, discR);
    disc.addColorStop(0, '#26232d');
    disc.addColorStop(0.55, '#0f0e14');
    disc.addColorStop(0.82, '#1d1a24');
    disc.addColorStop(1, '#08070b');
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(cx, cy, discR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    for (let r = discR * 0.3; r < discR; r += discR * 0.055) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(0.5, size * 0.002);
      ctx.stroke();
    }
    const coverR = discR * 0.62;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(t * 0.55);
    const coverGrad = img ? null : ctx.createLinearGradient(-coverR, -coverR, coverR, coverR);
    if (img) {
      ctx.beginPath(); ctx.arc(0, 0, coverR, 0, Math.PI * 2); ctx.clip();
      drawImageCover(img, -coverR, -coverR, coverR * 2, coverR * 2);
    } else {
      coverGrad.addColorStop(0, '#4f3b87'); coverGrad.addColorStop(1, '#1b1029');
      ctx.fillStyle = coverGrad;
      ctx.beginPath(); ctx.arc(0, 0, coverR, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, coverR * 0.13, 0, Math.PI * 2);
    ctx.fillStyle = '#0a090e';
    ctx.fill();
    ctx.restore();
    return;
  }
  y += translateY;
  const radius = s.cover.shape === 'circle' ? size / 2 : s.cover.shape === 'square' ? 0 : layout.coverRadius;
  const shadow = clamp(num(s.cover.shadow, 0.35), 0, 1);
  if (shadow > 0) {
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${0.55 * shadow})`;
    ctx.shadowBlur = size * 0.24;
    ctx.shadowOffsetY = size * 0.055;
    ctx.fillStyle = 'rgba(0,0,0,0.9)';
    if (s.cover.shape === 'circle') {
      ctx.beginPath(); ctx.arc(cx, cy, size / 2, 0, Math.PI * 2); ctx.fill();
    } else {
      roundRectPath(x, y, size, size, radius);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.save();
  if (s.cover.shape === 'circle') {
    ctx.beginPath(); ctx.arc(cx, cy, size / 2, 0, Math.PI * 2); ctx.clip();
  } else {
    roundRectPath(x, y, size, size, radius);
    ctx.clip();
  }
  if (img) {
    drawImageCover(img, x, y, size, size);
  } else {
    const grad = ctx.createLinearGradient(x, y, x + size, y + size);
    grad.addColorStop(0, '#56408e');
    grad.addColorStop(0.5, '#2a1f47');
    grad.addColorStop(1, '#16101f');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let i = 0; i < 7; i += 1) {
      ctx.beginPath();
      ctx.arc(x + size * (0.25 + i * 0.09), y + size * (0.2 + i * 0.08), size * 0.18, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
  ctx.save();
  if (s.cover.shape === 'circle') {
    ctx.beginPath(); ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  } else {
    roundRectPath(x, y, size, size, radius);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = Math.max(0.7, size * 0.003);
  ctx.stroke();
  ctx.restore();
  ctx.restore();
}

function drawTextFitted(text, x, y, maxWidth, size, weight, color, align, shadow = true, letterSpacing = 0) {
  if (!text) return 0;
  let fs = Math.max(10, size);
  ctx.save();
  ctx.textBaseline = 'top';
  ctx.textAlign = align;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${letterSpacing}px`;
  for (let i = 0; i < 20; i += 1) {
    ctx.font = `${weight} ${Math.max(10, Math.round(fs))}px "Microsoft YaHei", "Segoe UI", sans-serif`;
    if (ctx.measureText(text).width <= maxWidth || fs <= 10) break;
    fs *= 0.94;
  }
  if (shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = Math.max(2, size * 0.06);
    ctx.shadowOffsetY = Math.max(1, size * 0.05);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
  return fs;
}

function drawTitles(s, layout, song) {
  const { W, H } = layout;
  const title = s.title.uppercase ? String(song.title || '').toUpperCase() : String(song.title || '未命名');
  const artist = s.artist.uppercase ? String(song.artist || '').toUpperCase() : String(song.artist || '未知艺人');
  const align = layout.titleAlign;
  const maxWidth = layout.split ? W - layout.titleLeft - layout.titleRight : W - layout.titleLeft - layout.titleRight;
  let x = W / 2;
  if (align === 'left') x = layout.split ? layout.titleLeft : layout.titleLeft;
  if (align === 'right') x = W - layout.titleRight;
  if (s.title.show !== false) {
    drawTextFitted(title, x, layout.titleY, maxWidth, layout.titleSize, '600', safeColor(s.title.color, '#ffffff'), align, true);
  }
  if (s.artist.show !== false) {
    drawTextFitted(artist, x, layout.artistY, maxWidth, layout.artistSize, '400', safeColor(s.artist.color, '#d9d9e8'), align, true);
  }
  if (s.overlay?.cornerText !== false) {
    ctx.save();
    ctx.globalAlpha = 0.45;
    drawTextFitted(s.overlay?.cornerText || 'MEOW MOTION', W * 0.035, H * 0.03, W * 0.5, Math.max(9, 11 * layout.scale), '500', '#ffffff', 'left', false, 2);
    ctx.restore();
  }
}

function lyricLines(song) {
  return song?.lyricsData?.lines || [];
}

function currentLyric(song, time) {
  const lines = lyricLines(song);
  const offset = num(state.settings?.lyrics.offset, 0) / 1000;
  let candidate = null;
  for (const line of lines) {
    if (!line.text) continue;
    const start = num(line.start) + offset;
    const end = num(line.end) + offset;
    if (time >= start - 0.02 && time <= end) { candidate = line; break; }
  }
  return candidate;
}

function wrapCanvasText(ctx, text, maxWidth, maxLines = 2) {
  const paragraphs = String(text || '').replace(/\r/g, '').split('\n');
  const lines = [];
  for (const paragraph of paragraphs) {
    const raw = paragraph.trim();
    if (!raw) continue;
    if (ctx.measureText(raw).width <= maxWidth) {
      lines.push(raw);
      continue;
    }
    const tokens = raw.match(/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]|[^\s\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]+|\s+/gu) || [raw];
    let current = '';
    for (const token of tokens) {
      let part = token;
      if (ctx.measureText(part).width > maxWidth) {
        for (const ch of Array.from(part)) {
          if (current && ctx.measureText(current + ch).width > maxWidth) {
            lines.push(current.trimEnd());
            current = ch;
          } else {
            current += ch;
          }
        }
        continue;
      }
      if (current && ctx.measureText(current + part).width > maxWidth) {
        lines.push(current.trimEnd());
        current = part.trimStart();
      } else {
        current += part;
      }
    }
    if (current.trim()) lines.push(current.trimEnd());
  }
  return lines;
}

function drawLyrics(s, layout, song, t) {
  if (s.lyrics.show === false) return;
  if (layout.player) { drawPlayerLyrics(s, layout, song, t); return; }
  const line = currentLyric(song, t);
  if (!line) {
    if (!lyricLines(song).length) {
      const text = '纯音乐 · INSTRUMENTAL';
      drawTextFitted(text, layout.W / 2, layout.lyricBottom - layout.lyricSize * 0.9, layout.W * layout.lyrics.width, layout.lyricSize * 0.55, '400', 'rgba(255,255,255,0.55)', 'center', true);
    }
    return;
  }
  const text = String(line.text || '').trim();
  if (!text) return;
  const align = layout.lyricAlign || 'center';
  const maxWidth = layout.W * num(s.lyrics.width, 0.78);
  const fontMain = s.lyrics.font || 'Microsoft YaHei';
  const fontTrans = s.lyrics.translationFont || fontMain;
  const trans = s.lyrics.translation && line.translation ? String(line.translation).trim() : '';
  const maxBlock = Math.max(24, layout.lyricReserve || layout.lyricSize * 3.2);
  let fs = layout.lyricSize;
  let tfs = Math.max(12, layout.lyricSize * (num(s.lyrics.translationSize, 30) / 56));
  let textRows = [];
  let transRows = [];
  const fitCenter = () => {
    const sources = String(text).split(/\r?\n/).map((row) => row.trim()).filter(Boolean);
    for (let i = 0; i < 20; i += 1) {
      ctx.font = `600 ${Math.max(12, Math.round(fs))}px "${fontMain}", "Microsoft YaHei", "Segoe UI", sans-serif`;
      textRows = [];
      for (const raw of sources) textRows.push(...wrapCanvasText(ctx, raw, maxWidth, 2));
      if (textRows.length <= 2 || fs <= 12) break;
      fs *= 0.94;
    }
    transRows = [];
    if (trans) {
      const tSources = trans.split(/\r?\n/).map((row) => row.trim()).filter(Boolean);
      let size = tfs;
      for (let i = 0; i < 12; i += 1) {
        ctx.font = `400 ${Math.max(10, Math.round(size))}px "${fontTrans}", "Microsoft YaHei", sans-serif`;
        transRows = [];
        for (const raw of tSources) transRows.push(...wrapCanvasText(ctx, raw, maxWidth, 2));
        if (transRows.length <= 1 || size <= 10) break;
        size *= 0.94;
      }
      tfs = size;
    }
    const gap = transRows.length ? fs * 0.12 : 0;
    return textRows.length * fs * 1.24 + (transRows.length ? transRows.length * tfs * 1.24 + gap : 0);
  };
  let blockH = fitCenter();
  for (let guard = 0; guard < 22 && blockH > maxBlock; guard += 1) {
    if (fs > Math.max(12, layout.lyricSize * 0.6)) fs *= 0.94;
    else if (tfs > 9) tfs -= 1;
    else break;
    blockH = fitCenter();
  }
  if (!textRows.length) return;
  const outline = Math.max(0, num(s.lyrics.outline, 3) * layout.scale);
  const gap = transRows.length ? fs * 0.12 : 0;
  const blockTop = layout.lyricBottom - blockH;
  const mainH = textRows.length * fs * 1.24;
  ctx.save();
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.font = `600 ${Math.max(12, Math.round(fs))}px "${fontMain}", "Microsoft YaHei", "Segoe UI", sans-serif`;
  const rows = textRows.map((row, index) => {
    const width = ctx.measureText(row).width;
    let x = (layout.W - width) / 2;
    if (align === 'left') x = layout.lyricLeft;
    if (align === 'right') x = layout.W - layout.lyricRight - width;
    return { text: row, width, x, y: blockTop + (index + 1) * fs * 1.24 };
  });
  for (const row of rows) {
    if (outline > 0) {
      ctx.lineWidth = outline * 2;
      ctx.strokeStyle = 'rgba(0,0,0,0.58)';
      ctx.strokeText(row.text, row.x, row.y);
    }
    ctx.fillStyle = safeColor(s.lyrics.color, '#f4f4fa');
    ctx.fillText(row.text, row.x, row.y);
  }
  const start = num(line.start) + num(s.lyrics.offset, 0) / 1000;
  const end = num(line.end) + num(s.lyrics.offset, 0) / 1000;
  const progress = s.lyrics.karaoke === false ? 0 : clamp((t - start) / Math.max(0.1, end - start), 0, 1);
  if (progress > 0 && s.lyrics.karaoke !== false) {
    const left = Math.min(...rows.map((row) => row.x));
    const right = Math.max(...rows.map((row) => row.x + row.width));
    ctx.save();
    ctx.beginPath();
    ctx.rect(left - 2, blockTop + fs * 0.04, (right - left + 4) * progress, mainH + fs * 0.1);
    ctx.clip();
    ctx.fillStyle = safeColor(s.lyrics.activeColor, '#ff7a9a');
    for (const row of rows) ctx.fillText(row.text, row.x, row.y);
    ctx.restore();
  }
  if (transRows.length) {
    ctx.font = `400 ${Math.max(10, Math.round(tfs))}px "${fontTrans}", "Microsoft YaHei", sans-serif`;
    for (let i = 0; i < transRows.length; i += 1) {
      const row = transRows[i];
      const width = ctx.measureText(row).width;
      let x = (layout.W - width) / 2;
      if (align === 'left') x = layout.lyricLeft;
      if (align === 'right') x = layout.W - layout.lyricRight - width;
      const y = blockTop + mainH + gap + (i + 1) * tfs * 1.24;
      if (outline > 0) {
        ctx.lineWidth = Math.max(1, outline * 1.2);
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.strokeText(row, x, y);
      }
      ctx.fillStyle = safeColor(s.lyrics.translationColor || s.lyrics.color, '#d9d9e8');
      ctx.fillText(row, x, y);
    }
  }
  ctx.restore();
}

function drawPlayerLyrics(s, layout, song, t) {
  const lines = lyricLines(song).filter((line) => String(line.text || '').trim());
  if (!lines.length) {
    drawTextFitted('纯音乐 · INSTRUMENTAL', layout.playerX, layout.playerCenterY, layout.playerWidth, layout.lyricSize * 0.55, '400', 'rgba(255,255,255,0.5)', 'left', true);
    return;
  }
  const offset = num(s.lyrics.offset, 0) / 1000;
  let active = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const start = num(lines[i].start) + offset;
    const end = num(lines[i].end) + offset;
    if (t >= start - 0.02 && t <= end) { active = i; break; }
    if (t > end) active = i;
  }
  if (active < 0) active = 0;
  const half = Math.floor((layout.playerRows || 7) / 2);
  const rowHeight = layout.playerRowHeight;
  const panelX = layout.playerX;
  const maxWidth = layout.playerWidth;
  const line = lines[active];
  const start = num(line.start) + offset;
  const end = num(line.end) + offset;
  const nextStart = active + 1 < lines.length ? num(lines[active + 1].start) + offset : end;
  const activeLive = t >= start - 0.02;
  const spanEnd = Math.max(start + 0.1, nextStart);
  const progress = clamp((t - start) / (spanEnd - start), 0, 1);
  const transSize = Math.max(10, layout.lyricSize * (num(s.lyrics.translationSize, 26) / 48));
  const outline = Math.max(0, num(s.lyrics.outline, 3) * layout.scale);
  const rollDur = 0.34;
  const rollP = clamp((t - start) / rollDur, 0, 1);
  const scrollOffset = t >= start - 0.02 && rollP < 1
    ? (1 - rollP) * rowHeight
    : 0;

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  for (let row = active - half; row <= active + half; row += 1) {
    const item = lines[row];
    if (!item) continue;
    const text = String(item.text || '').replace(/\r?\n/g, ' ').trim();
    if (!text) continue;
    const isActive = row === active;
    const dist = Math.abs(row - active);
    const transText = s.lyrics.translation !== false && item.translation
      ? String(item.translation).replace(/\r?\n/g, ' ').trim()
      : '';
    const fontMain = s.lyrics.font || 'Microsoft YaHei';
    const fontTrans = s.lyrics.translationFont || fontMain;
    const maxBlock = rowHeight - Math.max(8, rowHeight * 0.12);
    let fs = layout.lyricSize;
    let tfs = transSize;
    let wrapped = [];
    let transRows = [];
    const fitRow = () => {
      for (let i = 0; i < 18; i += 1) {
        ctx.font = `${isActive ? '700' : '500'} ${Math.max(12, Math.round(fs))}px "${fontMain}", "Microsoft YaHei", "Segoe UI", sans-serif`;
        wrapped = wrapCanvasText(ctx, text, maxWidth, 2);
        if (wrapped.length <= 2 || fs <= 12) break;
        fs *= 0.94;
      }
      transRows = [];
      if (transText) {
        let size = tfs;
        for (let i = 0; i < 12; i += 1) {
          ctx.font = `400 ${Math.max(10, Math.round(size))}px "${fontTrans}", "Microsoft YaHei", sans-serif`;
          transRows = wrapCanvasText(ctx, transText, maxWidth, 2);
          if (transRows.length <= 1 || size <= 10) break;
          size *= 0.94;
        }
        tfs = size;
      }
      return wrapped.length * fs * 1.24 + transRows.length * tfs * 1.24;
    };
    let blockH = fitRow();
    for (let guard = 0; guard < 22 && blockH > maxBlock; guard += 1) {
      if (fs > Math.max(12, layout.lyricSize * 0.6)) fs *= 0.94;
      else if (tfs > 9) tfs -= 1;
      else break;
      blockH = fitRow();
    }
    if (!wrapped.length) continue;
    const x = panelX;
    const y = Math.round(layout.playerCenterY + (row - active) * rowHeight + scrollOffset);
    const top = y - blockH / 2;
    const mainH = wrapped.length * fs * 1.24;
    const alpha = isActive ? 1 : Math.max(0.12, 0.5 - dist * 0.09);
    ctx.font = `${isActive ? '700' : '500'} ${Math.max(12, Math.round(fs))}px "${fontMain}", "Microsoft YaHei", "Segoe UI", sans-serif`;
    ctx.globalAlpha = alpha;
    for (let i = 0; i < wrapped.length; i += 1) {
      const ly = top + fs * 1.24 * (i + 0.5);
      if (outline > 0) {
        ctx.lineWidth = outline * 2;
        ctx.strokeStyle = 'rgba(0,0,0,1)';
        ctx.strokeText(wrapped[i], x, ly);
      }
      ctx.fillStyle = safeColor(s.lyrics.color, '#eeeaf4');
      ctx.fillText(wrapped[i], x, ly);
    }
    if (isActive && s.lyrics.karaoke !== false && activeLive && progress > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x - 2, top - fs * 0.18, maxWidth * progress + 4, mainH + fs * 0.36);
      ctx.clip();
      ctx.fillStyle = safeColor(s.lyrics.activeColor, '#ff6e9a');
      for (let i = 0; i < wrapped.length; i += 1) ctx.fillText(wrapped[i], x, top + fs * 1.24 * (i + 0.5));
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    if (transRows.length) {
      ctx.font = `400 ${Math.max(10, Math.round(tfs))}px "${fontTrans}", "Microsoft YaHei", sans-serif`;
      ctx.globalAlpha = isActive ? 0.82 : Math.max(0.1, alpha * 0.62);
      for (let i = 0; i < transRows.length; i += 1) {
        const ty = top + mainH + tfs * 1.24 * (i + 0.5);
        if (outline > 0) {
          ctx.lineWidth = Math.max(1, outline * 1.1);
          ctx.strokeStyle = 'rgba(0,0,0,0.4)';
          ctx.strokeText(transRows[i], x, ty);
        }
        ctx.fillStyle = safeColor(s.lyrics.translationColor || s.lyrics.color, '#bdb6cc');
        ctx.fillText(transRows[i], x, ty);
      }
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}

function drawVisualizer(s, layout, t) {
  const type = s.visualizer.type || 'wave';
  if (type === 'none') return;
  const { W } = layout;
  const h = layout.visHeight;
  const top = layout.visTop;
  const color = safeColor(s.visualizer.color, '#ff7a9a');
  const opacity = clamp(num(s.visualizer.opacity, 0.5), 0, 1);
  const playing = state.playing;
  ctx.save();
  if (analyser) {
    if (!freqData || freqData.length !== analyser.frequencyBinCount) freqData = new Uint8Array(analyser.frequencyBinCount);
    if (!timeData || timeData.length !== analyser.fftSize) timeData = new Uint8Array(analyser.fftSize);
    analyser.getByteFrequencyData(freqData);
    analyser.getByteTimeDomainData(timeData);
  }
  if (type === 'bars') {
    const n = 56;
    const gap = W / n * 0.28;
    const barW = W / n - gap;
    for (let i = 0; i < n; i += 1) {
      let value;
      if (playing && freqData) {
        const idx = Math.floor((i / n) ** 1.45 * (freqData.length * 0.7));
        value = freqData[idx] / 255;
      } else {
        value = 0.2 + Math.abs(Math.sin(t * 1.6 + i * 0.36)) * 0.18 + Math.abs(Math.sin(t * 0.7 + i * 0.9)) * 0.1;
      }
      const bh = Math.max(h * 0.04, h * value * 1.05);
      const x = i * (barW + gap);
      const y = top + h - bh;
      const grad = ctx.createLinearGradient(0, y, 0, top + h);
      grad.addColorStop(0, hexToRgba(color, opacity));
      grad.addColorStop(1, hexToRgba(color, opacity * 0.22));
      ctx.fillStyle = grad;
      roundRectPath(x, y, barW, bh, barW / 2);
      ctx.fill();
    }
  } else {
    const n = 128;
    const centerY = top + h / 2;
    const points = [];
    for (let i = 0; i <= n; i += 1) {
      const x = (i / n) * W;
      let v;
      if (playing && timeData) {
        const idx = Math.floor((i / n) * (timeData.length - 1));
        v = (timeData[idx] - 128) / 128;
      } else {
        v = Math.sin((i / n) * 9 + t * 2.1) * 0.4
          + Math.sin((i / n) * 23 - t * 1.35) * 0.22
          + Math.sin((i / n) * 51 + t * 0.9) * 0.1;
      }
      points.push([x, centerY + v * h * 0.44]);
    }
    const drawLine = (lineWidth, alpha) => {
      ctx.beginPath();
      points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.strokeStyle = hexToRgba(color, alpha);
      ctx.lineWidth = lineWidth;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
    };
    drawLine(Math.max(4, h * 0.42), opacity * 0.16);
    drawLine(Math.max(2, h * 0.14), opacity * 0.42);
    drawLine(Math.max(1, h * 0.035), opacity * 0.9);
  }
  ctx.restore();
}

function drawProgress(s, layout, song, t) {
  if (s.progress.show === false) return;
  const { W, H } = layout;
  const height = layout.progressHeight;
  const duration = num(audio.duration) || num(song.duration) || 1;
  const pct = clamp(t / duration, 0, 1);
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(0, H - height, W, height);
  ctx.fillStyle = safeColor(s.progress.color, '#ff7a9a');
  ctx.fillRect(0, H - height, W * pct, height);
  ctx.restore();
}

function drawVignette(s, layout) {
  const amount = clamp(num(s.overlay?.vignette, 0), 0, 1);
  if (amount <= 0) return;
  const { W, H } = layout;
  const grad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.22, W / 2, H / 2, Math.max(W, H) * 0.72);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(0.65, `rgba(0,0,0,${amount * 0.08})`);
  grad.addColorStop(1, `rgba(0,0,0,${amount * 0.55})`);
  ctx.save();
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

let lastCanvasSignature = '';
function drawFrame(ts) {
  requestAnimationFrame(drawFrame);
  const now = performance.now();
  if (now - lastDraw < 32) return;
  lastDraw = now;
  const song = activeSong();
  const s = state.settings;
  if (!song || !s || !canvas.width) return;
  const sig = `${canvas.width}x${canvas.height}:${s.output.width}x${s.output.height}`;
  if (sig !== lastCanvasSignature) lastCanvasSignature = sig;
  const layout = computeLayout(s, canvas.width, canvas.height, Boolean(song.lyricsData?.lines?.some((line) => line.translation)));
  const img = getCoverImage(song.coverUrl);
  const t = num(audio.currentTime) || 0;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawBackground(s, layout, song, img);
  drawCover(s, layout, img, t + 1.7);
  drawTitles(s, layout, song);
  drawLyrics(s, layout, song, t);
  drawVisualizer(s, layout, t);
  drawProgress(s, layout, song, t);
  drawVignette(s, layout);
}

/* ------------------------------------------------------------------ */
/* audio                                                              */
/* ------------------------------------------------------------------ */
function ensureAudioContext() {
  if (audioCtx) {
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return;
  }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  try {
    audioCtx = new Ctx();
    sourceNode = audioCtx.createMediaElementSource(audio);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.82;
    sourceNode.connect(analyser);
    analyser.connect(audioCtx.destination);
    timeData = new Uint8Array(analyser.fftSize);
    freqData = new Uint8Array(analyser.frequencyBinCount);
  } catch (err) {
    console.warn('audio analyser unavailable', err);
  }
}

async function togglePlay() {
  if (!activeSong()) { showToast('先在左侧选一首歌'); return; }
  ensureAudioContext();
  if (audio.paused) {
    try {
      await audio.play();
      state.playing = true;
      setPlayIcon(true);
    } catch (err) {
      showToast(`无法播放：${err.message}`, 'error');
    }
  } else {
    audio.pause();
    state.playing = false;
    setPlayIcon(false);
  }
}

function setPlayIcon(playing) {
  // SVGElement does not implement HTMLElement.hidden, so use both the attribute
  // and an inline display value; this survives stale/overriding stylesheets.
  els.playIcon.toggleAttribute('hidden', playing);
  els.pauseIcon.toggleAttribute('hidden', !playing);
  els.playIcon.style.display = playing ? 'none' : '';
  els.pauseIcon.style.display = playing ? '' : 'none';
  els.playBtn.setAttribute('aria-label', playing ? '暂停' : '播放');
  els.playBtn.setAttribute('aria-pressed', playing ? 'true' : 'false');
  els.previewBadge.classList.toggle('playing', playing);
}

function syncTransport() {
  const duration = num(audio.duration) || num(activeSong()?.duration) || 0;
  const current = num(audio.currentTime) || 0;
  els.totalTime.textContent = fmtDuration(duration);
  els.currentTime.textContent = fmtTime(current);
  const pct = duration ? (current / duration) * 100 : 0;
  els.seekBar.value = String(Math.round(clamp(pct, 0, 100) * 10));
  els.seekBar.style.setProperty('--seek', `${clamp(pct, 0, 100)}%`);
  if (timelineView) timelineView.updatePlayhead();
}

function seekTo(value) {
  const duration = num(audio.duration) || num(activeSong()?.duration) || 0;
  if (!duration) return;
  audio.currentTime = (clamp(num(value), 0, 1000) / 1000) * duration;
  syncTransport();
}

function toggleMute() {
  audio.muted = !audio.muted;
  els.muteBtn.style.color = audio.muted ? 'var(--muted-2)' : '';
  showToast(audio.muted ? '已静音' : '已取消静音');
}

/* ------------------------------------------------------------------ */
/* jobs                                                               */
/* ------------------------------------------------------------------ */
function currentTemplatePayload() {
  return {
    id: state.templateId,
    name: state.templateName.replace(/ · 已修改$/, ''),
    settings: state.settings,
  };
}

function syncExportDir() {
  if (!els.exportDirInput) return;
  els.exportDirInput.value = state.exportDir || '默认：MeowMV\\output';
  els.exportDirInput.title = state.exportDir || '';
}

async function pickExportDir() {
  try {
    const data = await api('/api/pick-folder', { method: 'POST' });
    if (!data.path) return;
    state.exportDir = data.path;
    try { localStorage.setItem('meowmv.exportDir', data.path); } catch {}
    syncExportDir();
    showToast('导出文件夹已设置', 'ok');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function renderPreview() {
  const song = activeSong();
  if (!song) { showToast('先选一首歌'); return; }
  try {
    const data = await api('/api/render', {
      method: 'POST',
      body: { songIds: [song.id], mode: 'preview', template: currentTemplatePayload() },
    });
    const job = data.jobs?.[0];
    if (job) {
      state.previewJobId = job.id;
      showToast(`预览任务已排队：${song.title}`, 'info', 2800);
      await pollJobs();
    }
  } catch (err) { showError('预览生成失败', err.message); }
}

async function exportBatch() {
  const ids = [...state.selected];
  if (!ids.length) { showToast('先勾选要导出的歌曲'); return; }
  try {
    const data = await api('/api/export-batch', {
      method: 'POST',
      body: { songIds: ids, template: currentTemplatePayload(), outputDir: state.exportDir || undefined },
    });
    showToast(`已加入渲染队列：${data.jobs?.length || 0} 首`, 'ok');
    await pollJobs();
  } catch (err) { showError('导出失败', err.message); }
}

async function pollJobs() {
  try {
    const data = await api('/api/jobs?limit=500');
    state.jobs = data.jobs || [];
    state.queuePaused = Boolean(data.paused);
    renderJobs();
    detectJobEvents();
  } catch {
    /* the server may be restarting */
  }
}

function detectJobEvents() {
  for (const job of state.jobs) {
    const previous = state.knownJobs.get(job.id);
    state.knownJobs.set(job.id, job.status);
    if (!previous) continue;
    if (previous === job.status) continue;
    if (job.status === 'done') {
      if (job.id === state.previewJobId) {
        state.previewJobId = null;
        openPreview(job);
      } else if (job.mode === 'export') {
        showToast(`导出完成：${job.fileName || job.songTitle}`, 'ok', 4200);
      }
    } else if (job.status === 'error') {
      if (job.id === state.previewJobId) state.previewJobId = null;
      showToast(`渲染失败：${job.songTitle}`, 'error', 4500);
    }
  }
}

function renderJobs() {
  const scrollTop = els.queueList.scrollTop;
  const jobs = state.jobs.filter((j) => !state.hiddenJobs.has(j.id));
  const active = state.jobs.filter((j) => j.status === 'running' || j.status === 'queued');
  if (els.queuePauseBtn) {
    els.queuePauseBtn.textContent = state.queuePaused ? '继续队列' : '暂停队列';
    els.queuePauseBtn.classList.toggle('is-active', state.queuePaused);
    els.queuePauseBtn.title = state.queuePaused
      ? '继续处理排队的任务；如果当前有任务正在渲染，它会先完成'
      : '暂停启动后续任务；当前正在渲染的任务会先完成';
  }
  if (state.queuePaused) {
    els.queueCount.textContent = `已暂停${active.length ? ` · ${active.length} 个待处理` : ''}`;
  } else {
    els.queueCount.textContent = active.length ? `${active.length} 个进行中` : '空闲';
  }
  els.queueDot.classList.toggle('live', active.length > 0 && !state.queuePaused);
  els.queueDot.classList.toggle('paused', state.queuePaused);
  if (!jobs.length) {
    els.queueList.innerHTML = `<div class="queue-empty"><span>还没有渲染任务。</span><span>选好歌曲后点「批量导出」，任务会在这里排队。</span></div>`;
    return;
  }
  els.queueList.innerHTML = jobs.map((job) => {
    const pct = clamp(num(job.progress), 0, 100);
    const icon = job.status === 'done' ? '✓' : job.status === 'error' ? '!' : job.status === 'canceled' ? '×' : job.status === 'running' ? '▶' : '·';
    let statusText = job.message || job.status;
    if (job.status === 'running') statusText = `${Math.round(pct)}% · ${fmtNumber(job.processed || 0)}s`;
    if (job.status === 'done') {
      statusText = `${job.width}×${job.height} · ${fmtNumber(job.duration || 0)}s`;
      const encText = job.encoder === 'nvenc' ? 'NVENC' : job.encoder === 'qsv' ? 'QSV' : job.encoder ? 'CPU x264' : '';
      if (encText) statusText += ` · ${encText}`;
      if (job.fallbackFrom) statusText += '（已自动回退）';
    }
    if (job.status === 'queued' && state.queuePaused) statusText = '已暂停';
    const actions = [];
    if (job.status === 'queued' || job.status === 'running') actions.push(`<button data-job-action="cancel" data-job="${esc(job.id)}">取消</button>`);
    if (job.status === 'done') {
      actions.push(`<button data-job-action="play" data-job="${esc(job.id)}">播放</button>`);
      actions.push(`<button data-job-action="reveal" data-job="${esc(job.id)}">打开</button>`);
    }
    if (job.status === 'error') actions.push(`<button data-job-action="error" data-job="${esc(job.id)}">详情</button>`);
    return `<div class="job ${esc(job.status)}">
      <div class="job-icon">${icon}</div>
      <div class="job-main">
        <div class="job-title" title="${job.fallbackFrom ? esc(`硬件编码（${job.fallbackFrom === 'nvenc' ? 'NVENC' : 'QSV'}）失败，已自动改用 CPU x264：${job.fallbackReason || ''}`) : ''}">${esc(job.songTitle || '未命名')}<small>${job.mode === 'preview' ? '预览' : '导出'} · ${esc(job.templateName || '')}</small></div>
        <div class="job-progress"><i style="width:${job.status === 'done' ? 100 : pct}%"></i></div>
      </div>
      <div class="job-status">${esc(statusText)}</div>
      <div class="job-actions">${actions.join('')}</div>
    </div>`;
  }).join('');
  els.queueList.scrollTop = scrollTop;
  $$('[data-job-action]', els.queueList).forEach((btn) => {
    btn.addEventListener('click', () => handleJobAction(btn.dataset.jobAction, btn.dataset.job));
  });
}

async function toggleQueuePause() {
  const next = !state.queuePaused;
  try {
    const data = await api(`/api/jobs/${next ? 'pause' : 'resume'}`, { method: 'POST' });
    state.queuePaused = Boolean(data.paused);
    renderJobs();
    showToast(next ? '队列已暂停；当前任务会先完成' : '队列已继续', 'ok');
    if (!next) pollJobs();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleJobAction(action, jobId) {
  const job = state.jobs.find((j) => j.id === jobId);
  if (!job) return;
  if (action === 'cancel') {
    try { await api(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }); await pollJobs(); }
    catch (err) { showToast(err.message, 'error'); }
  } else if (action === 'play') {
    openPreview(job);
  } else if (action === 'reveal') {
    try { await api('/api/reveal', { method: 'POST', body: { path: job.outFile } }); }
    catch (err) { showToast(err.message, 'error'); }
  } else if (action === 'error') {
    showError(`渲染失败 · ${job.songTitle}`, job.error || '未知错误');
  }
}

function openPreview(job) {
  const encText = job.encoder === 'nvenc' ? 'NVIDIA NVENC' : job.encoder === 'qsv' ? 'Intel QSV' : job.encoder ? 'CPU x264' : '';
  const encLine = encText
    ? `${job.fallbackFrom ? `原选 ${job.fallbackFrom === 'nvenc' ? 'NVENC' : 'QSV'} 失败，已自动回退到 ` : ''}${encText}`
    : '';
  openModal({
    title: `预览 · ${job.songTitle}`,
    desc: `${job.mode === 'preview' ? '8 秒预览' : '导出成片'} · ${job.width}×${job.height} · ${job.duration}s`,
    wide: true,
    body: `<div class="modal-preview-wrap"><video controls autoplay playsinline preload="metadata" src="${esc(job.url)}"></video>
      <div class="modal-preview-meta"><span>${esc(job.fileName || '')}</span><span>${esc(job.templateName || '')}${encLine ? ` · ${esc(encLine)}` : ''}</span></div></div>`,
    footer: [
      { label: '打开文件夹', className: 'ghost', close: false, onClick: async () => { await api('/api/reveal', { method: 'POST', body: { path: job.outFile } }); } },
      { label: '关闭', className: 'primary', onClick: () => true },
    ],
  });
}

function clearFinished() {
  state.jobs.filter((j) => ['done', 'error', 'canceled'].includes(j.status)).forEach((j) => state.hiddenJobs.add(j.id));
  renderJobs();
}

/* ------------------------------------------------------------------ */
/* event binding                                                      */
/* ------------------------------------------------------------------ */
function switchTab(tab) {
  state.tab = tab;
  $$('#inspectorTabs button').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === tab));
  $$('.tab-pane').forEach((pane) => pane.classList.toggle('active', pane.dataset.pane === tab));
}

function bindEvents() {
  $('#importBtn').addEventListener('click', () => els.fileInput.click());
  $('#emptyImportBtn').addEventListener('click', () => els.fileInput.click());
  els.fileInput.addEventListener('change', () => importFiles(els.fileInput.files));
  $('#folderBtn').addEventListener('click', importFolder);
  $('#demoBtn').addEventListener('click', importDemo);
  $('#emptyDemoBtn').addEventListener('click', importDemo);
  $('#selectAllBtn').addEventListener('click', toggleAll);
  els.batchMatchBtn.addEventListener('click', matchSelection);
  els.batchDeleteBtn.addEventListener('click', deleteSelection);
  els.searchInput.addEventListener('input', () => { state.search = els.searchInput.value; renderLibrary(); });

  $('#outputBtn').addEventListener('click', () => openOutput('output'));
  $('#outputFolderBtn').addEventListener('click', () => openOutput('output'));
  $('#openOutputMiniBtn').addEventListener('click', () => openOutput('output'));
  if (els.pickExportDirBtn) els.pickExportDirBtn.addEventListener('click', pickExportDir);

  els.templateSelect.addEventListener('click', (e) => {
    e.stopPropagation();
    els.templateMenu.hidden = !els.templateMenu.hidden;
  });
  document.addEventListener('click', (e) => {
    if (!els.templateMenu.hidden && !e.target.closest('.template-picker')) els.templateMenu.hidden = true;
  });
  $('#saveTemplateBtn').addEventListener('click', saveTemplate);

  $$('#ratioGroup button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.settings) return;
      state.settings.output.width = num(btn.dataset.w);
      state.settings.output.height = num(btn.dataset.h);
      state.dirty = true;
      updateTemplateLabel();
      syncSettingsControls();
      resizeCanvas();
    });
  });
  els.resolutionSelect.addEventListener('change', () => {
    if (!state.settings) return;
    if (els.resolutionSelect.value === 'custom') {
      els.customSizeRow.hidden = false;
      return;
    }
    const [w, h] = els.resolutionSelect.value.split('x').map(Number);
    state.settings.output.width = w;
    state.settings.output.height = h;
    state.dirty = true;
    updateTemplateLabel();
    syncSettingsControls();
    resizeCanvas();
  });

  $('#playBtn').addEventListener('click', togglePlay);
  els.seekBar.addEventListener('input', () => seekTo(els.seekBar.value));
  els.seekBar.addEventListener('change', () => seekTo(els.seekBar.value));
  els.muteBtn.addEventListener('click', toggleMute);
  els.audioEl.addEventListener('timeupdate', syncTransport);
  els.audioEl.addEventListener('loadedmetadata', () => { syncTransport(); resizeCanvas(); });
  els.audioEl.addEventListener('play', () => { state.playing = true; setPlayIcon(true); });
  els.audioEl.addEventListener('pause', () => { state.playing = false; setPlayIcon(false); });
  els.audioEl.addEventListener('ended', () => { state.playing = false; setPlayIcon(false); });

  $$('#inspectorTabs button').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
  $('#renderPreviewBtn').addEventListener('click', renderPreview);
  els.exportBtn.addEventListener('click', exportBatch);

  $('#uploadCoverBtn').addEventListener('click', uploadCoverForActive);
  els.coverInput.addEventListener('change', handleCoverFile);
  $('#editLyricsBtn').addEventListener('click', editLyrics);
  $('#songCoverBtn').addEventListener('click', uploadCoverForActive);
  $('#songMatchBtn').addEventListener('click', matchCover);
  $('#songMatchInfoBtn').addEventListener('click', matchActiveInfo);
  $('#songLyricsFileBtn').addEventListener('click', importLyricsForActive);
  els.lyricsFileInput.addEventListener('change', handleLyricsFile);
  $('#songSaveBtn').addEventListener('click', saveSongInfo);
  $('#songDeleteBtn').addEventListener('click', deleteActiveSong);
  els.onlineCoverToggle.addEventListener('change', () => {
    state.onlineCover = els.onlineCoverToggle.checked;
  });
  $('#clearFinishedBtn').addEventListener('click', clearFinished);
  if (els.queuePauseBtn) els.queuePauseBtn.addEventListener('click', toggleQueuePause);

  // drag and drop
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    dragDepth += 1;
    els.dropOverlay.classList.add('visible');
  });
  window.addEventListener('dragover', (e) => { e.preventDefault(); });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.classList.remove('visible');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.classList.remove('visible');
    if (e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.modalRoot.hidden) closeModal(null);
      else if (!els.templateMenu.hidden) els.templateMenu.hidden = true;
    }
    if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      togglePlay();
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) audio.pause(); });
}

const CJK_FONT_NAME = /yahei|simhei|simsun|kaiti|fangsong|jhenghei|dengxian|pingfang|noto\s+(sans|serif)\s+(sc|cjk)|source\s+han|wenquanyi|微软雅黑|黑体|宋体|楷体|仿宋|等线|思源|中易/i;
const FONT_LABELS = {
  'Microsoft YaHei': '微软雅黑',
  'Microsoft YaHei UI': '微软雅黑 UI',
  'SimHei': '黑体',
  'SimSun': '宋体',
  'NSimSun': '新宋体',
  'KaiTi': '楷体',
  'STKaiti': '华文楷体',
  'FangSong': '仿宋',
  'Microsoft JhengHei': '微软正黑体',
  'Microsoft JhengHei UI': '微软正黑体 UI',
  'DengXian': '等线',
  'Noto Sans SC': '思源黑体',
  'Noto Serif SC': '思源宋体',
};

async function loadFonts() {
  const select = els.lyricsFontSelect || $('[data-setting="lyrics.font"]');
  const transSelect = els.lyricsTranslationFontSelect || $('[data-setting="lyrics.translationFont"]');
  if (!select && !transSelect) return;
  let list = [];
  try {
    const data = await api('/api/fonts');
    list = Array.isArray(data?.fonts) ? data.fonts : [];
  } catch (err) {
    console.warn('font list unavailable', err);
    showToast('本地字体列表加载失败，已保留内置字体；请刷新页面重试', 'error', 6000);
  }
  if (!list.length) return;
  const current = state.settings?.lyrics?.font || select?.value || 'Microsoft YaHei';
  const currentTrans = state.settings?.lyrics?.translationFont || transSelect?.value || current;
  if (!list.some((f) => f.family === current)) list.unshift({ family: current, file: '' });
  if (!list.some((f) => f.family === currentTrans)) list.unshift({ family: currentTrans, file: '' });
  const common = list.filter((f) => CJK_FONT_NAME.test(f.family));
  const others = list.filter((f) => !CJK_FONT_NAME.test(f.family));
  const option = (f) => {
    const label = FONT_LABELS[f.family] ? `${FONT_LABELS[f.family]} · ${f.family}` : f.family;
    return `<option value="${esc(f.family)}">${esc(label)}</option>`;
  };
  const html = [
    `<optgroup label="常用中文字体">${common.map(option).join('')}</optgroup>`,
    `<optgroup label="其他本地字体">${others.map(option).join('')}</optgroup>`,
  ].join('');
  const fill = (el, value) => {
    if (!el) return;
    el.innerHTML = html;
    el.value = value;
  };
  fill(select, current);
  fill(transSelect, currentTrans);
  state.fonts = list;
}

async function openOutput(target = 'output') {
  try {
    await api('/api/open-folder', { method: 'POST', body: { target } });
  } catch (err) { showToast(err.message, 'error'); }
}

/* ------------------------------------------------------------------ */
/* boot                                                               */
/* ------------------------------------------------------------------ */
/* Lyric import uses delegation so the tab button keeps working even if the
   inspector markup was loaded from an older cached shell. */
document.addEventListener('click', (event) => {
  if (event.target.closest('#lyricsTabImportBtn')) {
    event.preventDefault();
    importLyricsForActive();
  }
});

async function boot() {
  bindSettings();
  bindEvents();
  syncExportDir();
  setPlayIcon(false);
  requestAnimationFrame(drawFrame);
  await loadFonts();
  await loadState();
  setInterval(pollJobs, 1400);
}

boot().catch((err) => showError('启动失败', err.message));

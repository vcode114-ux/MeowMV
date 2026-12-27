export const DEFAULT_SETTINGS = {
  output: {
    width: 1920,
    height: 1080,
    fps: 30,
    crf: 20,
    preset: 'veryfast',
    encoder: 'auto',
    audioBitrate: '320k',
    filename: '{artist} - {title}',
  },
  background: {
    mode: 'blur',
    dim: 0.18,
    blur: 36,
    saturation: 1.15,
    color: '#0B0812',
    accent: '#FF6E9A',
  },
  cover: {
    show: true,
    shape: 'rounded',
    size: 0.52,
    x: 0,
    y: 0.13,
    radius: 32,
    shadow: 0.35,
    motion: 'none',
  },
  title: {
    show: true,
    size: 76,
    color: '#FFFFFF',
    autoY: true,
    y: 0.72,
    align: 'center',
    uppercase: false,
    accentLine: true,
  },
  artist: {
    show: true,
    size: 30,
    color: '#D9D5E8',
    autoY: true,
    y: 0.78,
    uppercase: false,
  },
  lyrics: {
    show: true,
    font: 'Microsoft YaHei',
    size: 56,
    color: '#F4F4FA',
    activeColor: '#FF6E9A',
    outlineColor: '#000000',
    translationColor: '#D9D5E8',
    outline: 3,
    shadow: 1,
    bold: false,
    letterSpacing: 0,
    y: 0.86,
    width: 0.78,
    align: 'center',
    karaoke: true,
    translation: true,
    translationSize: 30,
    translationFont: 'Microsoft YaHei',
    fade: 180,
    offset: 0,
  },
  visualizer: {
    type: 'wave',
    color: '#FF6E9A',
    height: 0.06,
    y: 0.995,
    opacity: 0.42,
    style: 'cline',
  },
  progress: {
    show: true,
    color: '#FF6E9A',
    height: 4,
    opacity: 0.9,
  },
  overlay: {
    vignette: 0.35,
    grain: 0,
    cornerText: 'MEOW MOTION',
    cornerTextShow: true,
  },
  audio: {
    normalize: true,
    fadeIn: 1,
    fadeOut: 2,
    start: 0,
    duration: 0,
  },
  layout: 'center',
};

export function deepMerge(base, patch) {
  if (Array.isArray(base) || Array.isArray(patch) || patch === null || typeof patch !== 'object') {
    return patch === undefined ? base : patch;
  }
  const out = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && base?.[key] && typeof base[key] === 'object') {
      out[key] = deepMerge(base[key], value);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

const PRESET_DEFS = [
  {
    id: 'preset-aurora',
    name: '极光夜航',
    tag: '默认',
    description: '模糊封面 + 流动声波，适合流行与电子',
    cover: { shape: 'rounded', size: 0.52, y: 0.13, motion: 'none' },
    background: { mode: 'blur', dim: 0.22, blur: 40 },
    title: { size: 76, color: '#FFFFFF' },
    artist: { size: 30, color: '#D9D5E8' },
    lyrics: { color: '#F4F4FA', activeColor: '#FF6E9A', karaoke: true, y: 0.86 },
    visualizer: { type: 'wave', color: '#FF6E9A', height: 0.06, y: 0.995, opacity: 0.45 },
    progress: { color: '#FF6E9A' },
    overlay: { vignette: 0.35, grain: 0 },
    backgroundAccent: '#FF6E9A',
  },
  {
    id: 'preset-vinyl',
    name: '黑胶深夜',
    tag: '复古',
    description: '圆形黑胶封面 + 暖金歌词，适合爵士、R&B 与 City Pop',
    cover: { shape: 'circle', size: 0.5, y: 0.12, motion: 'float', shadow: 0.5 },
    background: { mode: 'blur', dim: 0.42, blur: 54, saturation: 0.9 },
    title: { size: 70, color: '#F7E9C8' },
    artist: { size: 28, color: '#C8B58E' },
    lyrics: { color: '#F7E9C8', activeColor: '#F0B85C', karaoke: true, y: 0.85, translationColor: '#B8A88C' },
    visualizer: { type: 'none', color: '#F0B85C' },
    progress: { color: '#F0B85C' },
    overlay: { vignette: 0.5, grain: 4 },
    backgroundAccent: '#F0B85C',
  },
  {
    id: 'preset-poster',
    name: '封面海报',
    tag: '留白',
    description: '小封面 + 大标题，适合独立音乐与播客',
    cover: { shape: 'square', size: 0.34, y: 0.1, motion: 'none', shadow: 0.28 },
    background: { mode: 'full', dim: 0.5, blur: 26, saturation: 1.05 },
    title: { size: 104, color: '#FFFFFF', autoY: false, y: 0.53 },
    artist: { size: 34, color: '#E8E2F0', autoY: false, y: 0.64 },
    lyrics: { color: '#F4F4FA', activeColor: '#FFFFFF', karaoke: false, y: 0.86 },
    visualizer: { type: 'bars', color: '#FF6E9A', height: 0.06, opacity: 0.35 },
    progress: { color: '#FFFFFF' },
    overlay: { vignette: 0.4, grain: 0 },
    backgroundAccent: '#FF6E9A',
  },
  {
    id: 'preset-minimal',
    name: '纸感极简',
    tag: '浅色',
    description: '暖白纸感 + 朱红强调，适合民谣与叙事',
    cover: { shape: 'square', size: 0.46, y: 0.1, motion: 'none', shadow: 0.18 },
    background: { mode: 'solid', dim: 0, blur: 0, saturation: 1, color: '#F4F0E8' },
    title: { size: 72, color: '#1C1814' },
    artist: { size: 28, color: '#6F655B' },
    lyrics: { color: '#2A2520', activeColor: '#C94F35', outlineColor: '#F4F0E8', outline: 0, shadow: 0, karaoke: true, y: 0.85, translationColor: '#6F655B' },
    visualizer: { type: 'none', color: '#C94F35' },
    progress: { color: '#C94F35', opacity: 0.6 },
    overlay: { vignette: 0, grain: 0, cornerTextShow: false },
    backgroundAccent: '#C94F35',
  },
  {
    id: 'preset-neon',
    name: '霓虹脉冲',
    tag: '强烈',
    description: '纯黑底 + 频谱柱，适合说唱、摇滚与俱乐部',
    cover: { shape: 'rounded', size: 0.46, y: 0.11, motion: 'float', shadow: 0.42 },
    background: { mode: 'solid', dim: 0, blur: 0, saturation: 1, color: '#07060D' },
    title: { size: 82, color: '#FFFFFF' },
    artist: { size: 30, color: '#B9B0E8' },
    lyrics: { color: '#FFFFFF', activeColor: '#7C5CFF', outlineColor: '#000000', outline: 4, karaoke: true, y: 0.83 },
    visualizer: { type: 'bars', color: '#7C5CFF', height: 0.11, opacity: 0.7 },
    progress: { color: '#7C5CFF' },
    overlay: { vignette: 0.45, grain: 7 },
    backgroundAccent: '#7C5CFF',
  },
  {
    id: 'preset-split',
    name: '左右分栏',
    tag: '横屏',
    description: '左封面右文字，适合歌词视频与音乐现场',
    layout: 'split',
    cover: { shape: 'rounded', size: 0.5, y: 0.18, motion: 'none', shadow: 0.4 },
    background: { mode: 'blur', dim: 0.48, blur: 60, saturation: 1.1 },
    title: { size: 70, color: '#FFFFFF' },
    artist: { size: 28, color: '#BFD8C8' },
    lyrics: { color: '#F4F4FA', activeColor: '#8FE0B0', karaoke: true, y: 0.88, width: 0.38, align: 'left' },
    visualizer: { type: 'wave', color: '#8FE0B0', height: 0.07, opacity: 0.4 },
    progress: { color: '#8FE0B0' },
    overlay: { vignette: 0.3, grain: 0 },
    backgroundAccent: '#8FE0B0',
  },
  {
    id: 'preset-player',
    name: '播放器分栏',
    tag: '播放器',
    description: '左侧大封面 + 歌曲艺人，右侧一行行滚动歌词',
    layout: 'player',
    cover: { shape: 'rounded', size: 0.58, y: 0.1, x: 0, motion: 'none', radius: 28, shadow: 0.5 },
    background: { mode: 'blur', dim: 0.4, blur: 54, saturation: 1.05 },
    title: { size: 62, color: '#FFFFFF', autoY: false, y: 0.73, align: 'left' },
    artist: { size: 28, color: '#CFC9DD', autoY: false, y: 0.8 },
    lyrics: {
      color: '#EEEAF4', activeColor: '#FF6E9A', translationColor: '#BDB6CC',
      size: 48, karaoke: true, y: 0.5, width: 0.4, align: 'left',
      translation: true, translationSize: 26, fade: 160,
    },
    visualizer: { type: 'none', color: '#FF6E9A' },
    progress: { color: '#FF6E9A' },
    overlay: { vignette: 0.4, grain: 0, cornerText: 'NOW PLAYING' },
    backgroundAccent: '#FF6E9A',
  },
];

function buildPreset(def) {
  const settings = deepMerge(DEFAULT_SETTINGS, {
    background: { ...def.background, accent: def.backgroundAccent },
    cover: def.cover,
    title: def.title,
    artist: def.artist,
    lyrics: def.lyrics,
    visualizer: def.visualizer,
    progress: def.progress,
    overlay: def.overlay,
    layout: def.layout || 'center',
  });
  return {
    id: def.id,
    name: def.name,
    tag: def.tag,
    description: def.description,
    builtin: true,
    settings,
  };
}

export const PRESETS = PRESET_DEFS.map(buildPreset);

export function presetById(id) {
  return PRESETS.find((p) => p.id === id) || null;
}

export function normalizeTemplate(template) {
  const base = presetById(template?.basePreset) || PRESETS[0];
  const merged = deepMerge(base.settings, template?.settings || {});
  const out = JSON.parse(JSON.stringify(merged));
  out.output.width = clampInt(out.output.width, 320, 3840, 1920);
  out.output.height = clampInt(out.output.height, 320, 3840, 1080);
  out.output.fps = clampInt(out.output.fps, 12, 60, 30);
  out.output.crf = clampInt(out.output.crf, 12, 34, 20);
  if (!['auto', 'x264', 'nvenc', 'qsv'].includes(out.output.encoder)) out.output.encoder = 'auto';
  out.cover.size = clampNum(out.cover.size, 0.18, 0.9, 0.52);
  out.cover.radius = clampInt(out.cover.radius, 0, 200, 32);
  out.cover.shadow = clampNum(out.cover.shadow, 0, 1, 0.35);
  out.background.dim = clampNum(out.background.dim, 0, 0.85, 0.3);
  out.background.blur = clampInt(out.background.blur, 0, 120, 42);
  out.title.size = clampInt(out.title.size, 24, 180, 76);
  out.artist.size = clampInt(out.artist.size, 14, 90, 30);
  out.lyrics.size = clampInt(out.lyrics.size, 20, 110, 56);
  out.lyrics.outline = clampNum(out.lyrics.outline, 0, 10, 3);
  out.lyrics.width = clampNum(out.lyrics.width, 0.3, 0.96, 0.78);
  out.lyrics.y = clampNum(out.lyrics.y, 0.45, 0.96, 0.84);
  out.visualizer.height = clampNum(out.visualizer.height, 0.02, 0.3, 0.085);
  out.visualizer.opacity = clampNum(out.visualizer.opacity, 0, 1, 0.55);
  if (!['wave', 'bars', 'none'].includes(out.visualizer.type)) out.visualizer.type = 'wave';
  if (!['rounded', 'circle', 'square'].includes(out.cover.shape)) out.cover.shape = 'rounded';
  if (!['none', 'float', 'zoom', 'vinyl'].includes(out.cover.motion)) out.cover.motion = 'none';
  if (!['center', 'split', 'player'].includes(out.layout)) out.layout = 'center';
  return {
    id: template?.id || 'custom',
    name: template?.name || '未命名模板',
    tag: template?.tag || '自定义',
    description: template?.description || '',
    builtin: Boolean(template?.builtin),
    basePreset: template?.basePreset || base.id,
    settings: out,
  };
}

function clampNum(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(value, min, max, fallback) {
  return Math.round(clampNum(value, min, max, fallback));
}
